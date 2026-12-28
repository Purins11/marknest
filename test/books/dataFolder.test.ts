// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: obsidian/test/dataFolder.test.ts.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: import paths and the folder name; only the store's tests (the folder rules and the settings are Marknest's own, in bookSettings.test.ts).
// Fork: the data folder (Settings → Data folder). The books folder can live in a vault folder, so Obsidian
// Sync carries it; moving it is copy → check → switch, and the folder the books came from is never changed.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MemoryAdapter } from './memoryAdapter';
import { BookStore } from '../../src/books/store/bookStore';
import { booksDirOf, copyBooksFolder } from '../../src/books/store/booksFolder';
import type { BookFile } from '../../src/books/store/types';
import { pluginAdapter, ROOT } from './helpers';

const DATA = 'Marknest data';
const OWN = `${ROOT}/books`;
const MOVED = `${DATA}/books`;

let adapter: MemoryAdapter;
let clock: number;
let ids: number;
const now = () => new Date(Date.UTC(2026, 11, 26, 9, 30, 0, clock++));
const uuid = () => `id-${String(++ids).padStart(3, '0')}`;
const make = (booksDir?: string) => new BookStore(adapter, ROOT, { now, uuid, coalesceMs: 0, booksDir });
const read = (path: string) => JSON.parse(adapter.files.get(path) as string) as BookFile;
const filesIn = (dir: string) =>
  [...adapter.files.keys()].filter((p) => p.startsWith(`${dir}/`) && !p.slice(dir.length + 1).includes('/')).sort();
const snapshot = (dir: string) => new Map(filesIn(dir).map((p) => [p.slice(dir.length + 1), adapter.files.get(p)]));

/** A store in its own folder with two books: one with two highlights and a thought, one empty. */
async function twoBooks() {
  const s = make();
  await s.load();
  const a = (await s.openPath('Books/a.pdf', '1:a', 'A')).book.id;
  const b = (await s.openPath('Books/b.pdf', '1:b', 'B')).book.id;
  await s.mutate(a, (f) => {
    const at = '2026-12-01T00:00:00.000Z';
    f.annotations.push({ id: 'h1', createdAt: at, updatedAt: at } as never, { id: 'h2', createdAt: at, updatedAt: at } as never);
    f.thoughts.push({ id: 't1', createdAt: at, updatedAt: at } as never);
  });
  return { s, a, b };
}

beforeEach(() => {
  adapter = pluginAdapter();
  clock = 0;
  ids = 0;
});

describe('BookStore with a data folder', () => {
  it('keeps the book files in the books folder it is given; the index and backups stay in its own folder', async () => {
    const s = make(MOVED);
    await s.load();
    expect(s.booksDir).toBe(MOVED);
    const { book } = await s.openPath('Books/a.pdf', '1:a', 'A');
    await s.mutate(book.id, (f) => void (f.book.zoom = '125'));
    expect(read(`${MOVED}/${book.id}.json`).book.zoom).toBe('125');
    expect(adapter.files.has(`${OWN}/${book.id}.json`)).toBe(false);
    expect(adapter.files.has(`${ROOT}/index.json`)).toBe(true);
    expect(adapter.folders.has(`${ROOT}/backups`)).toBe(true);
    expect(booksDirOf(ROOT, '')).toBe(OWN);
    expect(booksDirOf(ROOT, DATA)).toBe(MOVED);
  });
});

describe('moveBooks: copy, check, then switch', () => {
  it('copies every book, checks the copies, switches, and leaves the old folder as it was', async () => {
    const { s, a, b } = await twoBooks();
    const before = snapshot(OWN);
    let seenAtCommit = '';
    const moved = await s.moveBooks(MOVED, async () => void (seenAtCommit = s.booksDir));
    expect(moved).toEqual({ from: OWN, to: MOVED, books: 2, annotations: 2, thoughts: 1, files: 2, setAside: null });
    // The setting is saved after the check and before the switch.
    expect(seenAtCommit).toBe(OWN);
    expect(s.booksDir).toBe(MOVED);
    expect(snapshot(MOVED)).toEqual(before);
    expect(snapshot(OWN)).toEqual(before);
    // No copy folder is left behind.
    expect([...adapter.folders].filter((f) => f.includes('.copying-'))).toEqual([]);
    // Later writes land in the new folder only.
    await s.mutate(a, (f) => void (f.book.zoom = '150'));
    expect(read(`${MOVED}/${a}.json`).book.zoom).toBe('150');
    expect(read(`${OWN}/${a}.json`).book.zoom).toBeNull();
    // A new store pointed at the new folder has every book, highlights and all.
    const again = make(MOVED);
    await again.load();
    expect((await again.file(a)).annotations).toHaveLength(2);
    expect(again.bookIdForPath('Books/b.pdf')).toBe(b);
  });

  it('a non-empty folder already at the destination is kept, renamed aside; nothing is deleted', async () => {
    const { s } = await twoBooks();
    await adapter.mkdir(MOVED);
    await adapter.write(`${MOVED}/old.json`, '{"old":true}');
    const moved = await s.moveBooks(MOVED);
    expect(moved.setAside).toMatch(new RegExp(`^${MOVED}\\.before-2026-12-26T09-30-00-\\d{3}Z$`));
    expect(adapter.files.get(`${moved.setAside}/old.json`)).toBe('{"old":true}');
    expect(adapter.files.has(`${MOVED}/old.json`)).toBe(false);
    expect(filesIn(MOVED)).toHaveLength(2);
  });

  it('moving back to its own folder keeps the stale copies there aside and brings the current books', async () => {
    const { s, a } = await twoBooks();
    await s.moveBooks(MOVED);
    await s.mutate(a, (f) => void (f.book.zoom = '200'));
    const moved = await s.moveBooks(OWN);
    expect(s.booksDir).toBe(OWN);
    expect(read(`${OWN}/${a}.json`).book.zoom).toBe('200');
    expect(read(`${moved.setAside}/${a}.json`).book.zoom).toBeNull();
    // The data folder is left as it was.
    expect(read(`${MOVED}/${a}.json`).book.zoom).toBe('200');
  });

  it('a copy that does not read back the same: nothing switches, the setting is not saved, the copy goes', async () => {
    const { s, a } = await twoBooks();
    const before = snapshot(OWN);
    const write = adapter.write.bind(adapter);
    vi.spyOn(adapter, 'write').mockImplementation((path, data) => write(path, path.includes('.copying-') ? `${data} ` : data));
    const commit = vi.fn(async () => {});
    await expect(s.moveBooks(MOVED, commit)).rejects.toThrow('differs from the original');
    expect(commit).not.toHaveBeenCalled();
    expect(s.booksDir).toBe(OWN);
    expect(snapshot(OWN)).toEqual(before);
    expect([...adapter.folders].filter((f) => f.startsWith(DATA) && f !== DATA && f !== '99 system')).toEqual([]);
    vi.restoreAllMocks();
    // Still writing where it was.
    await s.mutate(a, (f) => void (f.book.zoom = '90'));
    expect(read(`${OWN}/${a}.json`).book.zoom).toBe('90');
  });

  it('a setting that cannot be saved: nothing switches; the checked copy stays unused', async () => {
    const { s, a } = await twoBooks();
    await expect(s.moveBooks(MOVED, async () => Promise.reject(new Error('disk full')))).rejects.toThrow('disk full');
    expect(s.booksDir).toBe(OWN);
    await s.mutate(a, (f) => void (f.book.zoom = '80'));
    expect(read(`${OWN}/${a}.json`).book.zoom).toBe('80');
    expect(read(`${MOVED}/${a}.json`).book.zoom).toBeNull();
  });

  it('a change made while the books are being copied waits, then lands in the new folder', async () => {
    const { s, a } = await twoBooks();
    let release!: () => void;
    const paused = new Promise<void>((r) => (release = r));
    const readFile = adapter.read.bind(adapter);
    let reached!: () => void;
    const copying = new Promise<void>((r) => (reached = r));
    vi.spyOn(adapter, 'read').mockImplementation(async (path) => {
      if (path === `${OWN}/${a}.json`) {
        reached();
        await paused;
      }
      return readFile(path);
    });
    const move = s.moveBooks(MOVED);
    await copying;
    const change = s.mutate(a, (f) => void (f.book.zoom = '175'));
    await new Promise((r) => setTimeout(r, 5));
    expect(read(`${OWN}/${a}.json`).book.zoom).toBeNull();
    release();
    await move;
    await change;
    expect(read(`${MOVED}/${a}.json`).book.zoom).toBe('175');
    expect(read(`${OWN}/${a}.json`).book.zoom).toBeNull();
  });

  it('a write already under way when the move starts finishes first and is in the copy', async () => {
    const { s, a } = await twoBooks();
    let release!: () => void;
    const paused = new Promise<void>((r) => (release = r));
    const write = adapter.write.bind(adapter);
    let started!: () => void;
    const writing = new Promise<void>((r) => (started = r));
    vi.spyOn(adapter, 'write').mockImplementation(async (path, data) => {
      if (path === `${OWN}/${a}.json.tmp`) {
        started();
        await paused;
      }
      return write(path, data);
    });
    const change = s.mutate(a, (f) => void (f.book.zoom = '110'));
    await writing;
    const move = s.moveBooks(MOVED);
    release();
    await Promise.all([change, move]);
    expect(read(`${MOVED}/${a}.json`).book.zoom).toBe('110');
  });

  it('refuses a destination inside the books folder, or holding it', async () => {
    const { s } = await twoBooks();
    await expect(s.moveBooks(`${OWN}/inner`)).rejects.toThrow("can't be inside each other");
    await expect(copyBooksFolder(adapter, OWN, ROOT, 'x')).rejects.toThrow("can't be inside each other");
    expect(s.booksDir).toBe(OWN);
  });

  it('a closed store moves nothing', async () => {
    const { s } = await twoBooks();
    s.close();
    await expect(s.moveBooks(MOVED)).rejects.toThrow('turned off');
  });
});

