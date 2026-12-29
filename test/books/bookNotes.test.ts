// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: obsidian/test/mirror.test.ts.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: on Marknest's test plugin (plugin.ts) and its book notes (books/notes/bookNotes.ts): the notes folder
// Marknest, the settings changes through BookNotes, no settings tab or mirrors.json; and new tests: a book without highlights
// or thoughts, "Open book note", and changes synced from another device.
import { screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/books/renderers/pdf/PdfRenderer', async () => ({ PdfRenderer: (await import('./fakeRenderer')).FakePdfRenderer }));

import { Notice, Tasks, __setPdfJs, type App, type TFile } from 'obsidian';
import * as bodySaves from '../../src/books/features/notebook/bodySaves';
import { backend, setBackend } from '../../src/books/lib/backend';
import { tauriBackend } from '../../src/books/lib/tauriBackend';
import { pdfLocation } from '../../src/books/model/location';
import { NOTE_FLUSH_TIMEOUT_MS } from '../../src/books/notes/bookNotes';
import { marksIn } from '../../src/books/notes/writer';
import { HANDOFF_TIMEOUT_MS } from '../../src/books/reader';
import { VIEW_TYPE } from '../../src/books/view/MarginView';
import { BOOKS, BooksPlugin } from './plugin';
import { makeApp, manifest, pdfBytes } from './helpers';

const fakePdfjs = {
  getDocument: () => ({
    promise: Promise.resolve({
      numPages: 3,
      getOutline: async () => [{ title: 'Economy', dest: [{ num: 1, gen: 0 }], items: [] }],
      getDestination: async () => null,
      getPageIndex: async () => 0,
      destroy: async () => {},
    }),
  }),
};

let app: App;
let plugin: BooksPlugin | null = null;
let walden: TFile;

async function setup(settings: Record<string, unknown> = {}, delayMs = 10) {
  __setPdfJs(fakePdfjs);
  app = makeApp();
  walden = app.vault.addBinary('Books/Walden.pdf', pdfBytes('walden'));
  plugin = new BooksPlugin(app, manifest);
  plugin.savedData = settings;
  await plugin.onload();
  app.workspace.layoutReady();
  await plugin.ready;
  notes(plugin).scheduler.delayMs = delayMs;
  notes(plugin).scheduler.syncedDelayMs = delayMs;
  await plugin.openInMarknest(walden);
  await screen.findByRole('heading', { name: 'Walden' });
  return plugin;
}

const notes = (p: BooksPlugin) => p.reader.notes!;
const idOf = (p: BooksPlugin) => p.store.bookIdForPath('Books/Walden.pdf')!;
const highlight = (p: BooksPlugin, quote = 'Simplify') =>
  backend().createAnnotation({
    bookId: idOf(p),
    location: pdfLocation({ page: 1, start: 0, end: 8 }),
    quote,
    color: 'yellow',
  });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Closes the reader (its note is written then), so a later change is only pending in the scheduler. */
const closeView = () => app.workspace.getLeavesOfType(VIEW_TYPE)[0].detach();
const note = () => app.vault.getFileByPath('Marknest/Walden.md');
const copies = () => app.vault.getFiles().filter((f) => f.path.startsWith('Marknest/Walden (edited '));

afterEach(async () => {
  if (plugin) {
    plugin.unload();
    await plugin.unloading;
    await app.workspace.viewsClosing;
  }
  plugin = null;
  // A failed assertion skips a test's own mockRestore; a console spy left behind would carry its calls
  // into the next test's "no errors" check.
  vi.restoreAllMocks();
  setBackend(null);
  bodySaves.resetBodySavesForTests();
  document.body.replaceChildren();
  Notice.messages = [];
});

describe('book notes', () => {
  it('a change to a book writes its book note shortly after, with its mark at the end', async () => {
    const p = await setup();
    await highlight(p);
    await waitFor(() => expect(note()).not.toBeNull());
    const md = await app.vault.read(note()!);
    expect(md).toContain('marknest-book: "[[Books/Walden.pdf]]"');
    expect(md).toContain('cssclasses: [marknest]');
    expect(md).toContain('## Economy');
    expect(md).toContain('> Simplify');
    expect(marksIn(md)).toEqual([{ bookId: idOf(p), hash: expect.stringMatching(/^[0-9a-f]{16}$/) }]);
    expect(md.trimEnd().split('\n').at(-1)).toMatch(/^%% Marknest book note /);
  });

  it('opening a book without highlights or thoughts writes no note', async () => {
    const p = await setup();
    await backend().setLastLocation(idOf(p), pdfLocation({ page: 2, start: 0, end: 0 }));
    await closeView();
    await sleep(30);
    expect(app.vault.getFiles().filter((f) => f.path.startsWith('Marknest/'))).toEqual([]);
  });

  it('"Open book note" writes the note now, even for a book without highlights or thoughts', async () => {
    const p = await setup({}, 60_000);
    expect(await p.host.notebookNote!(walden)).toEqual({ path: 'Marknest/Walden.md', enabled: true });
    expect(await app.vault.read(note()!)).toContain('# Walden');
    await highlight(p);
    // Waiting (60 s away): asked for, it is written now.
    expect((await p.host.notebookNote!(walden)).path).toBe('Marknest/Walden.md');
    expect(await app.vault.read(note()!)).toContain('> Simplify');
  });

  it('"Open book note" with book notes off: nothing is written, and the view says they are off', async () => {
    const p = await setup({ bookNotesEnabled: false });
    expect(await p.host.notebookNote!(walden)).toEqual({ path: null, enabled: false });
    expect(note()).toBeNull();
  });

  it('closing the view writes the note at once', async () => {
    const p = await setup({}, 60_000);
    await highlight(p);
    expect(note()).toBeNull();
    await app.workspace.getLeavesOfType(VIEW_TYPE)[0].detach();
    expect(note()).not.toBeNull();
  });

  it('with book notes turned off nothing is written', async () => {
    const p = await setup({ bookNotesEnabled: false });
    await highlight(p);
    await app.workspace.getLeavesOfType(VIEW_TYPE)[0].detach();
    await new Promise((r) => setTimeout(r, 30));
    expect(note()).toBeNull();
  });

  it('unload writes a pending note from the store’s final state, before the store closes and the backend goes', async () => {
    const p = await setup({}, 60_000);
    await closeView();
    await highlight(p, 'Written on unload');
    const vault = backend();
    const close = vi.spyOn(p.store, 'close');
    const atWrite: { backend: unknown; closed: boolean }[] = [];
    const write = app.vault.adapter.write.bind(app.vault.adapter);
    app.vault.adapter.write = async (path, data) => {
      if (path === 'Marknest/Walden.md') atWrite.push({ backend: backend(), closed: close.mock.calls.length > 0 });
      return write(path, data);
    };
    p.unload();
    plugin = null;
    await p.unloading;
    expect(await app.vault.read(note()!)).toContain('> Written on unload');
    expect(atWrite).toEqual([{ backend: vault, closed: false }]);
    expect(close).toHaveBeenCalled();
    expect(backend()).toBe(tauriBackend);
  });

  it('a note write that never finishes holds unload only for the bound', async () => {
    const p = await setup({}, 60_000);
    notes(p).flushTimeoutMs = 50;
    await closeView();
    await highlight(p, 'Stuck');
    // The note is made with create; a stuck create holds the write as a stuck process would.
    app.vault.create = () => new Promise(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    p.unload();
    plugin = null;
    const started = Date.now();
    await p.unloading;
    expect(Date.now() - started).toBeLessThan(1000);
    expect(backend()).toBe(tauriBackend);
    await expect(p.store.mutate(idOf(p), () => {})).rejects.toThrow('turned off');
    error.mockRestore();
  });

  it('the quit task writes a pending note before Obsidian closes', async () => {
    const p = await setup({}, 60_000);
    await closeView();
    await highlight(p, 'Written on quit');
    const tasks = new Tasks();
    app.workspace.trigger('quit', tasks);
    await tasks.run();
    expect(await app.vault.read(note()!)).toContain('> Written on quit');
  });

  it('writing the note does not schedule another write', async () => {
    const p = await setup();
    await sleep(50); // whatever opening the book changed has been written
    const write = vi.spyOn(notes(p).writer, 'write');
    await highlight(p);
    await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
    await sleep(100);
    expect(write).toHaveBeenCalledTimes(1);
  });

  it('a renamed PDF moves its note', async () => {
    const p = await setup();
    await highlight(p);
    await waitFor(() => expect(note()).not.toBeNull());
    await app.fileManager.renameFile(walden, 'Books/Walden Pond.pdf');
    await waitFor(() => expect(app.vault.getFileByPath('Marknest/Walden Pond.md')).not.toBeNull());
    expect(note()).toBeNull();
    const md = await app.vault.read(app.vault.getFileByPath('Marknest/Walden Pond.md')!);
    expect(md).toContain('> Simplify');
    expect(md).toContain('marknest-book: "[[Books/Walden Pond.pdf]]"');
  });

  it('a note edited in the vault is kept in a copy, with a notice, when Marknest rewrites it', async () => {
    const p = await setup();
    await highlight(p);
    await waitFor(() => expect(note()).not.toBeNull());
    await app.vault.modify(note()!, 'my own words');
    await highlight(p, 'Later');
    await waitFor(async () => expect(await app.vault.read(note()!)).toContain('> Later'));
    expect(copies()).toHaveLength(1);
    expect(await app.vault.read(copies()[0])).toBe('my own words');
    expect(Notice.messages.filter((m) => m.includes(copies()[0].basename))).toHaveLength(1);
  });

  /** The note exists and a change is pending (60 s away), so the next write replaces it through vault.process. */
  async function pendingReplace(p: BooksPlugin) {
    await highlight(p);
    await notes(p).scheduler.flush(idOf(p));
    expect(note()).not.toBeNull();
    await highlight(p, 'Stuck');
    const stuck = vi.fn(() => new Promise<string>(() => {}));
    app.vault.process = stuck;
    return stuck;
  }

  /** Resolves `p`'s settling into a flag, so fake time can be advanced and the flag read in between. */
  const track = (p: Promise<unknown>) => {
    const state = { settled: false };
    void p.then(() => (state.settled = true));
    return state;
  };

  /**
   * Waits in real time, with the fake clock standing still, until `done()`. The write path hashes with
   * crypto.subtle, which settles on Node's thread pool, not on a fake timer or a microtask: advancing
   * fake time does not wait for it, so on a loaded machine the bound could run out before the write
   * starts. The fake clock does not move while this waits, so what it measures stays exact; a step that
   * needs more fake time never comes, and the wait fails after `ms` of real time.
   */
  const realSetTimeout = globalThis.setTimeout;
  async function untilReal(done: () => boolean, what: string, ms = 2000) {
    // Counted in real sleeps: Date and performance are faked too.
    for (let waited = 0; !done(); waited += 20) {
      if (waited >= ms) throw new Error(`still waiting, with the fake clock stopped: ${what}`);
      await new Promise((r) => realSetTimeout(r, 20));
    }
  }

  it('a stuck note write with the view open is waited for once at unload: one bound, under the handoff cap', async () => {
    const p = await setup({}, 60_000);
    const bound = 300;
    notes(p).flushTimeoutMs = bound;
    const stuck = await pendingReplace(p);
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    // Fake time from here: the bound is measured exactly, whatever the machine's load. Waiting twice
    // (the view's host.closed, then the store's closing, each a full bound) would settle at 2 × bound.
    vi.useFakeTimers();
    try {
      p.unload();
      plugin = null;
      const unloading = track(p.unloading);
      // At fake time 0: the released view's host.closed has reached the stuck vault.process.
      await untilReal(() => stuck.mock.calls.length > 0, 'the view close to start the note write');
      await vi.advanceTimersByTimeAsync(bound - 1);
      expect(unloading.settled).toBe(false);
      // The store's own timers (its write coalescing) fit well inside half a bound.
      await vi.advanceTimersByTimeAsync(bound / 2);
      await untilReal(() => unloading.settled, 'unload to settle within 1.5 × bound of fake time');
    } finally {
      vi.useRealTimers();
    }
    // The released view's host.closed started the write; the closing's flushAll only had what was left.
    expect(stuck).toHaveBeenCalledTimes(1);
    expect(NOTE_FLUSH_TIMEOUT_MS).toBeLessThanOrEqual(HANDOFF_TIMEOUT_MS / 2);
    expect(backend()).toBe(tauriBackend);
    error.mockRestore();
  });

  it('a stuck note write with the view open holds the quit task for one bound', async () => {
    const p = await setup({}, 60_000);
    const bound = 300;
    notes(p).flushTimeoutMs = bound;
    const stuck = await pendingReplace(p);
    vi.useFakeTimers();
    try {
      const tasks = new Tasks();
      app.workspace.trigger('quit', tasks);
      const quitting = track(tasks.run());
      await untilReal(() => stuck.mock.calls.length > 0, 'the quit task to start the note write');
      await vi.advanceTimersByTimeAsync(bound - 1);
      expect(quitting.settled).toBe(false);
      await vi.advanceTimersByTimeAsync(bound / 2);
      await untilReal(() => quitting.settled, 'the quit task to settle within 1.5 × bound of fake time');
    } finally {
      vi.useRealTimers();
    }
  });

  it('turning notes on writes them shortly (the open books); a new folder moves them now', async () => {
    const p = await setup({ bookNotesEnabled: false });
    await highlight(p);
    await sleep(30);
    expect(note()).toBeNull();
    p.settings.bookNotesEnabled = true;
    await notes(p).turnedOn(p.reader.openBookIds());
    await waitFor(() => expect(note()).not.toBeNull());
    await closeView();
    expect(await notes(p).moveFolder('Marknest', 'Reading')).toEqual({ moved: 1, stayed: 0 });
    p.settings.bookNotesFolder = 'Reading';
    expect(note()).toBeNull();
    expect(await app.vault.read(app.vault.getFileByPath('Reading/Walden.md')!)).toContain('> Simplify');
    // Found there afterwards: the next change rewrites it, and no second note is made.
    await highlight(p, 'In the new folder');
    await notes(p).scheduler.flush(idOf(p));
    expect(await app.vault.read(app.vault.getFileByPath('Reading/Walden.md')!)).toContain('> In the new folder');
    expect(app.vault.getFiles().filter((f) => f.path.endsWith('.md')).map((f) => f.path)).toEqual(['Reading/Walden.md']);
  });

  it('turning notes on writes again the notes already in the folder; a note of a book the store doesn’t have is skipped', async () => {
    const p = await setup();
    await highlight(p);
    await waitFor(() => expect(note()).not.toBeNull());
    await closeView();
    await app.vault.create('Marknest/Gone.md', '# Gone\n\n%% Marknest book note gone-book 0123456789abcdef %%\n');
    const touch = vi.spyOn(notes(p).scheduler, 'touch');
    const error = vi.spyOn(console, 'error');
    await notes(p).turnedOn([]);
    expect(touch.mock.calls).toEqual([[idOf(p)]]);
    await sleep(30);
    expect(error).not.toHaveBeenCalled();
  });

  it('a note the user has at the book’s name, and a note of another book there, are never taken over', async () => {
    await app_withNotes(async (p) => {
      await highlight(p);
      await waitFor(() => expect(app.vault.getFileByPath('Marknest/Walden (2).md')).not.toBeNull());
      expect(await app.vault.read(note()!)).toBe('My own page about Walden');
      expect(copies()).toEqual([]);
    });
  });

  /** A vault where Marknest/Walden.md is the user's own note before the book gets one. */
  async function app_withNotes(run: (p: BooksPlugin) => Promise<void>) {
    __setPdfJs(fakePdfjs);
    app = makeApp();
    walden = app.vault.addBinary('Books/Walden.pdf', pdfBytes('walden'));
    await app.vault.createFolder('Marknest');
    await app.vault.create('Marknest/Walden.md', 'My own page about Walden');
    plugin = new BooksPlugin(app, manifest);
    plugin.savedData = {};
    await plugin.onload();
    app.workspace.layoutReady();
    await plugin.ready;
    notes(plugin).scheduler.delayMs = 10;
    await plugin.openInMarknest(walden);
    await screen.findByRole('heading', { name: 'Walden' });
    await run(plugin);
  }

  it('a hand edit made while reading survives a position save; the next real change keeps it in a copy', async () => {
    const p = await setup({}, 60_000);
    const id = idOf(p);
    await highlight(p);
    await notes(p).scheduler.flush(id);
    const typed = `${await app.vault.read(note()!)}\ntyping in a split pane\n`;
    await app.vault.modify(note()!, typed);
    // A reading-position save: the store changes, the generated note does not.
    await backend().setLastLocation(id, pdfLocation({ page: 2, start: 0, end: 0 }));
    await notes(p).scheduler.flush(id);
    // Reading forward: each new furthest page changes the note's marknest-progress only.
    const modify = vi.spyOn(app.vault, 'modify');
    const process = vi.spyOn(app.vault, 'process');
    for (const progress of [0.2, 0.35, 0.5, 0.8]) {
      await backend().setBookProgress(id, progress);
      await notes(p).scheduler.flush(id);
    }
    expect(p.store.peek(id)?.book.progress).toBe(0.8);
    expect(modify).not.toHaveBeenCalled();
    expect(process).not.toHaveBeenCalled();
    expect(await app.vault.read(note()!)).toBe(typed);
    expect(copies()).toEqual([]);
    expect(Notice.messages).toEqual([]);
    await backend().createThought({ bookId: id, body: 'A new thought' });
    await notes(p).scheduler.flush(id);
    const md = await app.vault.read(note()!);
    expect(md).toContain('A new thought');
    expect(md).toContain('marknest-progress: 0.8');
    expect(md).not.toContain('typing in a split pane');
    // The copy is the user's: it keeps what they typed, without Marknest's mark.
    const kept = await app.vault.read(copies()[0]);
    expect(kept).toContain('typing in a split pane');
    expect(marksIn(kept)).toEqual([]);
  });

  it('an untouched note follows progress only when Marknest has real news; then without a copy', async () => {
    const p = await setup({}, 60_000);
    const id = idOf(p);
    await highlight(p);
    await notes(p).scheduler.flush(id);
    const first = await app.vault.read(note()!);
    await backend().setBookProgress(id, 0.4);
    await notes(p).scheduler.flush(id);
    expect(await app.vault.read(note()!)).toBe(first);
    await backend().createThought({ bookId: id, body: 'A new thought' });
    await notes(p).scheduler.flush(id);
    expect(await app.vault.read(note()!)).toContain('marknest-progress: 0.4');
    expect(copies()).toEqual([]);
    expect(Notice.messages).toEqual([]);
  });

  it('deleting a PDF forgets its cached outline', async () => {
    const p = await setup();
    const id = idOf(p);
    const forget = vi.spyOn(notes(p).outlines, 'forget');
    await app.vault.delete(walden);
    await waitFor(() => expect(forget).toHaveBeenCalledWith(id));
  });
});

describe('book notes on two devices (Marknest)', () => {
  /** The book file as another device would write it: one more highlight, `quote`. */
  async function otherDeviceAdds(p: BooksPlugin, quote: string): Promise<void> {
    const path = `${BOOKS}/${idOf(p)}.json`;
    const f = JSON.parse(await app.vault.adapter.read(path)) as { annotations: Record<string, unknown>[] };
    f.annotations.push({ ...f.annotations[0], id: `other-${quote.length}`, quote, createdAt: 'z', updatedAt: 'z' });
    await app.vault.adapter.write(path, JSON.stringify(f, null, 2));
    await p.store.syncFromDisk(idOf(p));
  }

  it('the store says a change came from the book file on disk; the note follows it after the longer wait', async () => {
    const p = await setup({}, 10);
    notes(p).scheduler.syncedDelayMs = 80;
    await highlight(p);
    await waitFor(() => expect(note()).not.toBeNull());
    await p.store.flush(idOf(p));
    const seen = vi.fn();
    const off = p.store.onChange(seen);
    await otherDeviceAdds(p, 'From the phone');
    off();
    expect(seen).toHaveBeenCalledWith(idOf(p), true);
    await sleep(30);
    expect(await app.vault.read(note()!)).not.toContain('From the phone');
    await waitFor(async () => expect(await app.vault.read(note()!)).toContain('From the phone'));
    expect(copies()).toEqual([]);
  });

  it('the other device’s note, come through the sync first, is not taken for an edit: nothing is written, no copy', async () => {
    const p = await setup({}, 60_000);
    const id = idOf(p);
    await highlight(p);
    await notes(p).scheduler.flush(id);
    await p.store.flush(id);
    await otherDeviceAdds(p, 'From the phone');
    // The phone's note, as the phone wrote it from the same book: what this device would write too.
    const theirs = await (async () => {
      const process = vi.spyOn(app.vault, 'process');
      await notes(p).scheduler.flush(id);
      process.mockRestore();
      return app.vault.read(note()!);
    })();
    expect(theirs).toContain('From the phone');
    const modify = vi.spyOn(app.vault, 'modify');
    const process = vi.spyOn(app.vault, 'process');
    notes(p).scheduler.touch(id, true);
    await notes(p).scheduler.flush(id);
    expect(modify).not.toHaveBeenCalled();
    expect(process).not.toHaveBeenCalled();
    expect(copies()).toEqual([]);
  });

  it('a note from another device with another progress and the same highlights is untouched: replaced without a copy', async () => {
    const p = await setup({}, 60_000);
    const id = idOf(p);
    await highlight(p);
    await notes(p).scheduler.flush(id);
    const md = await app.vault.read(note()!);
    // What a sync merge of two devices' notes may leave: both progress lines and both marks.
    const merged = md
      .replace(/^marknest-progress: .*$/m, (line) => `${line}\nmarknest-progress: 0.9`)
      .replace(/^(%% Marknest book note .* %%)$/m, '$1\n$1');
    await app.vault.modify(note()!, merged);
    await backend().createThought({ bookId: id, body: 'Later thought' });
    await notes(p).scheduler.flush(id);
    expect(await app.vault.read(note()!)).toContain('Later thought');
    expect(copies()).toEqual([]);
  });

  it('a change synced from another device never copies an edited note away; a change made here does', async () => {
    const p = await setup({}, 60_000);
    const id = idOf(p);
    await highlight(p);
    await notes(p).scheduler.flush(id);
    await p.store.flush(id);
    const edited = `${await app.vault.read(note()!)}\nmy line\n`;
    await app.vault.modify(note()!, edited);
    await otherDeviceAdds(p, 'From the phone');
    await notes(p).scheduler.flush(id);
    // The phone made the change: it keeps the edit in a copy (if it sees it); this device leaves the note.
    expect(await app.vault.read(note()!)).toBe(edited);
    expect(copies()).toEqual([]);
    await backend().createThought({ bookId: id, body: 'Made here' });
    await notes(p).scheduler.flush(id);
    expect(await app.vault.read(note()!)).toContain('Made here');
    expect(copies()).toHaveLength(1);
  });
});
