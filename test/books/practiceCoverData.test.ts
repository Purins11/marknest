// Marknest: covers in the book file (masks): saved, merged across devices, and kept by the version before them.
import { beforeEach, describe, expect, it } from 'vitest';
import { VaultBackend } from '../../src/books/backend/vaultBackend';
import { masksOf } from '../../src/books/lib/covers';
import { pdfLocation } from '../../src/books/model/location';
import type { Mask } from '../../src/books/model/types';
import { BookStore } from '../../src/books/store/bookStore';
import { mergeBooks, sameContent } from '../../src/books/store/mergeBook';
import type { BookFile } from '../../src/books/store/types';
import type { MemoryAdapter } from './memoryAdapter';
import { pluginAdapter, ROOT } from './helpers';

const FP = `100:${'0123456789abcdef'.repeat(4)}`;
const BOOKS = 'Data/books';
let clock: number;
let ids: number;
const now = () => new Date(Date.UTC(2027, 0, 2, 12, 0, 0, clock++));
const uuid = () => `id-${String(++ids).padStart(3, '0')}`;
beforeEach(() => {
  clock = 0;
  ids = 0;
});

interface Device {
  adapter: MemoryAdapter;
  store: BookStore;
  backend: VaultBackend;
}

async function device(): Promise<Device> {
  const adapter = pluginAdapter();
  const store = new BookStore(adapter, ROOT, { now, uuid, coalesceMs: 0, summaryDelayMs: 0, booksDir: BOOKS, contentIds: true });
  await store.load();
  const backend = new VaultBackend(store, { readBytes: async () => new ArrayBuffer(0), confirm: async () => true });
  return { adapter, store, backend };
}

const bookFile = (id: string) => `${BOOKS}/${id}.json`;
/** Obsidian Sync carries the book file from one device to the other, replacing what was there. */
const send = (from: Device, to: Device, id: string) => to.adapter.files.set(bookFile(id), from.adapter.files.get(bookFile(id)) as string);
const onDisk = (d: Device, id: string) => JSON.parse(d.adapter.files.get(bookFile(id)) as string) as BookFile;
const coverIds = (d: Device, id: string) => masksOf(d.store.peek(id) ?? {}).map((m) => m.id).sort();
const BOX = { x: 0.1, y: 0.2, w: 0.3, h: 0.04 };
const BOX2 = { x: 0.5, y: 0.6, w: 0.2, h: 0.05 };

async function shared(path = 'Books/a.pdf'): Promise<{ a: Device; b: Device; id: string }> {
  const a = await device();
  const b = await device();
  const id = (await a.store.openPath(path, FP, 'a')).book.id;
  send(a, b, id);
  expect((await b.store.openPath(path, FP, 'a')).book.id).toBe(id);
  return { a, b, id };
}

/**
 * What 1.5.0 (the version before covers) does with a book file: its mergeBooks is this one's without covers, and
 * the rest of the file is `{ ...theirs, ...mine }`, so its own copy's `masks` win as they are.
 */
function mergeIn150(mine: BookFile, theirs: BookFile): BookFile {
  const strip = (f: BookFile) => {
    const { masks: _masks, ...rest } = f;
    return rest as BookFile;
  };
  const merged = mergeBooks(strip(mine), strip(theirs));
  const masks = (mine as { masks?: unknown }).masks ?? (theirs as { masks?: unknown }).masks;
  return JSON.parse(JSON.stringify({ ...merged, ...(masks !== undefined ? { masks } : {}) })) as BookFile;
}

describe('covers in the book file (Marknest)', () => {
  it('a cover is saved with its id, page, box and dates, and nothing else; a book without covers has no masks field', async () => {
    const { a, id } = await shared();
    await a.backend.createAnnotation({ bookId: id, location: pdfLocation({ page: 1, start: 0, end: 4 }), quote: 'word', color: 'yellow' });
    await a.store.flush();
    expect('masks' in onDisk(a, id)).toBe(false);
    const m = await a.backend.createMask({ bookId: id, page: 3, box: BOX });
    await a.store.flush();
    const stored = onDisk(a, id).masks!;
    expect(stored).toEqual([{ id: m.id, page: 3, box: BOX, createdAt: m.createdAt, updatedAt: m.createdAt }]);
    expect(Object.keys(stored[0]).sort()).toEqual(['box', 'createdAt', 'id', 'page', 'updatedAt']);
    // Highlights and thoughts keep their shape.
    expect(onDisk(a, id).annotations[0].quote).toBe('word');
    expect(onDisk(a, id).version).toBe(1);
  });

  it('moving a cover keeps its creation date and sets its change date; deleting the last one removes the field and leaves a tombstone', async () => {
    const { a, id } = await shared();
    const m = await a.backend.createMask({ bookId: id, page: 1, box: BOX });
    const moved = await a.backend.updateMask(m.id, BOX2);
    expect(moved.createdAt).toBe(m.createdAt);
    expect(moved.updatedAt > m.updatedAt).toBe(true);
    expect(moved.box).toEqual(BOX2);
    await a.backend.deleteMask(m.id);
    await a.store.flush();
    expect('masks' in onDisk(a, id)).toBe(false);
    expect(onDisk(a, id).deleted?.map((t) => t.id)).toEqual([m.id]);
    // Undo: the same id and creation date, and the tombstone marked restored.
    const back = await a.backend.restoreMask({ ...moved, bookId: id });
    expect([back.id, back.createdAt, back.box]).toEqual([m.id, m.createdAt, BOX2]);
    await a.store.flush();
    expect(onDisk(a, id).deleted?.[0].restoredAt).toBeDefined();
    expect(masksOf(onDisk(a, id)).map((x) => x.id)).toEqual([m.id]);
  });

  it('only a box on the page is taken, and only for a PDF', async () => {
    const { a, id } = await shared();
    await expect(a.backend.createMask({ bookId: id, page: 1, box: { x: 0.9, y: 0.1, w: 0.3, h: 0.1 } })).rejects.toThrow('invalid box');
    await expect(a.backend.createMask({ bookId: id, page: 0, box: BOX })).rejects.toThrow('invalid page');
    await expect(a.backend.createMask({ bookId: id, page: 1, box: { x: 0.1, y: 0.1, w: 0, h: 0.1 } })).rejects.toThrow('invalid box');
    const e = await device();
    const epub = (await e.store.openPath('Books/b.epub', FP.replace('100', '200'), 'b')).book.id;
    await expect(e.backend.createMask({ bookId: epub, page: 1, box: BOX })).rejects.toThrow('PDF');
  });

  it('lists them in reading order: page, then top to bottom, then left to right', async () => {
    const { a, id } = await shared();
    const late = await a.backend.createMask({ bookId: id, page: 2, box: BOX });
    const low = await a.backend.createMask({ bookId: id, page: 1, box: BOX2 });
    const high = await a.backend.createMask({ bookId: id, page: 1, box: BOX });
    expect((await a.backend.listMasks(id)).map((m) => m.id)).toEqual([high.id, low.id, late.id]);
  });
});

describe('covers across two devices (Marknest)', () => {
  it('covers drawn on each device are both there after the sync, on both devices', async () => {
    const { a, b, id } = await shared();
    const fromA = await a.backend.createMask({ bookId: id, page: 1, box: BOX });
    const fromB = await b.backend.createMask({ bookId: id, page: 2, box: BOX2 });
    await a.store.flush();
    await b.store.flush();
    send(a, b, id); // A's copy, without B's cover, replaces B's file
    await b.store.syncFromDisk(id);
    await b.store.flush();
    expect(coverIds(b, id)).toEqual([fromA.id, fromB.id].sort());
    expect(masksOf(onDisk(b, id)).map((m) => m.id).sort()).toEqual([fromA.id, fromB.id].sort());
    send(b, a, id);
    await a.store.syncFromDisk(id);
    expect(coverIds(a, id)).toEqual([fromA.id, fromB.id].sort());
  });

  it('a cover deleted on one device doesn’t come back from the other’s older copy, even moved there later', async () => {
    const { a, b, id } = await shared();
    const m = await a.backend.createMask({ bookId: id, page: 1, box: BOX });
    await a.store.flush();
    send(a, b, id);
    await b.store.syncFromDisk(id);
    await b.backend.deleteMask(m.id);
    await a.backend.updateMask(m.id, BOX2); // later than the delete
    await a.store.flush();
    send(a, b, id);
    await b.store.syncFromDisk(id);
    await b.store.flush();
    expect(coverIds(b, id)).toEqual([]);
    expect('masks' in onDisk(b, id)).toBe(false);
    send(b, a, id);
    await a.store.syncFromDisk(id);
    expect(coverIds(a, id)).toEqual([]);
  });

  it('a cover moved on both devices keeps the later move', () => {
    const base = { version: 1 as const, book: { id: 'b' } as BookFile['book'], annotations: [], thoughts: [] };
    const m = (box: typeof BOX, at: string): Mask => ({ id: 'c1', page: 1, box, createdAt: 't0', updatedAt: at });
    const mine = { ...base, masks: [m(BOX, '2027-01-02T10:00:00.000Z')] };
    const theirs = { ...base, masks: [m(BOX2, '2027-01-02T11:00:00.000Z')] };
    expect(mergeBooks(mine, theirs).masks?.[0].box).toEqual(BOX2);
    expect(mergeBooks(theirs, mine).masks?.[0].box).toEqual(BOX2);
    expect(sameContent(mergeBooks(mine, theirs), mergeBooks(theirs, mine))).toBe(true);
  });

  it('malformed covers in a copy are left out, the good ones kept', () => {
    const base = { version: 1 as const, book: { id: 'b' } as BookFile['book'], annotations: [], thoughts: [] };
    const good: Mask = { id: 'ok', page: 1, box: BOX, createdAt: 't', updatedAt: 't' };
    const theirs = { ...base, masks: [good, { id: 'bad', page: 1, box: { x: 2, y: 0, w: 1, h: 1 } }, 'x'] } as unknown as BookFile;
    expect(mergeBooks(base, theirs).masks).toEqual([good]);
  });
});

describe('covers and the version before them (1.5.0)', () => {
  it('1.5.0 opening the book and saving a change keeps the covers', async () => {
    const { a, b, id } = await shared();
    const m = await a.backend.createMask({ bookId: id, page: 1, box: BOX });
    await a.store.flush();
    send(a, b, id);
    // Device B stands for 1.5.0: it reads the file, changes a highlight and writes the whole file back.
    await b.store.syncFromDisk(id);
    await b.store.mutate(id, (f) => {
      f.annotations.push({
        id: 'h1', bookId: id, location: JSON.stringify(pdfLocation({ page: 1, start: 0, end: 3 })), quote: 'the', color: 'yellow',
        note: null, unanchored: false, createdAt: 't', updatedAt: 't',
      });
    });
    await b.store.flush();
    expect(masksOf(onDisk(b, id)).map((x) => x.id)).toEqual([m.id]);
  });

  it('a cover 1.5.0’s older copy lacks comes back when the newer version merges; one deleted stays deleted', async () => {
    const base = { version: 1 as const, book: { id: 'b' } as BookFile['book'], annotations: [], thoughts: [] };
    const c = (id: string): Mask => ({ id, page: 1, box: BOX, createdAt: 't', updatedAt: 't' });
    const newer = { ...base, masks: [c('m0'), c('m1')] };
    const olderOn150 = { ...base, masks: [c('m0')] };
    // 1.5.0 merges the newer copy into its own: its own covers win, so m1 is missing from what it writes.
    const written150 = mergeIn150(olderOn150, newer);
    expect(masksOf(written150).map((m) => m.id)).toEqual(['m0']);
    // The newer version takes that copy in: m1 is kept (nothing deleted it).
    expect(masksOf(mergeBooks(newer, written150)).map((m) => m.id)).toEqual(['m0', 'm1']);
    // A cover deleted by the newer version: 1.5.0 keeps the tombstone (it merges tombstones), so it stays deleted.
    const deletedNew = { ...base, masks: [c('m0')], deleted: [{ id: 'm1', at: 't2' }] };
    const through150 = mergeIn150(newer, deletedNew);
    expect(through150.deleted?.map((t) => t.id)).toEqual(['m1']);
    expect(masksOf(mergeBooks(through150, newer)).map((m) => m.id)).toEqual(['m0']);
  });
});
