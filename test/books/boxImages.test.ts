// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: obsidian/test/boxImages.test.ts.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: import paths, Marknest's names and note form; the drawing's test is in boxRender.test.ts. The
// pictures are found by name (another device's is used, never drawn again, never removed here), their width comes from
// their pixels, this device's record is in the vault's storage on this device; new tests for those, for draw: false, for
// when to look again, and for the record following a moved folder.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App, type MemoryAdapter } from 'obsidian';
import { STORAGE } from '../../src/names';
import { boxCaptionOf, boxShownAs, isImageBox, listedQuote } from '../../src/books/lib/boxes';
import { labelText, placeAt, thoughtLabel, thoughtPlace } from '../../src/books/lib/labels';
import { parseLocation, pdfLocation, serializeLocation } from '../../src/books/model/location';
import type { Annotation, Book, PdfBox, Thought } from '../../src/books/model/types';
import { computeAutoLabels } from '../../src/books/features/reader/useAutoLabels';
import { VaultBackend } from '../../src/books/backend/vaultBackend';
import { BOX_IMAGE_GRACE_MS, BoxImages, type BoxImagesDeps } from '../../src/books/boxImages/boxImages';
import { pictureWidth, type BoxCrop, type BoxPicture } from '../../src/books/boxImages/render';
import { generateNote, imageEmbed } from '../../src/books/notes/generate';
import { BookStore, type RecoveryEvent } from '../../src/books/store/bookStore';
import type { BookFile } from '../../src/books/store/types';
import { pluginAdapter, ROOT } from './helpers';

const BOX: PdfBox = { x: 0.1, y: 0.25, w: 0.5, h: 0.2 };
const boxLoc = (start = 3, end = 20, page = 2, box: PdfBox = BOX) => serializeLocation(pdfLocation({ page, start, end, y: box.y, box }));
const TEXT_LOC = serializeLocation(pdfLocation({ page: 2, start: 30, end: 40 }));

function annotation(id: string, location: string, extra: Partial<Annotation> = {}): Annotation {
  return {
    id,
    bookId: 'book-1',
    location,
    quote: '∑ x2 garbled = y',
    color: 'yellow',
    note: null,
    unanchored: false,
    createdAt: '2026-12-24T10:00:00.000Z',
    updatedAt: '2026-12-24T10:00:00.000Z',
    ...extra,
  };
}

const BOOK: Book = {
  id: 'book-1',
  contentHash: '3:abc',
  path: 'Papers/Paper.pdf',
  format: 'pdf',
  title: 'Paper',
  author: null,
  lastLocation: null,
  addedAt: '2026-12-24T09:00:00.000Z',
  openedAt: null,
  zoom: null,
  progress: 0.5,
};

const bookFile = (annotations: Annotation[], thoughts: Thought[] = []): BookFile => ({ version: 1, book: BOOK, annotations, thoughts });

/** A PNG's first bytes (its signature and IHDR) for a picture `width` × `height` px, then `tag`, so pictures differ. */
function png(width: number, height: number, tag = ''): ArrayBuffer {
  const extra = new TextEncoder().encode(tag);
  const b = new Uint8Array(33 + extra.length);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const view = new DataView(b.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  b.set(extra, 33);
  return b.buffer;
}

describe('how a box goes into notes (boxAs)', () => {
  it('a box without the field (made before it) is an image; its own choice wins; a box around no text is always an image', () => {
    expect(boxShownAs(annotation('a', boxLoc()))).toBe('image');
    expect(boxShownAs(annotation('a', boxLoc(), { boxAs: 'text' }))).toBe('text');
    expect(boxShownAs(annotation('a', boxLoc(), { boxAs: 'image' }))).toBe('image');
    expect(boxShownAs(annotation('a', boxLoc(4, 4), { boxAs: 'text', quote: 'Boxed area' }))).toBe('image');
    // Not a box: no choice at all, whatever the field says.
    expect(boxShownAs(annotation('a', TEXT_LOC, { boxAs: 'image' }))).toBeNull();
    // A value another version (or a hand edit) left that is not one of the two: an image.
    expect(boxShownAs({ location: boxLoc(), boxAs: 'picture' })).toBe('image');
  });

  it('an image box is listed by its caption, never by its text', () => {
    const a = annotation('a', boxLoc());
    expect(isImageBox(a)).toBe(true);
    expect(boxCaptionOf(a)).toBe('p. 2 · Box');
    expect(listedQuote(a)).toBe('p. 2 · Box');
    expect(listedQuote({ ...a, boxAs: 'text' })).toBe('∑ x2 garbled = y');
    expect(listedQuote(annotation('b', TEXT_LOC))).toBe('∑ x2 garbled = y');
  });

  it('a thought on an image box is named p. N · Box, even with a label stored from the text; renamed, it keeps its name', async () => {
    const box = annotation('a', boxLoc());
    const t: Thought = {
      id: 't1',
      bookId: 'book-1',
      body: 'why',
      anchorId: 'a',
      location: null,
      position: 0,
      createdAt: box.createdAt,
      updatedAt: box.createdAt,
      labelSection: 'Methods',
      labelSnippet: 'p. 2 · “∑ x2 garbled = y”',
      labelCustom: null,
    };
    const place = thoughtPlace(t, new Map([['a', box]]))!;
    expect(place.asImage).toBe(true);
    expect(labelText(thoughtLabel(t, place))).toBe('Methods — p. 2 · Box');
    expect(labelText(thoughtLabel({ ...t, labelCustom: 'My name' }, place))).toBe('My name');
    // Switched to text, it is named by the text again.
    const asText = placeAt(parseLocation(box.location)!, { ...box, boxAs: 'text' });
    expect(labelText(thoughtLabel(t, asText))).toBe('Methods — p. 2 · “∑ x2 garbled = y”');
    // What the reader stores for it: the caption, from no page text.
    const getPageText = vi.fn(async () => 'page text');
    expect(await computeAutoLabels(place, [], getPageText)).toEqual({ section: null, snippet: 'p. 2 · Box' });
    expect(getPageText).not.toHaveBeenCalled();
  });
});

describe('boxAs in the vault backend', () => {
  let store: BookStore;
  let backend: VaultBackend;
  let bookId: string;
  let ids = 0;
  beforeEach(async () => {
    ids = 0;
    store = new BookStore(pluginAdapter(), ROOT, { uuid: () => `id-${++ids}`, coalesceMs: 0 });
    await store.load();
    bookId = (await store.openPath('Books/a.pdf', '3:aaa', 'a')).book.id;
    backend = new VaultBackend(store, { readBytes: vi.fn(async () => new ArrayBuffer(4)), confirm: vi.fn(async () => true) });
  });
  const box = (extra: object = {}, start = 3, end = 20) =>
    backend.createAnnotation({ bookId, location: parseLocation(boxLoc(start, end))!, quote: 'inside', color: 'yellow', ...extra });

  it('a box keeps the choice it was made with; a text highlight gets none; a box around no text is an image', async () => {
    expect((await box({ boxAs: 'text' })).boxAs).toBe('text');
    expect((await box({ boxAs: 'image' })).boxAs).toBe('image');
    expect((await box()).boxAs).toBeUndefined();
    expect((await box({ boxAs: 'text' }, 4, 4)).boxAs).toBe('image');
    const plain = await backend.createAnnotation({ bookId, location: parseLocation(TEXT_LOC)!, quote: 'text', color: 'yellow', boxAs: 'text' });
    expect('boxAs' in plain).toBe(false);
  });

  it('the popover’s switch changes it; not on a text highlight, and never to text for a box around no text', async () => {
    const a = await box({ boxAs: 'image' });
    expect((await backend.updateAnnotation(a.id, { boxAs: 'text' })).boxAs).toBe('text');
    expect((await backend.getAnnotation(a.id)).boxAs).toBe('text');
    const blank = await box({}, 4, 4);
    await expect(backend.updateAnnotation(blank.id, { boxAs: 'text' })).rejects.toThrow(/always an image/);
    const plain = await backend.createAnnotation({ bookId, location: parseLocation(TEXT_LOC)!, quote: 'text', color: 'yellow' });
    await expect(backend.updateAnnotation(plain.id, { boxAs: 'image' })).rejects.toThrow(/only a box/);
    // Other changes leave it as it is.
    expect((await backend.updateAnnotation(a.id, { color: 'green' })).boxAs).toBe('text');
  });

  it('Undo of a deleted box brings its choice back', async () => {
    const a = await box({ boxAs: 'text' });
    await backend.deleteAnnotation(a.id);
    expect((await backend.restoreAnnotation(a)).boxAs).toBe('text');
  });
});

describe('box pictures in the book note', () => {
  const images = new Map([['img', { path: 'Marknest/Marknest images/Paper/p2-img.png', width: 417 }]]);

  it('an image box is embedded as its picture; its text is nowhere in the note', () => {
    const note = generateNote({ book: BOOK, annotations: [annotation('img', boxLoc(), { note: 'the key step' })], thoughts: [], outline: [], boxImages: images });
    expect(note).toContain('> ![[Marknest/Marknest images/Paper/p2-img.png|417]]');
    expect(note).toContain('> > [!mn-note] Note\n> > the key step');
    expect(note).not.toContain('garbled');
  });

  it('until its picture exists it says so, still without the text; a text box quotes its text', () => {
    const waiting = generateNote({ book: BOOK, annotations: [annotation('img', boxLoc())], thoughts: [], outline: [] });
    expect(waiting).toContain('> *Box: its picture is not made yet.*');
    expect(waiting).not.toContain('garbled');
    const text = generateNote({ book: BOOK, annotations: [annotation('img', boxLoc(), { boxAs: 'text' })], thoughts: [], outline: [], boxImages: images });
    expect(text).toContain('> ∑ x2 garbled = y');
    expect(text).not.toContain('![[');
  });

  it('a thought on an image box sits in its box as a Thought; the stored label (the box’s text) is not written', () => {
    const t: Thought = {
      id: 't1',
      bookId: 'book-1',
      body: 'a thought',
      anchorId: 'img',
      location: null,
      position: 0,
      createdAt: '2026-12-24T10:00:00.000Z',
      updatedAt: '2026-12-24T10:00:00.000Z',
      labelSection: null,
      labelSnippet: 'p. 2 · “∑ x2 garbled = y”',
      labelCustom: null,
    };
    const note = generateNote({ book: BOOK, annotations: [annotation('img', boxLoc())], thoughts: [t], outline: [], boxImages: images });
    expect(note).toContain('> ![[Marknest/Marknest images/Paper/p2-img.png|417]]\n>\n> > [!mn-thought] Thought\n> > a thought');
    expect(note).not.toContain('garbled');
  });

  it('a path a wikilink can’t hold is a Markdown image; a picture without a width is shown at its own', () => {
    expect(imageEmbed('Notes #1/Marknest images/P/p2-a.png', 300)).toBe('![Box|300](<Notes #1/Marknest images/P/p2-a.png>)');
    expect(imageEmbed('Marknest/Marknest images/P/p2-a.png', 300)).toBe('![[Marknest/Marknest images/P/p2-a.png|300]]');
    expect(imageEmbed('Marknest/Marknest images/P/p2-a.png', null)).toBe('![[Marknest/Marknest images/P/p2-a.png]]');
    expect(imageEmbed('Notes #1/Marknest images/P/p2-a.png', null)).toBe('![Box](<Notes #1/Marknest images/P/p2-a.png>)');
  });
});

describe('a picture’s width in notes, from its pixels (Marknest)', () => {
  it('the PNG drawn at 3× gives the width noteWidth gives the box; anything that is not a PNG gives none', () => {
    // A box 250 pt wide: 750 px at 3×; noteWidth: 250 × 96/72 × 1.25 = 416.7.
    expect(pictureWidth(png(750, 200))).toBe(417);
    expect(pictureWidth(png(4096, 100))).toBe(2276);
    expect(pictureWidth(png(1, 1))).toBe(1);
    expect(pictureWidth(new TextEncoder().encode('png of a box, but not a PNG at all').buffer as ArrayBuffer)).toBeNull();
    expect(pictureWidth(png(0, 10))).toBeNull();
    expect(pictureWidth(new ArrayBuffer(8))).toBeNull();
  });
});

describe('box pictures in the vault', () => {
  let app: App;
  let adapter: MemoryAdapter;
  let clock: number;
  let disk: string | null;
  let diskTime: number | null;
  let render: ReturnType<typeof vi.fn<(pdf: ArrayBuffer, crops: readonly BoxCrop[]) => Promise<Map<string, BoxPicture>>>>;
  const NOTE = 'Marknest/Paper.md';
  const PIC = 'Marknest/Marknest images/Paper/p2-img00000.png';
  const record = () => JSON.parse(app.loadLocalStorage(STORAGE.boxPictures) as string) as { images: Record<string, Record<string, unknown>> };

  function make(extra: Partial<BoxImagesDeps> = {}) {
    return new BoxImages({
      app,
      folder: () => 'Marknest',
      readBookFile: async () => disk,
      bookFileTime: async () => diskTime,
      readPdf: async () => new ArrayBuffer(8),
      render,
      now: () => new Date(clock),
      ...extra,
    });
  }
  /** The book as Marknest holds it, and the same on disk (written after the picture). */
  function both(annotations: Annotation[]): BookFile {
    const f = bookFile(annotations);
    disk = JSON.stringify(f);
    diskTime = clock + 1;
    return f;
  }

  beforeEach(() => {
    app = new App();
    adapter = app.vault.adapter;
    clock = Date.parse('2026-12-24T12:00:00.000Z');
    disk = null;
    diskTime = null;
    render = vi.fn(async (_pdf: ArrayBuffer, crops: readonly BoxCrop[]) => new Map(crops.map((c) => [c.id, { bytes: png(750, 200, c.id), width: 417 }])));
  });

  const box = (extra: Partial<Annotation> = {}) => annotation('img00000-1111', boxLoc(), extra);

  it('makes each image box’s picture once, under Marknest images/<note>/, and records it in this vault’s storage on this device', async () => {
    const images = make();
    const f = bookFile([box(), box({ id: 'txt00000-2222', boxAs: 'text' }), annotation('plain', TEXT_LOC)]);
    const out = await images.ensure(f, 'Paper');
    expect([...out.images.keys()]).toEqual(['img00000-1111']);
    expect(out).toEqual({ images: new Map([['img00000-1111', { path: PIC, width: 417 }]]), missing: 0 });
    expect(render).toHaveBeenCalledTimes(1);
    expect(render.mock.calls[0][1]).toEqual([{ id: 'img00000-1111', page: 2, box: BOX }]);
    expect(app.vault.getFileByPath(PIC)).not.toBeNull();
    expect(record().images['img00000-1111']).toMatchObject({ bookId: 'book-1', path: PIC });
    // Nothing of it in the vault's synced files: only the picture.
    expect([...adapter.files.keys()]).toEqual([PIC]);
    // Again: nothing is drawn, the same picture is used.
    expect(await images.ensure(f, 'Paper')).toEqual(out);
    expect(render).toHaveBeenCalledTimes(1);
    expect(images.image(box())).toEqual({ url: app.vault.getResourcePath(app.vault.getFileByPath(PIC)!), width: 417 });
    expect(images.image(box({ boxAs: 'text' }))).toBeNull();
  });

  it('a picture another device made (a sync brought it) is used as it is: never drawn again, never on this device’s record', async () => {
    app.vault.addBinary(PIC, png(600, 100, 'drawn on the phone'));
    const images = make();
    expect(await images.ensure(bookFile([box()]), 'Paper')).toEqual({ images: new Map([['img00000-1111', { path: PIC, width: 333 }]]), missing: 0 });
    expect(render).not.toHaveBeenCalled();
    expect(app.loadLocalStorage(STORAGE.boxPictures)).toBeNull();
    // Its box gone: this device never removes it.
    await images.sweep('book-1', both([]), NOTE);
    clock += BOX_IMAGE_GRACE_MS * 2;
    await images.sweep('book-1', both([]), NOTE);
    expect(app.vault.getFileByPath(PIC)).not.toBeNull();
    expect(app.vault.trashed).toEqual([]);
  });

  it('found by its name in any note’s folder (a book renamed since); the note’s own folder wins; a file that isn’t a PNG is the picture too', async () => {
    const old = 'Marknest/Marknest images/Old title/p2-img00000.png';
    app.vault.addBinary(old, png(750, 200, 'old'));
    const images = make();
    expect((await images.ensure(bookFile([box()]), 'Paper')).images.get('img00000-1111')).toEqual({ path: old, width: 417 });
    app.vault.addBinary(PIC, new TextEncoder().encode('my own drawing').buffer as ArrayBuffer);
    images.vaultChanged(PIC);
    // Never overwritten, never drawn over: shown at its own width.
    expect((await images.ensure(bookFile([box()]), 'Paper')).images.get('img00000-1111')).toEqual({ path: PIC, width: null });
    expect(new TextDecoder().decode(await adapter.readBinary(PIC))).toBe('my own drawing');
    expect(render).not.toHaveBeenCalled();
  });

  it('a picture that arrives later (a sync, a vault event) is found then, and the reader’s list is told', async () => {
    const images = make();
    const seen = vi.fn();
    images.onChange(seen);
    expect(images.image(box())).toBeNull();
    await app.vault.createBinary(PIC, png(750, 200));
    images.vaultChanged(PIC);
    expect(seen).toHaveBeenCalled();
    // Its width is read first, then the list is told again.
    expect(images.image(box())).toBeNull();
    await vi.waitFor(() => expect(images.image(box())).toEqual({ url: app.vault.getResourcePath(app.vault.getFileByPath(PIC)!), width: 417 }));
    expect(seen).toHaveBeenCalledTimes(2);
    // Something elsewhere in the vault: nothing to look at again.
    images.vaultChanged('Notes/Elsewhere.md');
    expect(seen).toHaveBeenCalledTimes(2);
  });

  it('draw: false (another device’s change) leaves the missing ones undrawn and counts them', async () => {
    const images = make();
    expect(await images.ensure(bookFile([box()]), 'Paper', { draw: false })).toEqual({ images: new Map(), missing: 1 });
    expect(render).not.toHaveBeenCalled();
    expect(app.vault.getFileByPath(PIC)).toBeNull();
  });

  it('a picture that can’t be drawn leaves the box without one, tried again next time; a deleted picture is made again', async () => {
    render.mockRejectedValueOnce(new Error('pdf unreadable'));
    const images = make();
    const f = bookFile([box()]);
    expect(await images.ensure(f, 'Paper')).toEqual({ images: new Map(), missing: 1 });
    expect((await images.ensure(f, 'Paper')).images.size).toBe(1);
    await app.vault.delete(app.vault.getFileByPath(PIC)!);
    images.vaultChanged(PIC);
    expect((await images.ensure(f, 'Paper')).images.get('img00000-1111')!.path).toBe(PIC);
    expect(render).toHaveBeenCalledTimes(3);
  });

  /** A picture made for the box, then the box gone (or `after`), seen once. */
  async function orphan(after: Annotation[] = []) {
    const images = make();
    await images.ensure(both([box()]), 'Paper');
    clock += 1000;
    const f = both(after);
    const next = await images.sweep('book-1', f, NOTE);
    return { images, f, next };
  }

  it('a deleted box’s picture stays through the grace period, then goes to the trash (never deleted outright)', async () => {
    const { images, f, next } = await orphan();
    // When to look again: as the grace period ends.
    expect(next).toBe(clock + BOX_IMAGE_GRACE_MS);
    expect(app.vault.getFileByPath(PIC)).not.toBeNull();
    clock += BOX_IMAGE_GRACE_MS - 1;
    expect(await images.sweep('book-1', f, NOTE)).toBe(clock + 1);
    expect(app.vault.getFileByPath(PIC)).not.toBeNull();
    clock += 1;
    expect(await images.sweep('book-1', f, NOTE)).toBeNull();
    expect(app.vault.getFileByPath(PIC)).toBeNull();
    expect(app.vault.trashed).toEqual([{ path: PIC, system: true }]);
    expect(record().images).toEqual({});
  });

  it('Undo (the box back within the grace period) keeps its picture, the same file', async () => {
    const { images } = await orphan();
    clock += 60_000;
    const back = both([box()]);
    expect((await images.ensure(back, 'Paper')).images.get('img00000-1111')!.path).toBe(PIC);
    expect(await images.sweep('book-1', back, NOTE)).toBeNull();
    clock += BOX_IMAGE_GRACE_MS * 2;
    await images.sweep('book-1', back, NOTE);
    expect(app.vault.getFileByPath(PIC)).not.toBeNull();
    expect(render).toHaveBeenCalledTimes(1);
  });

  it('switched to text, the box’s picture goes the same way', async () => {
    const { images } = await orphan([box({ boxAs: 'text' })]);
    clock += BOX_IMAGE_GRACE_MS;
    await images.sweep('book-1', both([box({ boxAs: 'text' })]), NOTE);
    expect(app.vault.getFileByPath(PIC)).toBeNull();
  });

  it('a picture someone changed (by hand, or another device’s copy over it) is never removed', async () => {
    const { images, f } = await orphan();
    await adapter.writeBinary(PIC, png(750, 200, 'edited by hand'));
    clock += BOX_IMAGE_GRACE_MS;
    await images.sweep('book-1', f, NOTE);
    expect(app.vault.getFileByPath(PIC)).not.toBeNull();
    expect(app.vault.trashed).toEqual([]);
    // Let go of: no longer on the record.
    expect(record().images).toEqual({});
  });

  it('a picture another note or a canvas uses is kept; the book’s own note counts only by what it says now', async () => {
    const { images, f } = await orphan();
    clock += BOX_IMAGE_GRACE_MS;
    await app.vault.create('Ideas.md', 'see ![[p2-img00000.png]]');
    await images.sweep('book-1', f, NOTE);
    expect(app.vault.getFileByPath(PIC)).not.toBeNull();

    await app.vault.delete(app.vault.getFileByPath('Ideas.md')!);
    app.metadataCache.resolvedLinks = { 'Other.md': { [PIC]: 1 } };
    await images.sweep('book-1', f, NOTE);
    expect(app.vault.getFileByPath(PIC)).not.toBeNull();

    app.metadataCache.resolvedLinks = { [NOTE]: { [PIC]: 1 } };
    await app.vault.create('Board.canvas', JSON.stringify({ nodes: [{ type: 'file', file: PIC }] }));
    await images.sweep('book-1', f, NOTE);
    expect(app.vault.getFileByPath(PIC)).not.toBeNull();

    await app.vault.delete(app.vault.getFileByPath('Board.canvas')!);
    // The note still embeds it (not rewritten yet): kept. Rewritten without it: the cache's stale link doesn't count.
    await app.vault.create(NOTE, `> ![[${PIC}|417]]`);
    await images.sweep('book-1', f, NOTE);
    expect(app.vault.getFileByPath(PIC)).not.toBeNull();
    await app.vault.modify(app.vault.getFileByPath(NOTE)!, '# Paper');
    await images.sweep('book-1', f, NOTE);
    expect(app.vault.getFileByPath(PIC)).toBeNull();
  });

  it('book data that can’t be read, still has the box on disk, or is older than the picture: nothing is tidied', async () => {
    const images = make();
    await images.ensure(both([box()]), 'Paper');
    const gone = bookFile([]);
    const sweepTwice = async () => {
      await images.sweep('book-1', gone, NOTE);
      clock += BOX_IMAGE_GRACE_MS * 2;
      await images.sweep('book-1', gone, NOTE);
    };
    // Broken on disk.
    disk = '{"version":1,"book":';
    diskTime = clock + 1;
    await sweepTwice();
    // Marknest's copy lost the box, the file on disk still has it (a write not landed, a sync arriving).
    disk = JSON.stringify(bookFile([box()]));
    await sweepTwice();
    // The file on disk agrees but is older than the picture: it may not know the box yet.
    disk = JSON.stringify(gone);
    diskTime = Date.parse('2026-12-24T11:00:00.000Z');
    await sweepTwice();
    // No book file at all.
    disk = null;
    await sweepTwice();
    expect(app.vault.getFileByPath(PIC)).not.toBeNull();
    expect(record().images['img00000-1111'].orphanedAt).toBeUndefined();
  });

  it('a book the store repaired on load, or a rebuilt index, keeps every picture this session', async () => {
    const events: RecoveryEvent[] = [
      { kind: 'backup-restored', bookId: 'book-1', name: 'Paper', keptAs: 'x', backup: 'y' },
      { kind: 'book-kept-aside', bookId: 'book-1', name: 'Paper', keptAs: 'x' },
      { kind: 'orphans-swept', books: [{ bookId: 'book-1', name: 'Paper' }] },
      { kind: 'index-rebuilt', keptAs: 'x', books: [] },
    ];
    for (const event of events) {
      const images = make();
      images.noteRecovery(event);
      await images.ensure(both([box()]), 'Paper');
      clock += 1000;
      const f = both([]);
      await images.sweep('book-1', f, NOTE);
      clock += BOX_IMAGE_GRACE_MS * 2;
      await images.sweep('book-1', f, NOTE);
      expect(app.vault.getFileByPath(PIC)).not.toBeNull();
    }
  });

  it('a record that can’t be read is left as it is, and nothing is tidied', async () => {
    app.saveLocalStorage(STORAGE.boxPictures, '{"version":1,"images":');
    const images = make();
    await images.ensure(both([box()]), 'Paper');
    clock += 1000;
    await images.sweep('book-1', both([]), NOTE);
    clock += BOX_IMAGE_GRACE_MS * 2;
    await images.sweep('book-1', both([]), NOTE);
    expect(app.vault.getFileByPath(PIC)).not.toBeNull();
    expect(app.loadLocalStorage(STORAGE.boxPictures)).toBe('{"version":1,"images":');
  });

  it('after a restart, a box gone in an earlier session goes only once seen gone again, past the grace period', async () => {
    const first = make();
    await first.ensure(both([box()]), 'Paper');
    // Restart without having seen it gone: the first look only marks it.
    clock += BOX_IMAGE_GRACE_MS * 3;
    const second = make();
    await second.sweep('book-1', both([]), NOTE);
    expect(app.vault.getFileByPath(PIC)).not.toBeNull();
    // Another restart, past the grace period: now it goes.
    clock += BOX_IMAGE_GRACE_MS;
    const third = make();
    await third.sweep('book-1', both([]), NOTE);
    expect(app.vault.getFileByPath(PIC)).toBeNull();
  });

  it('the notes folder moved: this device’s record follows its pictures, which it can still tidy', async () => {
    const images = make();
    await images.ensure(both([box()]), 'Paper');
    const moved = 'Reading/Marknest images/Paper/p2-img00000.png';
    await app.fileManager.renameFile(app.vault.getFolderByPath('Marknest/Marknest images')!, 'Reading/Marknest images');
    const there = make({ folder: () => 'Reading' });
    there.moved('Marknest/Marknest images', 'Reading/Marknest images');
    expect(record().images['img00000-1111'].path).toBe(moved);
    expect((await there.ensure(both([box()]), 'Paper')).images.get('img00000-1111')!.path).toBe(moved);
    clock += 1000;
    await there.sweep('book-1', both([]), 'Reading/Paper.md');
    clock += BOX_IMAGE_GRACE_MS;
    await there.sweep('book-1', both([]), 'Reading/Paper.md');
    expect(app.vault.trashed).toEqual([{ path: moved, system: true }]);
  });
});
