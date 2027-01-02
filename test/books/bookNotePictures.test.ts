// Marknest's own: the box pictures of the book notes on Marknest's test plugin (plugin.ts): made once and embedded,
// shown in the reader's list, another device's waited for and used, tidied on their own once their grace period is
// over, moved with the notes folder or to a folder of their own, none while book notes are off. The drawing is stood in for (renderBoxes).
import { screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/books/renderers/pdf/PdfRenderer', async () => ({ PdfRenderer: (await import('./fakeRenderer')).FakePdfRenderer }));
vi.mock('../../src/books/boxImages/render', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/books/boxImages/render')>();
  /** A PNG's first bytes for a picture 750 px wide (a box 250 pt wide at 3×), then the box's id. */
  const png = (tag: string) => {
    const extra = new TextEncoder().encode(tag);
    const b = new Uint8Array(33 + extra.length);
    b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
    new DataView(b.buffer).setUint32(16, 750);
    new DataView(b.buffer).setUint32(20, 200);
    b.set(extra, 33);
    return b.buffer;
  };
  return {
    ...real,
    renderBoxes: vi.fn(async (_lib: unknown, _options: unknown, _pdf: ArrayBuffer, crops: readonly { id: string }[]) => new Map(crops.map((c) => [c.id, { bytes: png(c.id), width: 417 }]))),
  };
});

import { Notice, __setPdfJs, type App, type TFile } from 'obsidian';
import * as bodySaves from '../../src/books/features/notebook/bodySaves';
import { backend, setBackend } from '../../src/books/lib/backend';
import { renderBoxes } from '../../src/books/boxImages/render';
import { pdfLocation, serializeLocation } from '../../src/books/model/location';
import type { Annotation } from '../../src/books/model/types';
import { PICTURE_WAITS } from '../../src/books/notes/bookNotes';
import { BOOKS, BooksPlugin } from './plugin';
import { makeApp, manifest, pdfBytes } from './helpers';

const fakePdfjs = {
  getDocument: () => ({
    promise: Promise.resolve({
      numPages: 3,
      getOutline: async () => [],
      getDestination: async () => null,
      getPageIndex: async () => 0,
      destroy: async () => {},
    }),
  }),
};

let app: App;
let plugin: BooksPlugin | null = null;
let walden: TFile;
const drawn = vi.mocked(renderBoxes);

async function setup(delayMs = 10) {
  __setPdfJs(fakePdfjs);
  app = makeApp();
  walden = app.vault.addBinary('Books/Walden.pdf', pdfBytes('walden'));
  plugin = new BooksPlugin(app, manifest);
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
const LOCATION = pdfLocation({ page: 1, start: 0, end: 8, y: 0.2, box: { x: 0.1, y: 0.2, w: 0.5, h: 0.2 } });
const box = (p: BooksPlugin) => backend().createAnnotation({ bookId: idOf(p), location: LOCATION, quote: 'Boxed', color: 'yellow' });
const pictureOf = (a: Pick<Annotation, 'id'>, folder = 'Marknest') => `${folder}/Marknest images/Walden/p1-${a.id.slice(0, 8)}.png`;
const note = () => app.vault.getFileByPath('Marknest/Walden.md');
const noteText = async () => (note() ? app.vault.read(note()!) : '');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

afterEach(async () => {
  if (plugin) {
    plugin.unload();
    await plugin.unloading;
    await app.workspace.viewsClosing;
  }
  plugin = null;
  drawn.mockClear();
  vi.restoreAllMocks();
  setBackend(null);
  bodySaves.resetBodySavesForTests();
  document.body.replaceChildren();
  Notice.messages = [];
});

describe('box pictures in the book notes', () => {
  it('a box goes into its note as its picture, drawn once under Marknest images/<note>/; the reader’s list shows it', async () => {
    const p = await setup();
    const a = await box(p);
    await waitFor(async () => expect(await noteText()).toContain(`> ![[${pictureOf(a)}|417]]`));
    expect(await noteText()).not.toContain('not made yet');
    expect(drawn).toHaveBeenCalledTimes(1);
    expect(app.vault.getFileByPath(pictureOf(a))).not.toBeNull();
    const list = p.reader.host.boxes!();
    await waitFor(() => expect(list.image(a)).toEqual({ url: app.vault.getResourcePath(app.vault.getFileByPath(pictureOf(a))!), width: 417 }));
    // Another change: the note is written again with the same picture, nothing drawn again.
    await backend().createAnnotation({ bookId: idOf(p), location: pdfLocation({ page: 2, start: 0, end: 5 }), quote: 'Later', color: 'green' });
    await waitFor(async () => expect(await noteText()).toContain('> Later'));
    expect(await noteText()).toContain(`> ![[${pictureOf(a)}|417]]`);
    expect(drawn).toHaveBeenCalledTimes(1);
  });

  /** Another device adds a box to the book (its file on disk, then the store's sync). */
  async function otherDeviceBoxes(p: BooksPlugin): Promise<Annotation> {
    await backend().createAnnotation({ bookId: idOf(p), location: pdfLocation({ page: 2, start: 0, end: 5 }), quote: 'Mine', color: 'green' });
    await waitFor(async () => expect(await noteText()).toContain('> Mine'));
    await p.store.flush(idOf(p));
    const path = `${BOOKS}/${idOf(p)}.json`;
    const f = JSON.parse(await app.vault.adapter.read(path)) as { annotations: Record<string, unknown>[] };
    const theirs = { ...f.annotations[0], id: 'phone000-box', quote: 'Boxed on the phone', location: serializeLocation(LOCATION), createdAt: 'z', updatedAt: 'z' };
    f.annotations.push(theirs);
    await app.vault.adapter.write(path, JSON.stringify(f, null, 2));
    await p.store.syncFromDisk(idOf(p));
    return theirs as unknown as Annotation;
  }

  it('another device’s box: the note waits for that device’s picture and uses it; nothing is drawn here', async () => {
    const p = await setup();
    notes(p).scheduler.syncedDelayMs = 60;
    const theirs = await otherDeviceBoxes(p);
    await sleep(80);
    // Waiting: the note isn't written without the picture.
    expect(await noteText()).not.toContain('not made yet');
    expect(await noteText()).not.toContain(pictureOf(theirs));
    // The phone's picture comes through the sync.
    const bytes = await (await import('../../src/books/boxImages/render')).renderBoxes(null as never, {}, new ArrayBuffer(0), [{ id: theirs.id, page: 1, box: { x: 0, y: 0, w: 1, h: 1 } }]);
    drawn.mockClear();
    await app.vault.createFolder('Marknest/Marknest images');
    await app.vault.createFolder('Marknest/Marknest images/Walden');
    await app.vault.createBinary(pictureOf(theirs), bytes.get(theirs.id)!.bytes);
    await waitFor(async () => expect(await noteText()).toContain(`> ![[${pictureOf(theirs)}|417]]`));
    expect(drawn).not.toHaveBeenCalled();
  });

  it(`another device’s box whose picture never comes: drawn here after ${PICTURE_WAITS} waits`, async () => {
    const p = await setup();
    const theirs = await otherDeviceBoxes(p);
    await waitFor(async () => expect(await noteText()).toContain(`> ![[${pictureOf(theirs)}|417]]`));
    expect(drawn).toHaveBeenCalledTimes(1);
  });

  it('a deleted box: its picture goes to the trash on its own once its grace period is over', async () => {
    const p = await setup();
    notes(p).pictures.graceMs = 100;
    notes(p).sweepMarginMs = 10;
    const a = await box(p);
    await waitFor(async () => expect(await noteText()).toContain(pictureOf(a)));
    await backend().deleteAnnotation(a.id);
    await waitFor(async () => expect(await noteText()).not.toContain(pictureOf(a)));
    // Through the grace period it stays.
    expect(app.vault.getFileByPath(pictureOf(a))).not.toBeNull();
    await waitFor(() => expect(app.vault.trashed).toEqual([{ path: pictureOf(a), system: true }]), { timeout: 3000 });
    expect(app.vault.getFileByPath(pictureOf(a))).toBeNull();
  });

  it('the notes folder moved: the pictures go with it, and the note embeds them there', async () => {
    const p = await setup();
    const a = await box(p);
    await waitFor(async () => expect(await noteText()).toContain(pictureOf(a)));
    p.settings.bookNotesFolder = 'Reading';
    await notes(p).moveFolder('Marknest', 'Reading');
    expect(app.vault.getFileByPath(pictureOf(a, 'Reading'))).not.toBeNull();
    expect(app.vault.getFileByPath(pictureOf(a))).toBeNull();
    await backend().createAnnotation({ bookId: idOf(p), location: pdfLocation({ page: 2, start: 0, end: 5 }), quote: 'Later', color: 'green' });
    const moved = () => app.vault.getFileByPath('Reading/Walden.md');
    await waitFor(async () => expect(moved() && (await app.vault.read(moved()!))).toContain(`> ![[${pictureOf(a, 'Reading')}|417]]`));
    expect(drawn).toHaveBeenCalledTimes(1);
  });

  // Marknest: a folder of their own for the pictures (Settings → Box images folder).
  const OWN = '05 assets/box images';
  const ownPicture = (a: Pick<Annotation, 'id'>) => `${OWN}/Walden/p1-${a.id.slice(0, 8)}.png`;
  const later = (p: BooksPlugin) => backend().createAnnotation({ bookId: idOf(p), location: pdfLocation({ page: 2, start: 0, end: 5 }), quote: 'Later', color: 'green' });
  /** Obsidian's renameFile also rewrites the links to what it moves, in every note. */
  const rewritingLinks = () => {
    const rename = app.fileManager.renameFile.bind(app.fileManager);
    vi.spyOn(app.fileManager, 'renameFile').mockImplementation(async (file, to) => {
      const from = file.path;
      await rename(file, to);
      for (const md of app.vault.getMarkdownFiles()) {
        const text = await app.vault.read(md);
        if (text.includes(`${from}/`)) await app.vault.modify(md, text.split(`${from}/`).join(`${to}/`));
      }
    });
  };

  it('a folder of their own: the pictures move there now and are used there, never drawn again, the note kept Marknest’s', async () => {
    const p = await setup();
    const a = await box(p);
    await waitFor(async () => expect(await noteText()).toContain(pictureOf(a)));
    rewritingLinks();
    p.settings.boxImagesFolder = OWN;
    expect(await notes(p).movePicturesFolder('Marknest/Marknest images', OWN)).toBe(true);
    expect(app.vault.getFileByPath(ownPicture(a))).not.toBeNull();
    expect(app.vault.getFileByPath(pictureOf(a))).toBeNull();
    expect(await noteText()).toContain(`> ![[${ownPicture(a)}|417]]`);
    // A new box's picture is made there; the note is written again, with no "(edited …)" copy of it.
    const b = await backend().createAnnotation({ bookId: idOf(p), location: pdfLocation({ page: 1, start: 9, end: 12, y: 0.5, box: { x: 0.1, y: 0.5, w: 0.5, h: 0.2 } }), quote: 'Two', color: 'green' });
    await waitFor(async () => expect(await noteText()).toContain(ownPicture(b)));
    expect(await noteText()).toContain(ownPicture(a));
    expect(drawn).toHaveBeenCalledTimes(2);
    expect(app.vault.getMarkdownFiles().map((f) => f.path).filter((x) => x.includes('(edited'))).toEqual([]);
  });

  it('a folder of their own, the links not updated by Obsidian (“Don’t update”): the note is written again with them there', async () => {
    const p = await setup();
    const a = await box(p);
    await waitFor(async () => expect(await noteText()).toContain(pictureOf(a)));
    p.settings.boxImagesFolder = OWN;
    expect(await notes(p).movePicturesFolder('Marknest/Marknest images', OWN)).toBe(true);
    await waitFor(async () => expect(await noteText()).toContain(`> ![[${ownPicture(a)}|417]]`));
    expect(await noteText()).not.toContain(pictureOf(a));
    expect(drawn).toHaveBeenCalledTimes(1);
    expect(app.vault.getMarkdownFiles().map((f) => f.path).filter((x) => x.includes('(edited'))).toEqual([]);
  });

  it('a folder of their own that is there already: the pictures stay where they are', async () => {
    const p = await setup();
    const a = await box(p);
    await waitFor(async () => expect(await noteText()).toContain(pictureOf(a)));
    await app.vault.createFolder('05 assets');
    await app.vault.createFolder(OWN);
    p.settings.boxImagesFolder = OWN;
    expect(await notes(p).movePicturesFolder('Marknest/Marknest images', OWN)).toBe(false);
    expect(app.vault.getFileByPath(pictureOf(a))).not.toBeNull();
  });

  it('with a folder of their own, the notes folder moves without them', async () => {
    const p = await setup();
    const a = await box(p);
    await waitFor(async () => expect(await noteText()).toContain(pictureOf(a)));
    p.settings.boxImagesFolder = OWN;
    await notes(p).movePicturesFolder('Marknest/Marknest images', OWN);
    p.settings.bookNotesFolder = 'Reading';
    await notes(p).moveFolder('Marknest', 'Reading');
    expect(app.vault.getFileByPath(ownPicture(a))).not.toBeNull();
    expect(app.vault.getFolderByPath('Reading/Marknest images')).toBeNull();
    await later(p);
    const moved = () => app.vault.getFileByPath('Reading/Walden.md');
    await waitFor(async () => expect(moved() && (await app.vault.read(moved()!))).toContain(`> ![[${ownPicture(a)}|417]]`));
    expect(drawn).toHaveBeenCalledTimes(1);
  });

  it('the notes folder moved, Obsidian rewriting the links: the note stays Marknest’s, with no "(edited …)" copy', async () => {
    const p = await setup();
    const a = await box(p);
    await waitFor(async () => expect(await noteText()).toContain(pictureOf(a)));
    rewritingLinks();
    p.settings.bookNotesFolder = 'Reading';
    await notes(p).moveFolder('Marknest', 'Reading');
    await later(p);
    const moved = () => app.vault.getFileByPath('Reading/Walden.md');
    await waitFor(async () => expect(moved() && (await app.vault.read(moved()!))).toContain('Later'));
    expect(app.vault.getMarkdownFiles().map((f) => f.path).filter((x) => x.includes('(edited'))).toEqual([]);
  });

  it('book notes off: no picture is made', async () => {
    const p = await setup();
    p.settings.bookNotesEnabled = false;
    const a = await box(p);
    await sleep(60);
    expect(drawn).not.toHaveBeenCalled();
    expect(app.vault.getFileByPath(pictureOf(a))).toBeNull();
  });
});
