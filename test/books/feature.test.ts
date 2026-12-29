// The books on and off (books/feature.ts): Marknest's own wiring of Readside's book store.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BookFeature, type BookHost } from '../../src/books/feature';
import { pdfLocation, serializeLocation } from '../../src/books/model/location';
import type { Annotation } from '../../src/books/model/types';
import { contentId } from '../../src/books/store/bookStore';
import type { BookFile } from '../../src/books/store/types';
import { pluginAdapter, ROOT } from './helpers';
import type { MemoryAdapter } from './memoryAdapter';

const FP = `100:${'0123456789abcdef'.repeat(4)}`;
const DATA = 'Marknest data';
const DIR = `${DATA}/books`;
let adapter: MemoryAdapter;
let notices: string[];
let saved: string[];
let clock: number;
let ids: number;
const now = () => new Date(Date.UTC(2026, 11, 28, 9, 0, 0, clock++));
const uuid = () => `id-${String(++ids).padStart(3, '0')}`;
const wait = (ms = 5) => new Promise<void>((r) => setTimeout(r, ms));

function host(over: Partial<BookHost> = {}): BookHost {
  return {
    adapter,
    root: ROOT,
    configDir: '.obsidian',
    pathExists: (p) => adapter.files.has(p) || adapter.folders.has(p),
    notice: (m) => void notices.push(m),
    saveFolder: async (f) => void saved.push(f),
    confirm: async () => true,
    ...over,
  };
}
function feature(h = host(), coalesceMs = 0): BookFeature {
  const f = new BookFeature(h, { now, uuid, coalesceMs, summaryDelayMs: 0 });
  f.delayMs = 0;
  return f;
}
const annotation = (id: string, bookId: string): Annotation => ({
  id, bookId, location: serializeLocation(pdfLocation({ page: 1, start: 0, end: 4 })), quote: id, color: 'yellow', note: null,
  unanchored: false, createdAt: now().toISOString(), updatedAt: now().toISOString(),
});
const onDisk = (path: string) => JSON.parse(adapter.files.get(path) as string) as BookFile;
const changes = () => adapter.calls.filter((c) => /^(write|writeBinary|mkdir|rename|remove|rmdir|copy) /.test(c));

/** The books on, with one book (Books/a.pdf) holding one highlight, written. */
async function oneBook(f = feature()) {
  expect(f.start(DATA)).toBeNull();
  const store = (await f.loaded())!;
  const id = (await store.openPath('Books/a.pdf', FP, 'A')).book.id;
  await store.mutate(id, (b) => void b.annotations.push(annotation('h1', id)));
  await store.flush();
  return { f, store, id };
}

beforeEach(() => {
  adapter = pluginAdapter();
  notices = [];
  saved = [];
  clock = 0;
  ids = 0;
});

describe('the books off', () => {
  it('nothing of them runs: no file read or written, no vault event looked at', async () => {
    const f = feature();
    f.fileChanged(`${DIR}/x.json`);
    await f.renamed('Books/b.pdf', 'Books/a.pdf');
    await f.deleted('Books/a.pdf');
    await f.stop();
    await wait();
    expect(adapter.calls).toEqual([]);
    expect(f.running).toBe(false);
    expect(f.booksDir).toBeNull();
    expect(await f.loaded()).toBeNull();
  });

  it('a folder that can’t be used is refused with the reason, and nothing starts', () => {
    const f = feature();
    expect(f.start('.obsidian/books')).toMatch('config folder');
    expect(f.start('')).toMatch('Choose a folder');
    expect(f.running).toBe(false);
    expect(adapter.calls).toEqual([]);
  });
});

describe('the books on', () => {
  it('starting makes the empty books folder in the vault, and writes nothing else there', async () => {
    const f = feature();
    expect(f.start(DATA)).toBeNull();
    await f.loaded();
    expect(changes().filter((c) => !c.includes(` ${ROOT}`))).toEqual([`mkdir ${DIR}`]);
    expect([...adapter.files.keys()].filter((p) => !p.startsWith(`${ROOT}/`))).toEqual([]);
    expect(f.booksDir).toBe(DIR);
  });

  it('a book’s file goes in the data folder’s books, named by its content; the index stays in the plugin folder', async () => {
    const { id } = await oneBook();
    expect(id).toBe(contentId(FP));
    expect(onDisk(`${DIR}/${id}.json`).annotations.map((a) => a.id)).toEqual(['h1']);
    expect(adapter.files.has(`${ROOT}/index.json`)).toBe(true);
    expect([...adapter.files.keys()].filter((p) => !p.startsWith(`${ROOT}/`) && !p.startsWith(`${DIR}/`))).toEqual([]);
  });

  it('another device’s copy of a book file, brought by Obsidian Sync, is merged in after its vault event', async () => {
    const { f, store, id } = await oneBook();
    const theirs = onDisk(`${DIR}/${id}.json`);
    theirs.annotations.push(annotation('h2', id));
    adapter.files.set(`${DIR}/${id}.json`, JSON.stringify(theirs));
    f.fileChanged(`${DIR}/${id}.json`);
    await wait();
    await store.flush();
    expect(store.peek(id)?.annotations.map((a) => a.id).sort()).toEqual(['h1', 'h2']);
  });

  it('a file beside the book files, below them, or elsewhere is no book file', async () => {
    const { f, store } = await oneBook();
    const sync = vi.spyOn(store, 'syncFromDisk');
    for (const p of [`${DIR}/x.txt`, `${DIR}/sub/x.json`, 'Notes/x.json', `${DATA}/x.json`, `${DIR}/.json`]) f.fileChanged(p);
    await wait();
    expect(sync).not.toHaveBeenCalled();
  });

  it('a book’s PDF moved: its book follows; deleted: marked missing, its data kept', async () => {
    const { f, store, id } = await oneBook();
    await f.renamed('Books/b.pdf', 'Books/a.pdf');
    expect(store.bookIdForPath('Books/b.pdf')).toBe(id);
    await f.deleted('Books/b.pdf');
    expect(store.shelfEntries().find((e) => e.bookId === id)?.missing).toBe(true);
    expect(onDisk(`${DIR}/${id}.json`).annotations).toHaveLength(1);
  });

  it('the data folder itself moved or deleted: the user is told, and no book is marked missing', async () => {
    const { f, store, id } = await oneBook();
    await f.deleted(DATA);
    await f.renamed('Elsewhere', DATA);
    expect(notices).toHaveLength(2);
    expect(notices[0]).toMatch(`Marknest keeps its book data in ${DIR}, and ${DATA} was deleted.`);
    expect(store.shelfEntries().find((e) => e.bookId === id)?.missing).toBe(false);
  });

  it('a damaged index is named to the user when the books start', async () => {
    adapter.files.set(`${ROOT}/index.json`, '{ not json');
    const f = feature();
    f.start(DATA);
    await f.loaded();
    expect(notices.some((n) => n.startsWith('Marknest’s index of books was damaged'))).toBe(true);
  });
});

describe('turning the books off', () => {
  it('writes what was waiting, then nothing more runs', async () => {
    const f = feature(host(), 60_000);
    f.start(DATA);
    const store = (await f.loaded())!;
    const id = (await store.openPath('Books/a.pdf', FP, 'A')).book.id;
    void store.mutate(id, (b) => void b.annotations.push(annotation('late', id)));
    await f.stop();
    expect(onDisk(`${DIR}/${id}.json`).annotations.map((a) => a.id)).toEqual(['late']);
    expect(f.running).toBe(false);
    await expect(store.mutate(id, () => undefined)).rejects.toThrow('turned off');
    const before = adapter.calls.length;
    f.fileChanged(`${DIR}/${id}.json`);
    await wait();
    expect(adapter.calls.length).toBe(before);
  });
});

describe('moving the data folder', () => {
  it('on: copy, check, the setting saved, then the switch; the folder it came from stays as it was', async () => {
    const { f, store, id } = await oneBook();
    const original = adapter.files.get(`${DIR}/${id}.json`);
    const moved = await f.moveTo(DATA, 'Other/data');
    expect(moved).toMatchObject({ books: 1, annotations: 1, from: DIR, to: 'Other/data/books' });
    expect(saved).toEqual(['Other/data']);
    expect(f.booksDir).toBe('Other/data/books');
    expect(adapter.files.get(`${DIR}/${id}.json`)).toBe(original);
    await store.mutate(id, (b) => void b.annotations.push(annotation('h2', id)));
    await store.flush();
    expect(onDisk(`Other/data/books/${id}.json`).annotations).toHaveLength(2);
    expect(adapter.files.get(`${DIR}/${id}.json`)).toBe(original);
  });

  it('off: the files are copied and checked the same way, without a store', async () => {
    const { f, id } = await oneBook();
    await f.stop();
    const moved = await f.moveTo(DATA, 'Other/data');
    expect(moved).toMatchObject({ books: 1, from: DIR, to: 'Other/data/books' });
    expect(adapter.files.get(`Other/data/books/${id}.json`)).toBe(adapter.files.get(`${DIR}/${id}.json`));
    expect(saved).toEqual(['Other/data']);
    expect(f.running).toBe(false);
  });

  it('off with no book data yet: only the setting changes', async () => {
    const f = feature();
    expect(await f.moveTo(DATA, 'Other/data')).toBeNull();
    expect(saved).toEqual(['Other/data']);
    expect(changes()).toEqual([]);
  });

  it('a folder that can’t be used is refused before anything is copied or saved', async () => {
    const { f } = await oneBook();
    const before = changes().length;
    await expect(f.moveTo(DATA, '.obsidian/data')).rejects.toThrow('config folder');
    await expect(f.moveTo(DATA, 'Marknest/data')).rejects.toThrow('one inside the other');
    expect(saved).toEqual([]);
    expect(changes().length).toBe(before);
    expect(f.booksDir).toBe(DIR);
  });

  it('a setting that can’t be saved: nothing switches, and the books stay where they were', async () => {
    const { f } = await oneBook(feature(host({ saveFolder: async () => Promise.reject(new Error('disk full')) })));
    await expect(f.moveTo(DATA, 'Other/data')).rejects.toThrow('disk full');
    expect(f.booksDir).toBe(DIR);
  });
});
