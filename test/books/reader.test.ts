// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: obsidian/test/main.test.ts.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: the tests of the reader’s part of the plugin (reader.ts) only, on Marknest’s test plugin
// (plugin.ts), names, links and messages; no shelf, book notes or recovery Notices yet; EPUBs claimed once every
// plugin has loaded and only with the books on; and new tests: the claim beside Readside, the books turned off and
// on, an import with a book open, and translation through the plugin's host (Marknest's translate/bookHost.ts).
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/books/renderers/pdf/PdfRenderer', async () => ({ PdfRenderer: (await import('./fakeRenderer')).FakePdfRenderer }));
vi.mock('../../src/books/renderers/epub/EpubRenderer', async () => ({ EpubRenderer: (await import('./fakeRenderer')).FakeEpubRenderer }));

import { FileView, Menu, Modal, Notice, Tasks, TFile as MockFile, __failPdfJs, type App, type TFile } from 'obsidian';
import { UNLOADING_KEY } from '../../src/names';
import * as bodySaves from '../../src/books/features/notebook/bodySaves';
import { register } from '../../src/books/features/notebook/editorRegistry';
import { backend, setBackend } from '../../src/books/lib/backend';
import { tauriBackend } from '../../src/books/lib/tauriBackend';
import { RETRY_BASE_MS } from '../../src/books/features/notebook/bodySaves';
import { epubLocation, pdfLocation, serializeLocation } from '../../src/books/model/location';
import { pdfjs, pdfjsDocOptions } from '../../src/books/renderers/pdf/pdfjsProvider';
import { VaultBackend } from '../../src/books/backend/vaultBackend';
import { BOOKS, BooksPlugin } from './plugin';
import { BookStore } from '../../src/books/store/bookStore';
import { fingerprint } from '../../src/books/store/hash';
import { MarginView, VIEW_TYPE } from '../../src/books/view/MarginView';
import { fake } from './fakeRenderer';
import { makeApp, manifest, pdfBytes, tick } from './helpers';
import { makeEpub } from './testEpub';
import { BookTranslateHost } from '../../src/translate/bookHost';
import type { TranslateHost } from '../../src/books/translate/types';

/** Obsidian's own PDF viewer and Markdown view, as far as these tests need them. */
class PdfView extends FileView {
  /** What Obsidian's viewer was opened with beyond the file, e.g. `{ subpath: '#page=3' }`. */
  eState: Record<string, unknown> = {};
  getViewType() {
    return 'pdf';
  }
  getEphemeralState() {
    return this.eState;
  }
}
class MarkdownView extends FileView {
  getViewType() {
    return 'markdown';
  }
}

let app: App;
let plugin: BooksPlugin | null = null;
let walden: TFile;

/** `fallback`: Obsidian's view registry refuses the .pdf mapping, so "Open PDFs in Marknest" works by taking over file-open. */
async function setup(settings: Record<string, unknown> = {}, opts: { fallback?: boolean; translation?: TranslateHost } = {}) {
  app = makeApp();
  if (opts.fallback) refuseMapping(app);
  walden = app.vault.addBinary('Books/Walden.pdf', pdfBytes('walden'));
  app.vault.addBinary('Books/Other.pdf', pdfBytes('other'));
  await app.vault.createFolder('Notes');
  await app.vault.create('Notes/Reading.md', 'See [[Books/Walden.pdf]] today');
  app.workspace.viewCreators.set('pdf', (leaf) => new PdfView(leaf));
  app.workspace.viewCreators.set('markdown', (leaf) => new MarkdownView(leaf));
  plugin = new BooksPlugin(app, manifest);
  plugin.savedData = settings;
  plugin.translation = opts.translation ?? null;
  await plugin.onload();
  // Every plugin has loaded: Marknest may claim .pdf now.
  app.workspace.layoutReady();
  await plugin.ready;
  return plugin;
}

function refuseMapping(a: App) {
  const reg = (a as unknown as { viewRegistry: { registerExtensions(e: string[], t: string): void } }).viewRegistry;
  const register = reg.registerExtensions.bind(reg);
  // Marknest's claim is refused; Obsidian's viewer can still have .pdf back.
  reg.registerExtensions = (e, t) => {
    if (t === VIEW_TYPE) throw new Error('refused');
    register(e, t);
  };
}

async function openIn(type: string, path: string) {
  const leaf = app.workspace.getLeaf(true);
  await leaf.setViewState({ type, state: { file: path }, active: true });
  return leaf;
}

const marginLeaves = () => app.workspace.getLeavesOfType(VIEW_TYPE);

afterEach(async () => {
  if (plugin) {
    plugin.unload();
    await plugin.unloading;
    await app.workspace.viewsClosing;
  }
  plugin = null;
  fake.goTo.mockClear();
  setBackend(null);
  bodySaves.resetBodySavesForTests();
  document.body.replaceChildren();
});

describe('the reader in Marknest', () => {
  it('installs the vault backend with the books, and Obsidian’s pdf.js with the first PDF', async () => {
    const p = await setup();
    expect(backend()).toBeInstanceOf(VaultBackend);
    expect(() => pdfjs()).toThrow();
    await p.openInMarknest(walden);
    await screen.findByRole('heading', { name: 'Walden' });
    expect(pdfjs()).toEqual({ fake: 'pdfjs' });
  });

  it('opens PDFs with the options Obsidian’s own viewer uses (bundled fonts, cmaps, wasm; no eval)', async () => {
    const p = await setup();
    await p.host.openBook(walden, pdfBytes('walden'));
    expect(pdfjsDocOptions()).toEqual({
      cMapUrl: '/lib/pdfjs/cmaps/',
      cMapPacked: true,
      standardFontDataUrl: '/lib/pdfjs/standard_fonts/',
      wasmUrl: '/lib/pdfjs/wasm/',
      iccUrl: '/lib/pdfjs/iccs/',
      isEvalSupported: false,
    });
  });

  it('"Open current book" is available for an active PDF (or EPUB) only, and opens it', async () => {
    const p = await setup();
    const cmd = p.command('open-current-file');
    expect(cmd.name).toBe('Open current book');
    expect(cmd.checkCallback!(true)).toBe(false);
    await openIn('markdown', 'Notes/Reading.md');
    expect(cmd.checkCallback!(true)).toBe(false);
    await openIn('pdf', 'Books/Walden.pdf');
    expect(cmd.checkCallback!(true)).toBe(true);
    cmd.checkCallback!(false);
    await waitFor(() => expect(marginLeaves()).toHaveLength(1));
    expect((marginLeaves()[0].view as MarginView).file?.path).toBe('Books/Walden.pdf');
  });

  it('the file menu offers "Open in Marknest" for PDFs (and EPUBs) only', async () => {
    await setup();
    const pdfMenu = new Menu();
    app.workspace.trigger('file-menu', pdfMenu, walden, 'file-explorer');
    expect(pdfMenu.items.map((i) => i.title)).toEqual(['Open in Marknest']);
    const mdMenu = new Menu();
    app.workspace.trigger('file-menu', mdMenu, app.vault.getFileByPath('Notes/Reading.md'), 'file-explorer');
    expect(mdMenu.items).toHaveLength(0);
    pdfMenu.items[0].handler!();
    await waitFor(() => expect(marginLeaves()).toHaveLength(1));
  });

  it('the editor menu offers "Open in Marknest" for a PDF link under the cursor', async () => {
    await setup();
    const line = 'See [[Books/Walden.pdf]] today';
    const on = new Menu();
    app.workspace.trigger('editor-menu', on, { getCursor: () => ({ line: 0, ch: 8 }), getLine: () => line }, { file: null });
    expect(on.items.map((i) => i.title)).toEqual(['Open in Marknest']);
    const off = new Menu();
    app.workspace.trigger('editor-menu', off, { getCursor: () => ({ line: 0, ch: 1 }), getLine: () => line }, { file: null });
    expect(off.items).toHaveLength(0);
  });

  it('opening a PDF that is already open in Marknest reveals that view instead of a second one', async () => {
    const p = await setup();
    await p.openInMarknest(walden);
    const first = marginLeaves()[0];
    await openIn('pdf', 'Books/Other.pdf');
    await p.openInMarknest(walden);
    expect(marginLeaves()).toEqual([first]);
    expect(app.workspace.activeLeaf).toBe(first);
  });

  it('by default a PDF opened in the built-in viewer stays there', async () => {
    await setup();
    const leaf = await openIn('pdf', 'Books/Walden.pdf');
    app.workspace.trigger('file-open', walden);
    await tick();
    expect(leaf.view.getViewType()).toBe('pdf');
  });

  it('with "Open PDFs in Marknest" on and no registry mapping, a PDF opened in the built-in viewer switches to Marknest', async () => {
    await setup({ openPdfsInMarknest: true }, { fallback: true });
    const leaf = await openIn('pdf', 'Books/Walden.pdf');
    app.workspace.trigger('file-open', walden);
    await waitFor(() => expect(leaf.view.getViewType()).toBe(VIEW_TYPE));
  });

  it('renaming a PDF moves its book, and an open view shows the new name', async () => {
    const p = await setup();
    await p.openInMarknest(walden);
    await screen.findByRole('heading', { name: 'Walden' });
    const id = p.store.bookIdForPath('Books/Walden.pdf');
    await app.fileManager.renameFile(walden, 'Books/Walden Pond.pdf');
    await waitFor(() => expect(p.store.bookIdForPath('Books/Walden Pond.pdf')).toBe(id));
    expect(await screen.findByRole('heading', { name: 'Walden Pond' })).toBeTruthy();
  });

  it('a new book takes its file name made readable as its title; the view header shows it and the toolbar does not', async () => {
    const p = await setup();
    const file = app.vault.addBinary('Books/The_Pragmatic__Programmer.pdf', pdfBytes('pragmatic'));
    await p.openInMarknest(file);
    await screen.findByRole('heading', { name: 'The Pragmatic Programmer' });
    const id = p.store.bookIdForPath('Books/The_Pragmatic__Programmer.pdf')!;
    expect(p.store.peek(id)!.book.title).toBe('The Pragmatic Programmer');
    const view = marginLeaves()[0].view as MarginView;
    expect(view.getDisplayText()).toBe('The Pragmatic Programmer');
    expect(view.contentEl.querySelector('.reader-title')).toBeNull();
    // A readable title follows a rename, readable again.
    await app.fileManager.renameFile(file, 'Books/Pragmatic_Programmer_2e.pdf');
    await waitFor(() => expect(p.store.peek(id)!.book.title).toBe('Pragmatic Programmer 2e'));
  });

  it('deleting a PDF keeps its book, marked missing', async () => {
    const p = await setup();
    await p.openInMarknest(walden);
    await screen.findByRole('heading', { name: 'Walden' });
    const id = p.store.bookIdForPath('Books/Walden.pdf')!;
    await app.vault.delete(walden);
    await waitFor(() => expect(p.store.entry('Books/Walden.pdf')?.missing).toBe(true));
    expect((await p.store.file(id)).book.id).toBe(id);
  });

  it('beforeunload saves unsent editor text, then writes the store', async () => {
    const p = await setup();
    const flushed = vi.fn(async () => {});
    const unregister = register(flushed);
    const storeFlush = vi.spyOn(p.store, 'flush');
    window.dispatchEvent(new Event('beforeunload'));
    expect(flushed).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(storeFlush).toHaveBeenCalled());
    expect(flushed.mock.invocationCallOrder[0]).toBeLessThan(storeFlush.mock.invocationCallOrder[0]);
    unregister();
  });

  it('quit adds a task that sends unsent editor text and writes the store before Obsidian closes', async () => {
    const p = await setup();
    await p.openInMarknest(walden);
    await screen.findByRole('heading', { name: 'Walden' });
    const id = p.store.bookIdForPath('Books/Walden.pdf')!;
    const loc = pdfLocation({ page: 3, start: 0, end: 0 });
    // Something flushed sends a change and does not wait for it to be written.
    const unregister = register(() => void backend().setLastLocation(id, loc).catch(() => {}));
    const tasks = new Tasks();
    app.workspace.trigger('quit', tasks);
    expect(tasks.isEmpty()).toBe(false);
    await tasks.run();
    // Written now, not 50 ms later when the coalesced write would have gone.
    expect(JSON.parse(app.vault.adapter.files.get(`${BOOKS}/${id}.json`) as string).book.lastLocation).toBe(serializeLocation(loc));
    unregister();
  });

  it('the quit task writes a reading position the reader has not saved yet', async () => {
    const p = await setup();
    await p.openInMarknest(walden);
    await screen.findByRole('heading', { name: 'Walden' });
    const id = p.store.bookIdForPath('Books/Walden.pdf')!;
    // The reader saves the position a second after it settles: still pending when Obsidian quits.
    const loc = pdfLocation({ page: 2, start: 0, end: 0 });
    act(() => fake.emitLocation(loc));
    expect(p.store.peek(id)!.book.lastLocation).toBeNull();
    const tasks = new Tasks();
    app.workspace.trigger('quit', tasks);
    await tasks.run();
    expect(JSON.parse(app.vault.adapter.files.get(`${BOOKS}/${id}.json`) as string).book.lastLocation).toBe(serializeLocation(loc));
    expect(p.views.size).toBe(0);
  });

  it('unload lands a failed thought body and the pending reading position, then uninstalls the backend', async () => {
    const p = await setup();
    await p.openInMarknest(walden);
    await screen.findByRole('heading', { name: 'Walden' });
    const id = p.store.bookIdForPath('Books/Walden.pdf')!;
    const vault = backend();
    const t = await vault.createThought({ bookId: id });
    const bookFile = `${BOOKS}/${id}.json`;
    app.vault.adapter.failOn('write', `${bookFile}.tmp`);
    await expect(bodySaves.saveBody(t.id, 'kept text')).rejects.toThrow('write failed');
    expect(bodySaves.failedCount()).toBe(1);
    // The reader moved to page 2; the position is saved a second later, so it is still pending.
    const loc = pdfLocation({ page: 2, start: 0, end: 0 });
    act(() => fake.emitLocation(loc));
    const backendAtWrite: unknown[] = [];
    const adapter = app.vault.adapter;
    const rename = adapter.rename.bind(adapter);
    adapter.rename = async (from: string, to: string) => {
      if (to === bookFile) backendAtWrite.push(backend());
      return rename(from, to);
    };
    const view = marginLeaves()[0].view as MarginView;
    p.unload();
    plugin = null;
    // Released synchronously; the backend is still the vault's until everything has landed.
    expect(view.contentEl.querySelector('.mn-app')).toBeNull();
    expect(backend()).toBe(vault);
    await p.unloading;
    expect(backend()).toBe(tauriBackend);
    const disk = JSON.parse(adapter.files.get(bookFile) as string);
    expect(disk.thoughts.find((x: { id: string }) => x.id === t.id).body).toBe('kept text');
    expect(disk.book.lastLocation).toBe(serializeLocation(loc));
    expect(backendAtWrite.length).toBeGreaterThan(0);
    expect(backendAtWrite.every((b) => b === vault)).toBe(true);
    expect(bodySaves.failedCount()).toBe(0);
    expect(Notice.messages).toEqual([]);
    // The store is closed: nothing can change in memory that would never be written.
    await expect(p.store.mutate(id, () => {})).rejects.toThrow('turned off');
    // Obsidian closes the leaves later; that finds nothing left to do.
    await app.workspace.viewsClosing;
    expect(marginLeaves()).toHaveLength(0);
  });

  it('a body that still cannot be saved on unload is named in a sticky Notice, and is not retried afterwards', async () => {
    const p = await setup();
    await p.openInMarknest(walden);
    await screen.findByRole('heading', { name: 'Walden' });
    const id = p.store.bookIdForPath('Books/Walden.pdf')!;
    const t = await backend().createThought({ bookId: id });
    app.vault.adapter.failOn('write', `${BOOKS}/${id}.json.tmp`, 2);
    await expect(bodySaves.saveBody(t.id, 'lost text')).rejects.toThrow('write failed');
    p.unload();
    plugin = null;
    await p.unloading;
    expect(Notice.messages).toEqual([
      "Marknest couldn't save the text of 1 thought before it was turned off; that text is not in the vault.",
    ]);
    expect(Notice.durations).toEqual([0]);
    // The retry timer is gone: no save is attempted against the uninstalled backend.
    const sends = bodySaves.epochOf(t.id);
    await new Promise((r) => setTimeout(r, RETRY_BASE_MS + 200));
    expect(bodySaves.epochOf(t.id)).toBe(sends);
  }, 8000);

  it('a body save still in flight at unload that then fails is counted in the unload Notice', async () => {
    const p = await setup();
    // No view on this book: nothing but the unload tail's own store flush waits for its write.
    const id = (await p.store.openPath('Books/Walden.pdf', await fingerprint(pdfBytes('walden')), 'Walden')).book.id;
    const t = await backend().createThought({ bookId: id });
    await p.store.flush();
    // A slow disk: the book's next write takes a while, then fails.
    const adapter = app.vault.adapter;
    const write = adapter.write.bind(adapter);
    adapter.write = async (path: string, data: string) => {
      if (path !== `${BOOKS}/${id}.json.tmp`) return write(path, data);
      await new Promise((r) => setTimeout(r, 150));
      throw new Error('write failed');
    };
    // Not failed yet when the unload starts: its write is still in flight.
    const save = bodySaves.saveBody(t.id, 'late text').catch((e: unknown) => e);
    await new Promise((r) => setTimeout(r, 60));
    expect(bodySaves.failedCount()).toBe(0);
    p.unload();
    plugin = null;
    await p.unloading;
    expect(String(await save)).toContain('write failed');
    expect(Notice.messages).toEqual([
      "Marknest couldn't save the text of 1 thought before it was turned off; that text is not in the vault.",
    ]);
  });

  it('a PDF with an upper-case extension is a PDF everywhere', async () => {
    const p = await setup();
    const scan = app.vault.addBinary('Books/Scan.PDF', pdfBytes('scan'));
    await openIn('pdf', 'Books/Scan.PDF');
    expect(p.command('open-current-file').checkCallback!(true)).toBe(true);
    const menu = new Menu();
    app.workspace.trigger('file-menu', menu, scan, 'file-explorer');
    expect(menu.items.map((i) => i.title)).toEqual(['Open in Marknest']);
    const editorMenu = new Menu();
    const line = '[[Books/Scan.PDF]]';
    app.workspace.trigger('editor-menu', editorMenu, { getCursor: () => ({ line: 0, ch: 3 }), getLine: () => line }, { file: null });
    expect(editorMenu.items.map((i) => i.title)).toEqual(['Open in Marknest']);
    await p.openInMarknest(scan);
    expect((marginLeaves()[0].view as MarginView).canAcceptExtension('PDF')).toBe(true);
  });

  it('with "Open PDFs in Marknest" on and no registry mapping, only the active PDF leaf switches; other leaves showing the file stay', async () => {
    await setup({ openPdfsInMarknest: true }, { fallback: true });
    const other = await openIn('pdf', 'Books/Walden.pdf');
    const active = await openIn('pdf', 'Books/Walden.pdf');
    app.workspace.trigger('file-open', walden);
    await waitFor(() => expect(active.view.getViewType()).toBe(VIEW_TYPE));
    await tick();
    expect(other.view.getViewType()).toBe('pdf');
  });

  it('with "Open PDFs in Marknest" on and no registry mapping, a PDF announced before its tab is active and loaded still switches', async () => {
    await setup({ openPdfsInMarknest: true }, { fallback: true });
    const md = await openIn('markdown', 'Notes/Reading.md');
    expect(app.workspace.activeLeaf).toBe(md);
    const leaf = app.workspace.getLeaf(true);
    app.workspace.setActiveLeaf(md); // Obsidian activates the new leaf only after file-open
    await leaf.setViewState({ type: 'pdf', state: { file: 'Books/Walden.pdf' } });
    app.workspace.trigger('file-open', walden);
    await new Promise((r) => setTimeout(r, 20));
    expect(leaf.view.getViewType()).toBe('pdf');
    app.workspace.setActiveLeaf(leaf);
    await waitFor(() => expect(leaf.view.getViewType()).toBe(VIEW_TYPE), { timeout: 2000 });
    expect(md.view.getViewType()).toBe('markdown');
  });

  it('"Open PDFs in Marknest" maps .pdf to Marknest in Obsidian’s view registry, and hands it back when off or unloaded', async () => {
    const p = await setup({ openPdfsInMarknest: true });
    const reg = (app as unknown as { viewRegistry: { getTypeByExtension(e: string): string | undefined } }).viewRegistry;
    expect(reg.getTypeByExtension('pdf')).toBe(VIEW_TYPE);
    p.settings.openPdfsInMarknest = false;
    await p.saveSettings();
    expect(reg.getTypeByExtension('pdf')).toBe('pdf');
    p.settings.openPdfsInMarknest = true;
    await p.saveSettings();
    expect(reg.getTypeByExtension('pdf')).toBe(VIEW_TYPE);
    p.unload();
    expect(reg.getTypeByExtension('pdf')).toBe('pdf');
  });

  it('off by default: .pdf stays with Obsidian’s viewer, and another plugin’s claim on .pdf is left alone', async () => {
    await setup();
    const reg = (app as unknown as { viewRegistry: { typeByExtension: Record<string, string>; getTypeByExtension(e: string): string | undefined } }).viewRegistry;
    expect(reg.getTypeByExtension('pdf')).toBe('pdf');
    reg.typeByExtension.pdf = 'someone-else';
    plugin!.settings.openPdfsInMarknest = true;
    await plugin!.saveSettings();
    expect(reg.getTypeByExtension('pdf')).toBe('someone-else');
  });

  it('with "Open PDFs in Marknest" on and no registry mapping, the page the viewer was opened at carries over', async () => {
    await setup({ openPdfsInMarknest: true }, { fallback: true });
    const leaf = app.workspace.getLeaf(true);
    await leaf.setViewState({ type: 'pdf', state: { file: 'Books/Walden.pdf' }, active: true });
    (leaf.view as PdfView).eState = { subpath: '#page=3' };
    app.workspace.trigger('file-open', walden);
    const loc = pdfLocation({ page: 3, start: 0, end: 0 });
    await waitFor(() => expect(fake.goTo).toHaveBeenCalledWith(loc, expect.objectContaining({ flash: true })));
  });

  it('a pdf.js load failure is shown in the reader, a later open tries again, and renames are still followed', async () => {
    __failPdfJs(new Error('no engine'));
    const p = await setup();
    await p.openInMarknest(walden);
    expect(await screen.findByText(/Marknest couldn't load Obsidian's PDF engine, so it can't show PDFs: Error: no engine/)).toBeTruthy();
    const id = (await p.store.openPath('Books/Walden.pdf', await fingerprint(pdfBytes('walden')), 'Walden')).book.id;
    await app.fileManager.renameFile(walden, 'Books/Walden Pond.pdf');
    await waitFor(() => expect(p.store.bookIdForPath('Books/Walden Pond.pdf')).toBe(id));
    __failPdfJs(null);
    await expect(p.host.openBook(app.vault.getFileByPath('Books/Walden Pond.pdf')!, pdfBytes('walden'))).resolves.toMatchObject({ id });
    expect(pdfjs()).toEqual({ fake: 'pdfjs' });
  });

  it('a PDF moved while Marknest was off opens on its book, highlights and all', async () => {
    const p = await setup();
    const fp = await fingerprint(pdfBytes('walden'));
    const id = (await p.store.openPath('Books/Walden.pdf', fp, 'Walden')).book.id;
    await p.store.mutate(id, (f) => void f.annotations.push({ id: 'h1' } as never));
    p.unload();
    await p.unloading;
    // Moved with Marknest off: no plugin hears the rename.
    await app.vault.rename(walden, 'Archive/Walden.pdf');
    plugin = new BooksPlugin(app, manifest);
    plugin.savedData = {};
    await plugin.onload();
    await plugin.ready;
    const back = await plugin.store.openPath('Archive/Walden.pdf', fp, 'Walden');
    expect(back.book.id).toBe(id);
    expect(back.annotations.map((a) => a.id)).toEqual(['h1']);
    // A copy, with the original still in the vault, is a book of its own.
    app.vault.addBinary('Archive/Walden copy.pdf', pdfBytes('walden'));
    expect((await plugin.store.openPath('Archive/Walden copy.pdf', fp, 'Walden copy')).book.id).not.toBe(id);
  });

  it('openInMarknest reveals a deferred reader tab of the same file instead of opening a duplicate', async () => {
    const p = await setup();
    const other = await openIn('markdown', 'Notes/Reading.md');
    const deferred = app.workspace.addDeferredLeaf(VIEW_TYPE, { file: 'Books/Walden.pdf' });
    const count = app.workspace.leaves.length;
    await p.openInMarknest(walden);
    expect(app.workspace.leaves).toHaveLength(count);
    expect(app.workspace.activeLeaf).toBe(deferred);
    expect(deferred.view).toBeInstanceOf(MarginView);
    expect((deferred.view as MarginView).file?.path).toBe('Books/Walden.pdf');
    expect(other.view.getViewType()).toBe('markdown');
    expect(marginLeaves()).toHaveLength(1);
  });

  it('a link into a deferred reader tab of the file jumps there, in that tab', async () => {
    const p = await setup();
    const deferred = app.workspace.addDeferredLeaf(VIEW_TYPE, { file: 'Books/Walden.pdf' });
    const loc = pdfLocation({ page: 3, start: 0, end: 0 });
    await p.openInMarknest(walden, loc);
    expect(marginLeaves()).toEqual([deferred]);
    await waitFor(() => expect(fake.goTo).toHaveBeenCalledWith(loc, expect.objectContaining({ flash: true })));
  });

  it('a deferred reader tab of another file is not reused', async () => {
    const p = await setup();
    const deferred = app.workspace.addDeferredLeaf(VIEW_TYPE, { file: 'Books/Other.pdf' });
    await p.openInMarknest(walden);
    expect(app.workspace.activeLeaf).not.toBe(deferred);
    expect(deferred.isDeferred).toBe(true);
  });

  it('a store that cannot load is shown', async () => {
    app = makeApp();
    app.vault.adapter.failOn('list', BOOKS);
    plugin = new BooksPlugin(app, manifest);
    await plugin.onload();
    await tick();
    await tick();
    expect(Notice.messages).toEqual(['Marknest couldn’t read its saved books: Error: list failed']);
  });

  it('a rename or delete the store cannot follow is shown, not left unhandled', async () => {
    const p = await setup();
    vi.spyOn(p.store, 'renamePath').mockRejectedValueOnce(new Error('disk full'));
    vi.spyOn(p.store, 'markMissing').mockRejectedValueOnce(new Error('disk gone'));
    await app.fileManager.renameFile(walden, 'Books/Walden Pond.pdf');
    await waitFor(() => expect(Notice.messages).toHaveLength(1));
    expect(Notice.messages[0]).toBe(
      'Marknest couldn’t follow the move of Books/Walden.pdf to Books/Walden Pond.pdf; its book stays under the old path: Error: disk full',
    );
    await app.vault.delete(walden);
    await waitFor(() => expect(Notice.messages).toHaveLength(2));
    expect(Notice.messages[1]).toBe('Marknest couldn’t mark the books under Books/Walden Pond.pdf as missing: Error: disk gone');
  });
});

describe('Marknest turned off, or updated, while a book is open', () => {
  /** An editor with unsent text: its first flush is slow (it sends the text, then takes 30 ms); later ones return at once. */
  function slowEditor(thoughtId: string, text: string) {
    let calls = 0;
    return register(() => {
      if (calls++ > 0) return;
      const sent = bodySaves.saveBody(thoughtId, text);
      return Promise.all([sent, new Promise((r) => setTimeout(r, 30))]);
    });
  }

  it('turned off by the user: views close and leaves detach before onunload, yet the position and editor text land while VaultBackend is installed', async () => {
    const p = await setup();
    await p.openInMarknest(walden);
    await screen.findByRole('heading', { name: 'Walden' });
    const id = p.store.bookIdForPath('Books/Walden.pdf')!;
    const vault = backend();
    const t = await vault.createThought({ bookId: id });
    const loc = pdfLocation({ page: 2, start: 0, end: 0 });
    act(() => fake.emitLocation(loc));
    const unregister = slowEditor(t.id, 'typed just now');
    const bookFile = `${BOOKS}/${id}.json`;
    const backendAtWrite: unknown[] = [];
    const adapter = app.vault.adapter;
    const rename = adapter.rename.bind(adapter);
    adapter.rename = async (from: string, to: string) => {
      if (to === bookFile) backendAtWrite.push(backend());
      return rename(from, to);
    };
    const errors = vi.spyOn(console, 'error');
    let leavesAtOnunload = -1;
    const onunload = p.onunload.bind(p);
    p.onunload = () => {
      leavesAtOnunload = app.workspace.leaves.length;
      onunload();
    };
    expect(p.views.size).toBe(1);
    p._userDisabled = true;
    p.unload();
    plugin = null;
    expect(leavesAtOnunload).toBe(0);
    expect(document.querySelector('.mn-app')).toBeNull();
    expect(backend()).toBe(vault);
    await p.unloading;
    unregister();
    expect(backend()).toBe(tauriBackend);
    const disk = JSON.parse(adapter.files.get(bookFile) as string);
    expect(disk.book.lastLocation).toBe(serializeLocation(loc));
    expect(disk.thoughts.find((x: { id: string }) => x.id === t.id).body).toBe('typed just now');
    expect(backendAtWrite.length).toBeGreaterThan(0);
    expect(backendAtWrite.every((b) => b === vault)).toBe(true);
    expect(bodySaves.failedCount()).toBe(0);
    // Nothing was rejected: no save failed or reached the stub backend.
    expect(errors.mock.calls.filter((c) => /margin|no backend/i.test(c.map(String).join(' ')))).toEqual([]);
    expect(Notice.messages).toEqual([]);
    expect(p.views.size).toBe(0);
    await app.workspace.viewsClosing;
    errors.mockRestore();
  });

  it('an update (off, then at once on): the new instance loads its store only after the old one’s last write, and reopens the book as it was left', async () => {
    const p = await setup();
    await p.openInMarknest(walden);
    await screen.findByRole('heading', { name: 'Walden' });
    const id = p.store.bookIdForPath('Books/Walden.pdf')!;
    const t = await backend().createThought({ bookId: id });
    const loc = pdfLocation({ page: 3, start: 0, end: 0 });
    act(() => fake.emitLocation(loc));
    const unregister = slowEditor(t.id, 'typed before the update');
    const leaf = marginLeaves()[0];
    const bookFile = `${BOOKS}/${id}.json`;
    // Every write takes a few ms, so an unguarded new instance would start reading while the old one writes.
    const events: string[] = [];
    const adapter = app.vault.adapter;
    for (const op of ['write', 'remove', 'rename'] as const) {
      const orig = (adapter[op] as (...a: unknown[]) => Promise<void>).bind(adapter);
      (adapter as unknown as Record<string, unknown>)[op] = async (...args: unknown[]) => {
        await new Promise((r) => setTimeout(r, 3));
        await orig(...args);
        events.push(`${op} ${String(args[0])}`);
      };
    }
    const load = BookStore.prototype.load;
    const loadSpy = vi.spyOn(BookStore.prototype, 'load').mockImplementation(function (this: BookStore) {
      events.push('load');
      return load.call(this);
    });
    p.unload(); // not user-disabled: the leaves keep placeholders
    void p.unloading.then(() => events.push('old instance done'));
    expect((window as unknown as Record<string, unknown>)[UNLOADING_KEY]).toBe(p.unloading);
    const next = new BooksPlugin(app, manifest);
    next.savedData = {};
    plugin = next;
    const loading = next.onload(); // Obsidian enables the new instance at once
    await loading;
    await next.ready;
    loadSpy.mockRestore();
    const at = events.indexOf('load');
    expect(at).toBeGreaterThan(0);
    expect(events.indexOf('old instance done')).toBeLessThan(at);
    expect(events.slice(0, at)).toContain(`rename ${bookFile}.tmp`);
    expect(events.slice(at).filter((e) => e.endsWith(bookFile) || e.endsWith(`${bookFile}.tmp`))).toEqual([]);
    expect((window as unknown as Record<string, unknown>)[UNLOADING_KEY]).toBeUndefined();
    unregister();
    // The leaf reopens in the new instance, on the book as the old one left it.
    await app.workspace.viewsReopening;
    expect(leaf.view).toBeInstanceOf(MarginView);
    await screen.findByRole('heading', { name: 'Walden' });
    const disk = JSON.parse(adapter.files.get(bookFile) as string);
    expect(disk.book.lastLocation).toBe(serializeLocation(loc));
    expect(disk.thoughts.find((x: { id: string }) => x.id === t.id).body).toBe('typed before the update');
    expect(next.store.peek(id)!.book.lastLocation).toBe(serializeLocation(loc));
    expect(next.store.peek(id)!.thoughts.find((x) => x.id === t.id)!.body).toBe('typed before the update');
    expect(p.views.size).toBe(0);
    expect(next.views.size).toBe(1);
  });

  it('the new instance waits at most 5 s for an old tail that never finishes, and warns', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      app = makeApp();
      (window as unknown as Record<string, unknown>)[UNLOADING_KEY] = new Promise(() => {});
      const p = new BooksPlugin(app, manifest);
      plugin = p;
      let loaded = false;
      const loading = p.onload().then(() => (loaded = true));
      await vi.advanceTimersByTimeAsync(4900);
      expect(loaded).toBe(false);
      await vi.advanceTimersByTimeAsync(200);
      await loading;
      expect(loaded).toBe(true);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('did not finish unloading'));
    } finally {
      warn.mockRestore();
      delete (window as unknown as Record<string, unknown>)[UNLOADING_KEY];
      vi.useRealTimers();
    }
    await plugin!.ready;
  });
});

describe('books from an earlier session', () => {
  it('a book is loaded through the store before id-based calls reach it', async () => {
    const first = await setup();
    await first.openInMarknest(walden);
    await screen.findByRole('heading', { name: 'Walden' });
    const bookId = first.store.bookIdForPath('Books/Walden.pdf')!;
    const ann = await backend().createAnnotation({ bookId, location: pdfLocation({ page: 1, start: 0, end: 5 }), quote: 'Hello', color: 'yellow' });
    for (const l of marginLeaves()) await l.detach();
    first.unload();
    await first.store.flush();
    // A new session on the same vault: the store knows only the index until a view opens the book.
    plugin = new BooksPlugin(app, manifest);
    await plugin.onload();
    await plugin.ready;
    await expect(backend().getAnnotation(ann.id)).rejects.toThrow(`not found: annotation ${ann.id}`);
    await plugin.openInMarknest(walden);
    await screen.findByRole('heading', { name: 'Walden' });
    expect((await backend().getAnnotation(ann.id)).quote).toBe('Hello');
  });

  it('closing a view while a rename is being applied finishes; the book is written', async () => {
    const p = await setup();
    await p.openInMarknest(walden);
    await screen.findByRole('heading', { name: 'Walden' });
    const id = p.store.bookIdForPath('Books/Walden.pdf')!;
    const renaming = app.fileManager.renameFile(walden, 'Books/Walden Pond.pdf');
    const closing = marginLeaves()[0].detach();
    await Promise.all([renaming, closing]);
    await waitFor(() => expect(p.store.bookIdForPath('Books/Walden Pond.pdf')).toBe(id));
    await p.store.flush();
    expect(JSON.parse(app.vault.adapter.files.get(`${BOOKS}/${id}.json`) as string).book.path).toBe('Books/Walden Pond.pdf');
  });
});

describe('another device’s changes', () => {
  it('a book file changed in the vault (a sync) is merged in, and a reader open on the book is told', async () => {
    const p = await setup({ bookDataFolder: 'Data' });
    p.books.delayMs = 0;
    const id = (await p.host.openBook(walden, pdfBytes('walden'))).id;
    await p.store.flush();
    const told = vi.spyOn(p.reader as unknown as { editedElsewhere(id: string): void }, 'editedElsewhere');
    const path = `Data/books/${id}.json`;
    const theirs = JSON.parse(app.vault.adapter.files.get(path) as string);
    theirs.annotations.push({
      id: 'from-phone', bookId: id, location: serializeLocation(pdfLocation({ page: 1, start: 0, end: 4 })), quote: 'Simplify',
      color: 'yellow', note: null, unanchored: false, createdAt: '2026-12-26T00:00:00.000Z', updatedAt: '2026-12-26T00:00:00.000Z',
    });
    app.vault.adapter.files.set(path, JSON.stringify(theirs));
    app.vault.trigger('modify', Object.assign(new MockFile(), { path }));
    await waitFor(() => expect(p.store.peek(id)?.annotations.map((a) => a.id)).toEqual(['from-phone']));
    expect(told).toHaveBeenCalledWith(id);
    // Not a book file: nothing to merge.
    const sync = vi.spyOn(p.store, 'syncFromDisk');
    app.vault.trigger('modify', Object.assign(new MockFile(), { path: 'Data/books/x.json.tmp' }));
    app.vault.trigger('modify', Object.assign(new MockFile(), { path: 'Notes/Reading.md' }));
    await tick();
    await tick();
    expect(sync).not.toHaveBeenCalled();
  });

  it('a book whose book file isn’t there asks: Wait leaves it unopened, Start over gives it an empty book', async () => {
    const p = await setup();
    const id = (await p.host.openBook(walden, pdfBytes('walden'))).id;
    p.unload();
    await p.unloading;
    app.vault.adapter.files.delete(`${BOOKS}/${id}.json`);
    plugin = new BooksPlugin(app, manifest);
    plugin.savedData = {};
    await plugin.onload();
    await plugin.ready;
    const button = (name: string) => [...(Modal.opened[0]?.contentEl.querySelectorAll('button') ?? [])].find((b) => b.textContent === name)!;
    const waiting = plugin.host.openBook(walden, pdfBytes('walden'));
    await waitFor(() => expect(Modal.opened[0]?.titleEl.textContent).toBe('This book’s highlights aren’t here'));
    expect(Modal.opened[0].contentEl.textContent).toContain('If Obsidian Sync is still bringing it, wait and open the book again.');
    button('Wait').click();
    await expect(waiting).rejects.toThrow('that file isn’t there');
    expect(plugin.store.bookIdForPath('Books/Walden.pdf')).toBe(id);
    const starting = plugin.host.openBook(walden, pdfBytes('walden'));
    await waitFor(() => expect(Modal.opened).toHaveLength(1));
    button('Start over').click();
    const book = await starting;
    expect(plugin.store.bookIdForPath('Books/Walden.pdf')).toBe(book.id);
    expect(plugin.store.peek(book.id)?.annotations).toEqual([]);
  });
});

// ---- Marknest's own: beside Readside, the books turned off, an import ----
const registry = () =>
  (app as unknown as { viewRegistry: { typeByExtension: Record<string, string>; getTypeByExtension(e: string): string | undefined } }).viewRegistry;
const button = (name: string) => [...(Modal.opened[0]?.contentEl.querySelectorAll('button') ?? [])].find((b) => b.textContent === name)!;

describe('beside Readside', () => {
  it('the claim on .pdf waits until every plugin has loaded: Readside’s, made after Marknest loaded, is left alone', async () => {
    app = makeApp();
    walden = app.vault.addBinary('Books/Walden.pdf', pdfBytes('walden'));
    app.workspace.viewCreators.set('pdf', (leaf) => new PdfView(leaf));
    plugin = new BooksPlugin(app, manifest);
    plugin.savedData = { openPdfsInMarknest: true };
    await plugin.onload();
    await plugin.ready;
    // Loaded, but not every plugin has: nothing is claimed, and a PDF opened in the viewer stays there.
    expect(registry().getTypeByExtension('pdf')).toBe('pdf');
    const early = await openIn('pdf', 'Books/Walden.pdf');
    app.workspace.trigger('file-open', walden);
    await tick();
    expect(early.view.getViewType()).toBe('pdf');
    // Readside loads after Marknest and maps .pdf to its reader.
    registry().typeByExtension.pdf = 'margin-reader';
    app.workspace.layoutReady();
    expect(registry().getTypeByExtension('pdf')).toBe('margin-reader');
    // A PDF in Obsidian's viewer is one the user chose there: not taken over.
    const leaf = await openIn('pdf', 'Books/Walden.pdf');
    app.workspace.trigger('file-open', walden);
    await tick();
    await tick();
    expect(leaf.view.getViewType()).toBe('pdf');
    // "Open in Marknest" still opens it here.
    await plugin.openInMarknest(walden);
    await screen.findByRole('heading', { name: 'Walden' });
    expect(marginLeaves()).toHaveLength(1);
    // The setting toggled, the books turned off, Marknest unloaded: Readside keeps .pdf.
    plugin.settings.openPdfsInMarknest = false;
    await plugin.saveSettings();
    plugin.settings.openPdfsInMarknest = true;
    await plugin.saveSettings();
    await plugin.setBooks(false);
    plugin.unload();
    await plugin.unloading;
    expect(registry().getTypeByExtension('pdf')).toBe('margin-reader');
    plugin = null;
  });
});

describe('the books turned off, and on again', () => {
  it('off: the reader tabs close after their last writes, .pdf goes back, and "Open in Marknest" says the books are off', async () => {
    const p = await setup({ openPdfsInMarknest: true });
    await p.openInMarknest(walden);
    await screen.findByRole('heading', { name: 'Walden' });
    const id = p.store.bookIdForPath('Books/Walden.pdf')!;
    await backend().createAnnotation({ bookId: id, location: pdfLocation({ page: 1, start: 0, end: 5 }), quote: 'Hello', color: 'yellow' });
    expect(registry().getTypeByExtension('pdf')).toBe(VIEW_TYPE);
    await p.setBooks(false);
    expect(marginLeaves()).toHaveLength(0);
    expect(p.views.size).toBe(0);
    expect(registry().getTypeByExtension('pdf')).toBe('pdf');
    expect(backend()).not.toBeInstanceOf(VaultBackend);
    expect(JSON.parse(app.vault.adapter.files.get(`${BOOKS}/${id}.json`) as string).annotations.map((a: { quote: string }) => a.quote)).toEqual(['Hello']);
    // Nothing of the books runs: a PDF in the viewer stays, and "Open in Marknest" opens nothing.
    const leaf = await openIn('pdf', 'Books/Walden.pdf');
    app.workspace.trigger('file-open', walden);
    await tick();
    expect(leaf.view.getViewType()).toBe('pdf');
    Notice.messages.length = 0;
    await p.openInMarknest(walden);
    expect(Notice.messages).toEqual(['Marknest’s books are off. Turn them on in Settings → Marknest → Books.']);
    expect(marginLeaves()).toHaveLength(0);
    expect(app.workspace.getActiveViewOfType(MarginView)).toBeNull();
  });

  it('on again: .pdf is Marknest’s again, and the book opens with its highlights', async () => {
    const p = await setup({ openPdfsInMarknest: true });
    await p.openInMarknest(walden);
    await screen.findByRole('heading', { name: 'Walden' });
    const id = p.store.bookIdForPath('Books/Walden.pdf')!;
    const ann = await backend().createAnnotation({ bookId: id, location: pdfLocation({ page: 1, start: 0, end: 5 }), quote: 'Hello', color: 'yellow' });
    await p.setBooks(false);
    expect(await p.setBooks(true)).toBeNull();
    await p.ready;
    expect(registry().getTypeByExtension('pdf')).toBe(VIEW_TYPE);
    expect(backend()).toBeInstanceOf(VaultBackend);
    await p.openInMarknest(walden);
    await screen.findByRole('heading', { name: 'Walden' });
    expect((await backend().getAnnotation(ann.id)).quote).toBe('Hello');
  });

  it('the setting off by default; on with the books off, it claims nothing until they are on', async () => {
    const p = await setup({ booksEnabled: false });
    expect(p.settings.openPdfsInMarknest).toBe(false);
    p.settings.openPdfsInMarknest = true;
    await p.saveSettings();
    expect(registry().getTypeByExtension('pdf')).toBe('pdf');
    await p.setBooks(true);
    expect(registry().getTypeByExtension('pdf')).toBe(VIEW_TYPE);
  });
});

describe('importing from Readside with a book open', () => {
  it('the dialog says the open books close; Import closes them, and Readside’s book then opens with its highlights', async () => {
    const p = await setup();
    await p.openInMarknest(walden);
    await screen.findByRole('heading', { name: 'Walden' });
    const RS = '.obsidian/plugins/readside';
    const at = '2026-12-01T00:00:00.000Z';
    const fp = await fingerprint(pdfBytes('other'));
    const file = {
      version: 1,
      book: { id: 'rs-other', contentHash: fp, path: 'Books/Other.pdf', format: 'pdf', title: 'Other', author: null, lastLocation: null, addedAt: at, openedAt: null, zoom: null, progress: null },
      annotations: [{ id: 'rs-h1', bookId: 'rs-other', location: serializeLocation(pdfLocation({ page: 1, start: 0, end: 4 })), quote: 'From Readside', color: 'yellow', note: null, unanchored: false, createdAt: at, updatedAt: at }],
      thoughts: [],
    };
    for (const f of [RS, `${RS}/books`]) app.vault.adapter.folders.add(f);
    app.vault.adapter.files.set(`${RS}/books/rs-other.json`, JSON.stringify(file));
    app.vault.adapter.files.set(`${RS}/index.json`, JSON.stringify({ version: 1, entries: { 'Books/Other.pdf': { bookId: 'rs-other', fingerprint: fp, missing: false } } }));
    Notice.messages.length = 0;
    const importing = p.books.importReadside();
    await waitFor(() => expect(Modal.opened[0]?.titleEl.textContent).toBe('Import from Readside'));
    expect(Modal.opened[0].contentEl.textContent).toContain('The books open in Marknest close while it imports.');
    button('Import').click();
    await importing;
    expect(marginLeaves()).toHaveLength(0);
    expect(Notice.messages.at(-1)).toContain('Marknest imported Readside’s books');
    const store = (await p.books.loaded())!;
    expect(store.bookIdForPath('Books/Other.pdf')).toBe('rs-other');
    await p.openInMarknest(app.vault.getFileByPath('Books/Other.pdf')!);
    await screen.findByRole('heading', { name: 'Other' });
    expect((await backend().getAnnotation('rs-h1')).quote).toBe('From Readside');
  });

  it('with no book open, the dialog doesn’t mention closing', async () => {
    const p = await setup();
    const RS = '.obsidian/plugins/readside';
    const fp = await fingerprint(pdfBytes('other'));
    const at = '2026-12-01T00:00:00.000Z';
    for (const f of [RS, `${RS}/books`]) app.vault.adapter.folders.add(f);
    app.vault.adapter.files.set(`${RS}/books/rs-other.json`, JSON.stringify({
      version: 1,
      book: { id: 'rs-other', contentHash: fp, path: 'Books/Other.pdf', format: 'pdf', title: 'Other', author: null, lastLocation: null, addedAt: at, openedAt: null, zoom: null, progress: null },
      annotations: [], thoughts: [],
    }));
    app.vault.adapter.files.set(`${RS}/index.json`, JSON.stringify({ version: 1, entries: { 'Books/Other.pdf': { bookId: 'rs-other', fingerprint: fp, missing: false } } }));
    const importing = p.books.importReadside();
    await waitFor(() => expect(Modal.opened).toHaveLength(1));
    expect(Modal.opened[0].contentEl.textContent).not.toContain('close while it imports');
    button('Cancel').click();
    await importing;
  });
});

describe('EPUBs', () => {
  const addMoby = () =>
    app.vault.addBinary('Books/Moby.epub', makeEpub({ title: 'Moby-Dick', creator: 'Herman Melville', sections: [{ name: 'a.xhtml', html: '<p>Call me Ishmael.</p>' }] }));

  it('.epub opens in Marknest once every plugin has loaded, with the books on; unload hands it back', async () => {
    app = makeApp();
    plugin = new BooksPlugin(app, manifest);
    await plugin.onload();
    await plugin.ready;
    expect(registry().getTypeByExtension('epub')).toBeUndefined();
    app.workspace.layoutReady();
    expect(registry().getTypeByExtension('epub')).toBe(VIEW_TYPE);
    // .pdf stays with Obsidian's viewer (the setting is off).
    expect(registry().getTypeByExtension('pdf')).toBe('pdf');
    plugin.unload();
    await plugin.unloading;
    expect(registry().getTypeByExtension('epub')).toBeUndefined();
    plugin = null;
  });

  it('Readside’s claim on .epub, made after Marknest loaded, is left alone: with the books off and on again, and at unload', async () => {
    app = makeApp();
    plugin = new BooksPlugin(app, manifest);
    await plugin.onload();
    await plugin.ready;
    registry().typeByExtension.epub = 'margin-reader';
    app.workspace.layoutReady();
    expect(registry().getTypeByExtension('epub')).toBe('margin-reader');
    await plugin.setBooks(false);
    expect(await plugin.setBooks(true)).toBeNull();
    await plugin.ready;
    expect(registry().getTypeByExtension('epub')).toBe('margin-reader');
    plugin.unload();
    await plugin.unloading;
    expect(registry().getTypeByExtension('epub')).toBe('margin-reader');
    plugin = null;
  });

  it('unload leaves .epub alone when another plugin took it over since', async () => {
    const p = await setup();
    registry().typeByExtension.epub = 'someone-else';
    p.unload();
    await p.unloading;
    expect(registry().getTypeByExtension('epub')).toBe('someone-else');
    plugin = null;
  });

  it('a stale .epub mapping to Marknest (left from before) is kept, and handed back at unload', async () => {
    app = makeApp();
    registry().typeByExtension.epub = VIEW_TYPE;
    plugin = new BooksPlugin(app, manifest);
    await plugin.onload();
    app.workspace.layoutReady();
    await plugin.ready;
    expect(registry().getTypeByExtension('epub')).toBe(VIEW_TYPE);
    plugin.unload();
    await plugin.unloading;
    expect(registry().getTypeByExtension('epub')).toBeUndefined();
    plugin = null;
  });

  it('the books off: .epub is nobody’s and no menu offers Marknest; on again, it is Marknest’s', async () => {
    const p = await setup();
    const moby = addMoby();
    expect(registry().getTypeByExtension('epub')).toBe(VIEW_TYPE);
    await p.setBooks(false);
    expect(registry().getTypeByExtension('epub')).toBeUndefined();
    const menu = new Menu();
    app.workspace.trigger('file-menu', menu, moby, 'file-explorer');
    expect(menu.items).toHaveLength(0);
    expect(p.command('open-current-file').checkCallback!(true)).toBe(false);
    expect(await p.setBooks(true)).toBeNull();
    await p.ready;
    expect(registry().getTypeByExtension('epub')).toBe(VIEW_TYPE);
  });

  it('with the books off from the start, .epub is not claimed', async () => {
    await setup({ booksEnabled: false });
    expect(registry().getTypeByExtension('epub')).toBeUndefined();
  });

  it('a refused claim on .epub does not stop the books', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const p = await setup({}, { fallback: true });
      expect(registry().getTypeByExtension('epub')).toBeUndefined();
      expect(p.store).toBeTruthy();
      expect(warn).toHaveBeenCalledWith('marknest: could not change which view opens EPUBs', expect.any(Error));
      // "Open in Marknest" still opens it.
      await p.openInMarknest(addMoby());
      await waitFor(() => expect(marginLeaves()).toHaveLength(1));
    } finally {
      warn.mockRestore();
    }
  });

  it('the file menu and the editor menu offer "Open in Marknest" for an EPUB', async () => {
    await setup();
    const moby = addMoby();
    const menu = new Menu();
    app.workspace.trigger('file-menu', menu, moby, 'file-explorer');
    expect(menu.items.map((i) => i.title)).toEqual(['Open in Marknest']);
    const line = 'See [[Books/Moby.epub]] today';
    const ed = new Menu();
    app.workspace.trigger('editor-menu', ed, { getCursor: () => ({ line: 0, ch: 8 }), getLine: () => line }, { file: null });
    expect(ed.items.map((i) => i.title)).toEqual(['Open in Marknest']);
    menu.items[0].handler!();
    await waitFor(() => expect(marginLeaves()).toHaveLength(1));
    expect((marginLeaves()[0].view as MarginView).file?.path).toBe('Books/Moby.epub');
  });

  it('"Open current book" works for an active EPUB', async () => {
    const p = await setup();
    addMoby();
    const cmd = p.command('open-current-file');
    await openIn('markdown', 'Books/Moby.epub');
    expect(cmd.checkCallback!(true)).toBe(true);
  });

  it('opening an EPUB makes an epub book named and authored by its OPF', async () => {
    const p = await setup();
    const moby = addMoby();
    await p.openInMarknest(moby);
    await waitFor(() => expect(p.store.bookIdForPath('Books/Moby.epub')).not.toBeNull());
    const book = p.store.peek(p.store.bookIdForPath('Books/Moby.epub')!)!.book;
    expect(book).toMatchObject({ format: 'epub', title: 'Moby-Dick', author: 'Herman Melville' });
    await waitFor(() => expect((marginLeaves()[0].view as MarginView).getDisplayText()).toBe('Moby-Dick'));
  });

  it('an EPUB that can’t be read as one still opens under its file name', async () => {
    const p = await setup();
    const bad = app.vault.addBinary('Books/Broken.epub', pdfBytes('not a zip'));
    await p.openInMarknest(bad);
    await waitFor(() => expect(p.store.bookIdForPath('Books/Broken.epub')).not.toBeNull());
    expect(p.store.peek(p.store.bookIdForPath('Books/Broken.epub')!)!.book).toMatchObject({ format: 'epub', title: 'Broken', author: null });
  });

  it('an EPUB opens without Obsidian’s pdf.js: not loaded for it, and not needed when it can’t load', async () => {
    __failPdfJs(new Error('no engine'));
    try {
      const p = await setup();
      const moby = addMoby();
      const book = await p.host.openBook(moby, await app.vault.readBinary(moby), () => ({ title: 'Moby-Dick', author: 'Herman Melville' }));
      expect(book).toMatchObject({ format: 'epub', title: 'Moby-Dick' });
      expect(() => pdfjs()).toThrow();
    } finally {
      __failPdfJs(null);
    }
  });

  it('obsidian://marknest opens an EPUB and jumps to its epub location', async () => {
    const p = await setup();
    addMoby();
    const loc = epubLocation({ section: 1, start: 4, end: 9 });
    await p.protocolHandlers.get('marknest')!({ action: 'marknest', file: 'Books/Moby.epub', loc: serializeLocation(loc) });
    await waitFor(() => expect(marginLeaves()).toHaveLength(1));
    await waitFor(() => expect(fake.goTo).toHaveBeenCalledWith(loc, expect.anything()));
  });
});

describe('translation through the plugin’s host', () => {
  const rect = { top: 10, bottom: 30, left: 10, right: 110, width: 100, height: 20, x: 10, y: 10, toJSON() {} } as DOMRect;
  const select = () => act(() => fake.emitSelection({ location: pdfLocation({ page: 1, start: 0, end: 4 }), quote: 'word', rect }));

  it('no host: no Translate in the reader', async () => {
    const p = await setup();
    expect(p.host.translate!()).toBeNull();
    await p.openInMarknest(walden);
    await screen.findByRole('heading', { name: 'Walden' });
    select();
    expect(screen.getByRole('dialog', { name: 'Annotation actions' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Translate/ })).toBeNull();
  });

  it('with it (main.ts: the notes’ Google), Translate shows the provider’s translation, and no download', async () => {
    const provider = { translate: vi.fn(async (text: string, _from: string | null, to: string) => ({ text: `[${to}] ${text}`, from: 'en' })) };
    const languages = () => [
      { code: 'en', name: 'English' },
      { code: 'ja', name: '日本語' },
    ];
    const t = new BookTranslateHost({ provider, target: () => 'ja', setTarget: () => {}, languages });
    const p = await setup({}, { translation: t });
    expect(p.host.translate!()).toBe(t);
    await p.openInMarknest(walden);
    await screen.findByRole('heading', { name: 'Walden' });
    select();
    fireEvent.click(screen.getByRole('button', { name: /^Translate/ }));
    expect(await screen.findByText('[ja] word')).toBeTruthy();
    expect(provider.translate).toHaveBeenCalledWith('word', null, 'ja', expect.anything());
    expect(screen.queryByRole('button', { name: /^Download/ })).toBeNull();
  });
});
