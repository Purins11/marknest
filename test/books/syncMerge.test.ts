// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: obsidian/test/syncMerge.test.ts.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: import paths; a colour that is one (the fork doesn't type-check its tests); the reader's
// backend (not here yet) is stood in for by the same store calls; onChange says the change came from the file on disk.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MemoryAdapter } from './memoryAdapter';
import { pdfLocation, serializeLocation } from '../../src/books/model/location';
import type { Annotation, Color, Location, Thought } from '../../src/books/model/types';
import { BookStore, contentId } from '../../src/books/store/bookStore';
import { BookFileMissing } from '../../src/books/store/errors';
import { mergeBooks, sameContent, tombstone, untombstone } from '../../src/books/store/mergeBook';
import type { BookFile, Tombstone } from '../../src/books/store/types';
import { pluginAdapter, ROOT } from './helpers';

// Fork: one book changed on two devices, its file carried between them the way Obsidian Sync does it
// (the copy that arrives last replaces the file).

const LOC = pdfLocation({ page: 3, start: 5, end: 9 });
const FP = `100:${'0123456789abcdef'.repeat(4)}`;
const BOOKS = 'Data/books';
let clock: number;
let ids: number;
const now = () => new Date(Date.UTC(2026, 11, 26, 12, 0, 0, clock++));
const uuid = () => `id-${String(++ids).padStart(3, '0')}`;

beforeEach(() => {
  clock = 0;
  ids = 0;
});

// ---- plain book files ----

const at = (n: number) => new Date(Date.UTC(2026, 11, 26, 12, 0, n)).toISOString();
const hl = (id: string, n: number, extra: Partial<Annotation> = {}): Annotation => ({
  id, bookId: 'b', location: serializeLocation(LOC), quote: id, color: 'yellow', note: null, unanchored: false,
  createdAt: at(0), updatedAt: at(n), ...extra,
});
const th = (id: string, n: number, extra: Partial<Thought> = {}): Thought => ({
  id, bookId: 'b', body: id, anchorId: null, location: null, position: 1, createdAt: at(0), updatedAt: at(n),
  labelSection: null, labelSnippet: null, labelCustom: null, ...extra,
});
const file = (annotations: Annotation[], thoughts: Thought[] = [], deleted?: Tombstone[], progress = 0.1): BookFile => ({
  version: 1,
  book: {
    id: 'b', contentHash: FP, path: 'Books/a.pdf', format: 'pdf', title: 'a', author: null, lastLocation: null,
    addedAt: at(0), openedAt: null, zoom: null, progress,
  },
  annotations,
  thoughts,
  ...(deleted ? { deleted } : {}),
});
const idsOf = (xs: readonly { id: string }[]) => xs.map((x) => x.id).sort();

describe('mergeBooks (fork)', () => {
  it('keeps what each device added; for an item changed on both, the newer change wins', () => {
    const mine = file([hl('h1', 1), hl('both', 5, { color: 'blue' })], [th('t1', 1)]);
    const theirs = file([hl('h2', 1), hl('both', 3, { color: 'green' })], [th('t2', 1)]);
    const m = mergeBooks(mine, theirs);
    expect(idsOf(m.annotations)).toEqual(['both', 'h1', 'h2']);
    expect(m.annotations.find((a) => a.id === 'both')?.color).toBe('blue');
    expect(idsOf(m.thoughts)).toEqual(['t1', 't2']);
    expect(mergeBooks(theirs, mine).annotations.find((a) => a.id === 'both')?.color).toBe('blue');
  });

  it('an item deleted on one device stays deleted, even when the other changed it afterwards', () => {
    const mine = file([], [], [{ id: 'h1', at: at(2) }, { id: 't1', at: at(2) }]);
    const theirs = file([hl('h1', 9, { color: 'green' })], [th('t1', 9, { body: 'edited later' })]);
    for (const m of [mergeBooks(mine, theirs), mergeBooks(theirs, mine)]) {
      expect(m.annotations).toEqual([]);
      expect(m.thoughts).toEqual([]);
      expect(idsOf(m.deleted ?? [])).toEqual(['h1', 't1']);
    }
  });

  it('Undo: a highlight restored after its delete beats the older tombstone; deleted again, it goes', () => {
    const restored = file([hl('h1', 4)], [], [{ id: 'h1', at: at(2), restoredAt: at(4) }]);
    const stale = file([], [], [{ id: 'h1', at: at(2) }]);
    expect(idsOf(mergeBooks(stale, restored).annotations)).toEqual(['h1']);
    expect(idsOf(mergeBooks(restored, stale).annotations)).toEqual(['h1']);
    const again = file([], [], [{ id: 'h1', at: at(6) }]);
    expect(mergeBooks(restored, again).annotations).toEqual([]);
  });

  it('a thought whose highlight was deleted on the other device keeps the highlight’s place, as a delete does', () => {
    const place = serializeLocation(pdfLocation({ page: 7, start: 1, end: 2 }));
    const mine = file([hl('h1', 1, { location: place })], [th('t1', 1, { anchorId: 'h1' }), th('t2', 1, { anchorId: 'other' })]);
    const theirs = file([], [th('t1', 1, { anchorId: 'h1' })], [{ id: 'h1', at: at(2) }]);
    const m = mergeBooks(mine, theirs);
    expect(m.thoughts.find((t) => t.id === 't1')).toMatchObject({ anchorId: null, location: place });
    // An anchor that was never deleted is left as it is.
    expect(m.thoughts.find((t) => t.id === 't2')?.anchorId).toBe('other');
  });

  it('gives the same content whichever device merges, and merging again changes nothing', () => {
    const a = file([hl('h1', 1), hl('x', 3, { note: 'a' })], [th('t1', 2)], [{ id: 'gone', at: at(1) }]);
    const b = file([hl('h2', 1), hl('x', 3, { note: 'bb' }), hl('gone', 5)], [th('t1', 2, { labelSnippet: 'p. 3' })]);
    const ab = mergeBooks(a, b);
    const ba = mergeBooks(b, a);
    expect(sameContent(ab, ba)).toBe(true);
    expect(sameContent(mergeBooks(ab, b), ab)).toBe(true);
    expect(sameContent(mergeBooks(ab, a), ab)).toBe(true);
    // On a tie the version with more in it is kept: the automatic label isn't lost.
    expect(ab.thoughts[0].labelSnippet).toBe('p. 3');
  });

  it('the book record (reading position) is this device’s; malformed tombstones are ignored', () => {
    const mine = file([], [], undefined, 0.8);
    const theirs = { ...file([hl('h1', 1)], [], undefined, 0.2), deleted: [{ id: 3 }, 'x', { id: 'h9', at: at(1) }] } as unknown as BookFile;
    const m = mergeBooks(mine, theirs);
    expect(m.book.progress).toBe(0.8);
    expect(m.deleted).toEqual([{ id: 'h9', at: at(1) }]);
    expect(mergeBooks(mine, file([])).deleted).toBeUndefined();
  });
});

// ---- two devices ----

/**
 * Marknest: stands in for the reader's backend (the fork's VaultBackend, which comes with the reader). Each
 * edit is the store call VaultBackend makes for it, deletes and Undo with their tombstones.
 */
class Edits {
  constructor(private readonly store: BookStore) {}
  private stamp = () => this.store.now().toISOString();
  private owner(id: string): string {
    const bookId = this.store.ownerOf(id);
    if (!bookId) throw new Error(`not found: ${id}`);
    return bookId;
  }
  createAnnotation(input: { bookId: string; location: Location; quote: string; color: Color }): Promise<Annotation> {
    const now = this.stamp();
    const id = this.store.uuid();
    return this.store.mutate(input.bookId, (f) => {
      const a: Annotation = {
        id, bookId: input.bookId, location: serializeLocation(input.location), quote: input.quote, color: input.color,
        note: null, unanchored: false, createdAt: now, updatedAt: now,
      };
      f.annotations.push(a);
      return { ...a };
    });
  }
  updateAnnotation(id: string, patch: { color: Color }): Promise<void> {
    const now = this.stamp();
    return this.store.mutate(this.owner(id), (f) => {
      const a = f.annotations.find((x) => x.id === id)!;
      a.color = patch.color;
      a.updatedAt = now;
    });
  }
  deleteAnnotation(id: string): Promise<void> {
    const now = this.stamp();
    return this.store.mutate(this.owner(id), (f) => {
      const i = f.annotations.findIndex((x) => x.id === id);
      const [a] = f.annotations.splice(i, 1);
      tombstone(f, id, now);
      for (const t of f.thoughts) {
        if (t.anchorId === id) {
          t.location = a.location;
          t.anchorId = null;
        }
      }
    });
  }
  restoreAnnotation(a: Annotation): Promise<void> {
    const now = this.stamp();
    return this.store.mutate(a.bookId, (f) => {
      f.annotations.push({ ...a, updatedAt: now });
      untombstone(f, a.id, now);
    });
  }
  createThought(input: { bookId: string; body: string }): Promise<Thought> {
    const now = this.stamp();
    const id = this.store.uuid();
    return this.store.mutate(input.bookId, (f) => {
      const position = f.thoughts.length ? Math.max(...f.thoughts.map((t) => t.position)) + 1 : 1;
      const t: Thought = {
        id, bookId: input.bookId, body: input.body, anchorId: null, location: null, position, createdAt: now, updatedAt: now,
        labelSection: null, labelSnippet: null, labelCustom: null,
      };
      f.thoughts.push(t);
      return { ...t };
    });
  }
  updateThought(id: string, patch: { body: string }): Promise<void> {
    const now = this.stamp();
    return this.store.mutate(this.owner(id), (f) => {
      const t = f.thoughts.find((x) => x.id === id)!;
      t.body = patch.body;
      t.updatedAt = now;
    });
  }
  deleteThought(id: string): Promise<void> {
    const now = this.stamp();
    return this.store.mutate(this.owner(id), (f) => {
      f.thoughts.splice(f.thoughts.findIndex((x) => x.id === id), 1);
      tombstone(f, id, now);
    });
  }
}

interface Device {
  adapter: MemoryAdapter;
  store: BookStore;
  backend: Edits;
}

async function device(contentIds = true): Promise<Device> {
  const adapter = pluginAdapter();
  const store = new BookStore(adapter, ROOT, { now, uuid, coalesceMs: 0, summaryDelayMs: 0, booksDir: BOOKS, contentIds });
  await store.load();
  return { adapter, store, backend: new Edits(store) };
}

const bookFile = (id: string) => `${BOOKS}/${id}.json`;
/** Obsidian Sync carries the book file from one device to the other, replacing what was there. */
const send = (from: Device, to: Device, id: string) => to.adapter.files.set(bookFile(id), from.adapter.files.get(bookFile(id)) as string);
const add = (d: Device, bookId: string, quote: string) => d.backend.createAnnotation({ bookId, location: LOC, quote, color: 'yellow' });
const quotes = (d: Device, id: string) => (d.store.peek(id)?.annotations ?? []).map((a) => a.quote).sort();
const onDisk = (d: Device, id: string) => JSON.parse(d.adapter.files.get(bookFile(id)) as string) as BookFile;
const writes = (d: Device, id: string) => d.adapter.calls.filter((c) => c === `write ${bookFile(id)}.tmp`).length;

/** One book on both devices: made on A, carried to B, opened there. */
async function shared(): Promise<{ a: Device; b: Device; id: string }> {
  const a = await device();
  const b = await device();
  const id = (await a.store.openPath('Books/a.pdf', FP, 'a')).book.id;
  send(a, b, id);
  expect((await b.store.openPath('Books/a.pdf', FP, 'a')).book.id).toBe(id);
  return { a, b, id };
}

describe('BookStore: another device’s copy of a book (fork)', () => {
  it('syncFromDisk merges it into the loaded book and tells the reader; nothing is written when the file has it all', async () => {
    const { a, b, id } = await shared();
    await add(a, id, 'from A');
    send(a, b, id);
    const told = vi.fn();
    b.store.onExternalChange(told);
    const before = writes(b, id);
    await b.store.syncFromDisk(id);
    expect(quotes(b, id)).toEqual(['from A']);
    expect(told).toHaveBeenCalledWith(id);
    await b.store.flush();
    expect(writes(b, id)).toBe(before);
  });

  it('what this device has and the arriving copy lacks is kept and written back; the other device then takes it in without writing', async () => {
    const { a, b, id } = await shared();
    await add(b, id, 'from B');
    await add(a, id, 'from A');
    send(a, b, id); // A's copy, from before it saw B's highlight, replaces B's file
    await b.store.syncFromDisk(id);
    await b.store.flush();
    expect(quotes(b, id)).toEqual(['from A', 'from B']);
    expect(onDisk(b, id).annotations.map((x) => x.quote).sort()).toEqual(['from A', 'from B']);
    send(b, a, id);
    const before = writes(a, id);
    await a.store.syncFromDisk(id);
    await a.store.flush();
    expect(quotes(a, id)).toEqual(['from A', 'from B']);
    expect(writes(a, id)).toBe(before); // nothing goes back and forth
  });

  it('a write merges the file first, so a change that arrived without an event is kept', async () => {
    const { a, b, id } = await shared();
    await add(a, id, 'from A');
    send(a, b, id);
    await add(b, id, 'from B');
    expect(quotes(b, id)).toEqual(['from A', 'from B']);
    expect(onDisk(b, id).annotations.map((x) => x.quote).sort()).toEqual(['from A', 'from B']);
  });

  it('a highlight deleted on one device doesn’t come back from the other’s older copy, even edited there later', async () => {
    const { a, b, id } = await shared();
    const h = await add(a, id, 'shared');
    send(a, b, id);
    await b.store.syncFromDisk(id);
    await b.backend.deleteAnnotation(h.id);
    await a.backend.updateAnnotation(h.id, { color: 'green' }); // later than the delete
    send(a, b, id);
    await b.store.syncFromDisk(id);
    await b.store.flush();
    expect(quotes(b, id)).toEqual([]);
    expect(onDisk(b, id).annotations).toEqual([]);
    expect(onDisk(b, id).deleted?.map((t) => t.id)).toEqual([h.id]);
    send(b, a, id);
    await a.store.syncFromDisk(id);
    expect(quotes(a, id)).toEqual([]);
  });

  it('a thought deleted on one device stays deleted', async () => {
    const { a, b, id } = await shared();
    const t = await a.backend.createThought({ bookId: id, body: 'note' });
    send(a, b, id);
    await b.store.syncFromDisk(id);
    await a.backend.deleteThought(t.id);
    await b.backend.updateThought(t.id, { body: 'edited on B' });
    send(b, a, id);
    await a.store.syncFromDisk(id);
    await a.store.flush();
    expect(a.store.peek(id)?.thoughts).toEqual([]);
    send(a, b, id);
    await b.store.syncFromDisk(id);
    expect(b.store.peek(id)?.thoughts).toEqual([]);
  });

  it('Undo after a delete keeps the highlight when a copy from before the Undo arrives', async () => {
    const { a, b, id } = await shared();
    const h = await add(a, id, 'kept');
    await a.backend.deleteAnnotation(h.id);
    send(a, b, id);
    await b.store.syncFromDisk(id);
    await a.backend.restoreAnnotation(h);
    await add(b, id, 'from B');
    send(b, a, id);
    await a.store.syncFromDisk(id);
    expect(quotes(a, id)).toEqual(['from B', 'kept']);
  });

  it('this store’s own write is not taken for another device’s', async () => {
    const { a, id } = await shared();
    await add(a, id, 'mine');
    const told = vi.fn();
    a.store.onExternalChange(told);
    const before = a.adapter.calls.length;
    await a.store.syncFromDisk(id);
    expect(told).not.toHaveBeenCalled();
    expect(a.adapter.calls.slice(before).filter((c) => c.startsWith('write'))).toEqual([]);
  });

  it('a book not loaded gets its shelf counts from the arriving copy', async () => {
    const { a, b, id } = await shared();
    await b.store.flush();
    const fresh = new BookStore(b.adapter, ROOT, { now, uuid, coalesceMs: 0, summaryDelayMs: 0, booksDir: BOOKS, contentIds: true });
    await fresh.load();
    await add(a, id, 'one');
    await add(a, id, 'two');
    send(a, b, id);
    const changed = vi.fn();
    fresh.onChange(changed);
    await fresh.syncFromDisk(id);
    await fresh.flush();
    expect(fresh.peek(id)).toBeNull();
    expect(fresh.shelfEntries()[0].summary?.annotationCount).toBe(2);
    expect(changed).toHaveBeenCalledWith(id, true);
  });
});

describe('BookStore: one book, not two, across devices (fork)', () => {
  it('a new book’s id comes from the file’s content, so two devices opening it before a sync make the same book', async () => {
    const a = await device();
    const b = await device();
    const ia = (await a.store.openPath('Books/a.pdf', FP, 'a')).book.id;
    const ib = (await b.store.openPath('Books/a.pdf', FP, 'a')).book.id;
    expect(ia).toBe(contentId(FP));
    expect(ib).toBe(ia);
    expect(ia).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    await add(a, ia, 'from A');
    await add(b, ib, 'from B');
    send(a, b, ia);
    await b.store.syncFromDisk(ib);
    expect(quotes(b, ib)).toEqual(['from A', 'from B']);
  });

  it('a copy of the file at another path still gets a book of its own', async () => {
    const a = await device();
    const first = (await a.store.openPath('Books/a.pdf', FP, 'a')).book.id;
    const copy = (await a.store.openPath('Books/copy.pdf', FP, 'copy')).book.id;
    expect(first).toBe(contentId(FP));
    expect(copy).toBe('id-001');
  });

  it('a book file that arrived after load is found when its file is opened: no second book', async () => {
    const a = await device(false); // a book from before content ids: a random id
    const b = await device();
    const id = (await a.store.openPath('Books/a.pdf', FP, 'a')).book.id;
    await add(a, id, 'from A');
    send(a, b, id);
    const f = await b.store.openPath('Books/a.pdf', FP, 'a');
    expect(f.book.id).toBe(id);
    expect(f.annotations.map((x) => x.quote)).toEqual(['from A']);
    expect(b.store.bookIds()).toEqual(new Set([id]));
  });

  it('of two arrived books with the same content, the one whose file names this path', async () => {
    const a = await device(false);
    const b = await device();
    const first = (await a.store.openPath('Books/a.pdf', FP, 'a')).book.id;
    const copy = (await a.store.openPath('Books/copy.pdf', FP, 'copy')).book.id;
    send(a, b, first);
    send(a, b, copy);
    expect((await b.store.openPath('Books/copy.pdf', FP, 'copy')).book.id).toBe(copy);
    expect((await b.store.openPath('Books/a.pdf', FP, 'a')).book.id).toBe(first);
  });

  it('the index has the book but its file isn’t there: openPath says so and keeps the entry; startOver begins it again', async () => {
    const a = await device(false);
    const id = (await a.store.openPath('Books/a.pdf', FP, 'a')).book.id;
    await a.store.flush();
    a.adapter.files.delete(bookFile(id));
    const fresh = new BookStore(a.adapter, ROOT, { now, uuid, coalesceMs: 0, booksDir: BOOKS, contentIds: true });
    await fresh.load();
    const err = await fresh.openPath('Books/a.pdf', FP, 'a').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BookFileMissing);
    expect(String(err)).toBe(
      `The highlights of Books/a.pdf are kept in ${bookFile(id)}, and that file isn’t there. If Obsidian Sync is still bringing it, wait and open the book again.`,
    );
    expect(fresh.bookIdForPath('Books/a.pdf')).toBe(id);
    const again = await fresh.openPath('Books/a.pdf', FP, 'a', undefined, { startOver: true });
    expect(again.book.id).not.toBe(id);
    expect(again.annotations).toEqual([]);
    expect(fresh.bookIdForPath('Books/a.pdf')).toBe(again.book.id);
  });
});
