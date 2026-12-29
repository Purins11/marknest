// The import from Readside (books/importReadside.ts, and BookFeature.importReadside): Marknest's own.
import { beforeEach, describe, expect, it } from 'vitest';
import { BookFeature, type BookHost } from '../../src/books/feature';
import {
  applyImport,
  checkImport,
  importedMessage,
  nothingMessage,
  nothingToImport,
  planImport,
  planLines,
  readsidePlaces,
  type ImportPlaces,
  type ImportPlan,
} from '../../src/books/importReadside';
import { pdfLocation, serializeLocation } from '../../src/books/model/location';
import type { Annotation, Thought } from '../../src/books/model/types';
import type { BookFile, IndexEntry, IndexFile, Tombstone } from '../../src/books/store/types';
import { pluginAdapter, ROOT } from './helpers';
import type { MemoryAdapter } from './memoryAdapter';

const RS = '.obsidian/plugins/readside';
const DATA = 'Marknest data';
const DIR = `${DATA}/books`;
const T0 = '2026-12-01T10:00:00.000Z';
const T1 = '2026-12-02T10:00:00.000Z';
let adapter: MemoryAdapter;
let notices: string[];
let asked: string[][];
let answer: (lines: string[]) => Promise<boolean>;
let clock: number;

const now = () => new Date(Date.UTC(2026, 11, 28, 9, 0, 0, clock++));
const fp = (n: number) => `${1000 + n}:${String(n).padStart(2, '0').repeat(32)}`;
const loc = serializeLocation(pdfLocation({ page: 1, start: 0, end: 4 }));
const ann = (id: string, bookId: string, updatedAt = T0): Annotation => ({
  id, bookId, location: loc, quote: id, color: 'yellow', note: null, unanchored: false, createdAt: T0, updatedAt,
});
const thought = (id: string, bookId: string): Thought => ({
  id, bookId, body: id, anchorId: null, location: loc, position: 0, createdAt: T0, updatedAt: T0,
  labelSection: null, labelSnippet: null, labelCustom: null,
});
function book(id: string, path: string, n: number, parts: { a?: string[]; t?: string[]; deleted?: Tombstone[]; at?: string } = {}): BookFile {
  const f: BookFile = {
    version: 1,
    book: {
      id, contentHash: fp(n), path, format: 'pdf', title: path.slice(path.lastIndexOf('/') + 1, -4).toUpperCase(), author: null,
      lastLocation: parts.at ?? null, addedAt: T0, openedAt: null, zoom: null, progress: null,
    },
    annotations: (parts.a ?? []).map((a) => ann(a, id)),
    thoughts: (parts.t ?? []).map((t) => thought(t, id)),
  };
  if (parts.deleted) f.deleted = parts.deleted;
  return f;
}
const entry = (bookId: string, n: number, over: Partial<IndexEntry> = {}): IndexEntry => ({ bookId, fingerprint: fp(n), missing: false, ...over });
const text = (v: unknown) => JSON.stringify(v, null, 2);
const read = (path: string) => adapter.files.get(path) as string;
const onDisk = (path: string) => JSON.parse(read(path)) as BookFile;
const indexOf = (root: string) => JSON.parse(read(`${root}/index.json`)) as IndexFile;
const changes = () => adapter.calls.filter((c) => /^(write|writeBinary|mkdir|rename|remove|rmdir|copy) /.test(c));
const places = (): ImportPlaces => ({ configDir: '.obsidian', root: ROOT, booksDir: DIR, pathExists: (p) => adapter.files.has(p) });

/** Readside's data in the vault: its index, and its book files in `booksDir`. */
function readside(books: { key: string; file: BookFile; entry?: Partial<IndexEntry> }[], booksDir = `${RS}/books`): void {
  for (const f of [RS, `${RS}/covers`, booksDir.slice(0, booksDir.lastIndexOf('/')), booksDir]) adapter.folders.add(f);
  const entries: Record<string, IndexEntry> = {};
  for (const b of books) {
    entries[b.key] = entry(b.file.book.id, Number(b.file.book.contentHash.slice(0, 4)) - 1000, b.entry);
    adapter.files.set(`${booksDir}/${b.file.book.id}.json`, text(b.file));
  }
  adapter.files.set(`${RS}/index.json`, text({ version: 1, entries }));
}
/** Every file of Readside's, as it is now. */
const snapshot = () => new Map([...adapter.files].filter(([p]) => p.startsWith(`${RS}/`) || p.startsWith('Readside data/')));
/** Nothing of Readside's was written, renamed or removed, and its files read as they did. */
function expectUntouched(before: Map<string, string | ArrayBuffer>): void {
  expect(snapshot()).toEqual(before);
  expect(changes().filter((c) => !c.startsWith('copy ') && (c.includes(` ${RS}`) || c.includes(' Readside data')))).toEqual([]);
}

function host(): BookHost {
  return {
    adapter,
    root: ROOT,
    configDir: '.obsidian',
    pathExists: (p) => adapter.files.has(p) || adapter.folders.has(p),
    notice: (m) => void notices.push(m),
    saveFolder: async () => {},
    confirm: async (_title, lines) => {
      asked.push(lines);
      return answer(lines);
    },
  };
}
async function booksOn(): Promise<BookFeature> {
  const f = new BookFeature(host(), { now, coalesceMs: 0, summaryDelayMs: 0 });
  f.delayMs = 0;
  expect(f.start(DATA)).toBeNull();
  await f.loaded();
  return f;
}

beforeEach(() => {
  adapter = pluginAdapter();
  for (const f of ['Books', DATA]) adapter.folders.add(f);
  adapter.files.set('Books/a.pdf', '%PDF a');
  adapter.files.set('Books/b.pdf', '%PDF b');
  notices = [];
  asked = [];
  answer = async () => true;
  clock = 0;
});

describe('importing from Readside', () => {
  it('copies each book file as it is, lists it under its path, and changes nothing of Readside’s', async () => {
    const a = book('rs-a', 'Books/a.pdf', 1, { a: ['h1', 'h2'], t: ['t1'] });
    const b = book('rs-b', 'Books/b.pdf', 2, { a: ['h3'] });
    readside([{ key: 'Books/a.pdf', file: a }, { key: 'Books/b.pdf', file: b }]);
    const before = snapshot();
    const f = await booksOn();
    await f.importReadside();

    expect(read(`${DIR}/rs-a.json`)).toBe(read(`${RS}/books/rs-a.json`));
    expect(read(`${DIR}/rs-b.json`)).toBe(read(`${RS}/books/rs-b.json`));
    const store = (await f.loaded())!;
    expect(store.bookIdForPath('Books/a.pdf')).toBe('rs-a');
    expect(store.bookIdForPath('Books/b.pdf')).toBe('rs-b');
    expect((await store.file('rs-a')).annotations.map((x) => x.id)).toEqual(['h1', 'h2']);
    expect(indexOf(ROOT).entries['Books/a.pdf'].summary).toMatchObject({ title: 'A', annotationCount: 2, thoughtCount: 1 });
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain('New: 2 books, with 3 highlights and 1 thought.');
    expect(notices).toEqual([
      `Marknest imported Readside’s books into ${DIR}: 2 new, 0 merged, 0 already there.\nEvery highlight and thought of Readside’s is in Marknest. Readside’s files were not changed.`,
    ]);
    expect(f.running).toBe(true);
    expectUntouched(before);
  });

  it('a second import writes nothing, asks nothing, and says so', async () => {
    readside([{ key: 'Books/a.pdf', file: book('rs-a', 'Books/a.pdf', 1, { a: ['h1'] }) }]);
    const f = await booksOn();
    await f.importReadside();
    const written = changes().length;
    notices = [];
    await f.importReadside();
    expect(changes()).toHaveLength(written);
    expect(asked).toHaveLength(1);
    expect(notices).toEqual(['Marknest already has every book it can take from Readside (1 book); nothing was written.']);
  });

  it('No in the dialog writes nothing; the books stay on', async () => {
    readside([{ key: 'Books/a.pdf', file: book('rs-a', 'Books/a.pdf', 1, { a: ['h1'] }) }]);
    const f = await booksOn();
    const written = changes().length;
    answer = async () => false;
    await f.importReadside();
    expect(changes()).toHaveLength(written);
    expect(adapter.files.has(`${DIR}/rs-a.json`)).toBe(false);
    expect(notices).toEqual([]);
    expect(f.running).toBe(true);
  });

  it('a book Marknest has too is merged: both sides’ highlights kept, deletions stay deleted, Readside’s place wins; Marknest’s copy is backed up first', async () => {
    const deleted: Tombstone[] = [{ id: 'h2', at: T1 }];
    const mine = book('same', 'Books/a.pdf', 1, { a: ['h1', 'h3'], deleted, at: 'marknest place' });
    adapter.folders.add(DIR);
    adapter.files.set(`${DIR}/same.json`, text(mine));
    adapter.files.set(`${ROOT}/index.json`, text({ version: 1, entries: { 'Books/a.pdf': entry('same', 1) } }));
    readside([{ key: 'Books/a.pdf', file: book('same', 'Books/a.pdf', 1, { a: ['h1', 'h2', 'h4'], t: ['t1'], at: 'readside place' }) }]);
    const before = snapshot();
    const f = await booksOn();
    await f.importReadside();

    expect(asked[0]).toContain('Merged with the copy Marknest has: 1 book, adding 1 highlight and 1 thought. Each one’s copy is kept in a backup first.');
    const merged = onDisk(`${DIR}/same.json`);
    expect(merged.annotations.map((x) => x.id).sort()).toEqual(['h1', 'h3', 'h4']);
    expect(merged.thoughts.map((x) => x.id)).toEqual(['t1']);
    expect(merged.deleted).toEqual(deleted);
    expect(merged.book.lastLocation).toBe('readside place');
    expect(read(`${ROOT}/backups/same-2026-12-28.json`)).toBe(text(mine));
    expect(notices[0]).toMatch(': 0 new, 1 merged, 0 already there.\nEvery highlight and thought of Readside’s is in Marknest.');
    expectUntouched(before);
  });

  it('a book file that Obsidian Sync brought before (Marknest lists it as missing) gets Readside’s path, and is not written again', async () => {
    const a = book('rs-a', 'Books/a.pdf', 1, { a: ['h1'] });
    adapter.folders.add(DIR);
    adapter.files.set(`${DIR}/rs-a.json`, text(a));
    readside([{ key: 'Books/a.pdf', file: a }]);
    const f = await booksOn();
    expect(Object.keys(indexOf(ROOT).entries)).toEqual(['marknest-missing:rs-a']);
    adapter.calls = [];
    await f.importReadside();
    expect(changes().filter((c) => c.includes(DIR))).toEqual([]);
    expect(Object.keys(indexOf(ROOT).entries)).toEqual(['Books/a.pdf']);
    expect(indexOf(ROOT).entries['Books/a.pdf'].missing).toBe(false);
    expect(notices.at(-1)).toMatch(': 0 new, 0 merged, 1 already there.');
  });

  it('a file Marknest has another book for, or a book Marknest has for another file that is there, is not imported, and is named', async () => {
    adapter.files.set('Books/c.pdf', '%PDF c');
    adapter.files.set(`${ROOT}/index.json`, text({ version: 1, entries: { 'Books/a.pdf': entry('mine', 1), 'Books/c.pdf': entry('rs-b', 2) } }));
    readside([
      { key: 'Books/a.pdf', file: book('rs-a', 'Books/a.pdf', 1, { a: ['h1'] }) },
      { key: 'Books/b.pdf', file: book('rs-b', 'Books/b.pdf', 2, { a: ['h2'] }) },
    ]);
    const plan = (await planImport(adapter, places())) as ImportPlan;
    expect(plan.books).toEqual([]);
    expect(plan.skipped.map((s) => [s.name, s.reason, s.at])).toEqual([
      ['A', 'other-book', undefined],
      ['B', 'elsewhere', 'Books/c.pdf'],
    ]);
    expect(nothingMessage(plan)).toBe(
      'Marknest found no book it can take from Readside; nothing was written.\nNot imported: 2 books.\n• A: Marknest has another book for this file.\n• B: Marknest has this book for Books/c.pdf.',
    );
  });

  it('a book Marknest has for a file that is gone follows Readside’s path', async () => {
    adapter.files.set(`${ROOT}/index.json`, text({ version: 1, entries: { 'Books/old.pdf': entry('rs-a', 1, { openedAt: T1 }) } }));
    readside([{ key: 'Books/a.pdf', file: book('rs-a', 'Books/a.pdf', 1, { a: ['h1'] }), entry: { openedAt: T0 } }]);
    const plan = (await planImport(adapter, places())) as ImportPlan;
    expect(plan.books.map((b) => [b.key, b.action])).toEqual([['Books/a.pdf', 'new']]);
    expect(Object.keys(plan.index.entries)).toEqual(['Books/a.pdf']);
    expect(plan.index.entries['Books/a.pdf'].openedAt).toBe(T1); // the later of the two
  });

  it('Readside’s book files that are absent or unreadable are skipped and named; the rest come in', async () => {
    readside([
      { key: 'Books/a.pdf', file: book('rs-a', 'Books/a.pdf', 1, { a: ['h1'] }) },
      { key: 'Books/b.pdf', file: book('rs-b', 'Books/b.pdf', 2) },
      { key: 'Books/c.pdf', file: book('rs-c', 'Books/c.pdf', 3), entry: { summary: { title: 'C', progress: null, page: null, annotationCount: 0, thoughtCount: 0, thoughtsByMonth: {}, updatedAt: T0 } } },
    ]);
    adapter.files.set(`${RS}/books/rs-b.json`, '{ not json');
    adapter.files.delete(`${RS}/books/rs-c.json`);
    const plan = (await planImport(adapter, places())) as ImportPlan;
    expect(plan.books.map((b) => b.bookId)).toEqual(['rs-a']);
    expect(planLines(plan).slice(-3)).toEqual([
      'Not imported: 2 books.',
      '• Books/b.pdf: its book file in Readside can’t be read.',
      '• C: Readside lists it, but its book file isn’t there.',
    ]);
  });

  it('a book file of Marknest’s that can’t be read is left as it is', async () => {
    adapter.folders.add(DIR);
    adapter.files.set(`${DIR}/rs-a.json`, 'damaged');
    readside([{ key: 'Books/a.pdf', file: book('rs-a', 'Books/a.pdf', 1, { a: ['h1'] }) }]);
    const plan = (await planImport(adapter, places())) as ImportPlan;
    expect(plan.skipped.map((s) => s.reason)).toEqual(['marknest-unreadable']);
    await applyImport(adapter, plan, places(), now());
    expect(read(`${DIR}/rs-a.json`)).toBe('damaged');
  });

  it('Readside’s missing books come as Marknest’s missing books', async () => {
    readside([
      { key: 'margin-missing:rs-a', file: book('rs-a', 'Books/gone.pdf', 1, { a: ['h1'] }), entry: { missing: true } },
      { key: 'Books/gone2.pdf', file: book('rs-b', 'Books/gone2.pdf', 2), entry: { missing: true } },
    ]);
    const plan = (await planImport(adapter, places())) as ImportPlan;
    expect(plan.index.entries).toMatchObject({
      'Books/gone2.pdf': { bookId: 'rs-b', missing: true },
      'marknest-missing:rs-a': { bookId: 'rs-a', missing: true, fingerprint: fp(1) },
    });
  });

  it('reads Readside’s book files in its data folder when it has one', async () => {
    adapter.folders.add(RS);
    adapter.files.set(`${RS}/data.json`, JSON.stringify({ dataFolder: 'Readside data/' }));
    readside([{ key: 'Books/a.pdf', file: book('rs-a', 'Books/a.pdf', 1, { a: ['h1'] }) }], 'Readside data/books');
    expect(await readsidePlaces(adapter, '.obsidian')).toEqual({ root: RS, booksDir: 'Readside data/books' });
    const before = snapshot();
    const plan = (await planImport(adapter, places())) as ImportPlan;
    await applyImport(adapter, plan, places(), now());
    expect(read(`${DIR}/rs-a.json`)).toBe(read('Readside data/books/rs-a.json'));
    expectUntouched(before);
  });

  it('a data folder Readside can’t use, it doesn’t: its own folder is read', async () => {
    adapter.folders.add(RS);
    adapter.files.set(`${RS}/data.json`, JSON.stringify({ dataFolder: '.hidden' }));
    expect((await readsidePlaces(adapter, '.obsidian')).booksDir).toBe(`${RS}/books`);
    adapter.files.set(`${RS}/data.json`, '{ damaged');
    expect((await readsidePlaces(adapter, '.obsidian')).booksDir).toBe(`${RS}/books`);
  });

  it('a pasted cover comes with its book, to the data folder’s covers/ with its choice; Readside’s first-page picture does not', async () => {
    const cover = { kind: 'pasted' as const, ext: 'png' as const, at: T0 };
    readside([{ key: 'Books/a.pdf', file: book('rs-a', 'Books/a.pdf', 1), entry: { cover, thumb: fp(1) } }]);
    adapter.files.set(`${RS}/covers/rs-a-custom.png`, 'png bytes');
    adapter.files.set(`${RS}/covers/rs-a.webp`, 'webp bytes');
    const before = snapshot();
    const plan = (await planImport(adapter, places())) as ImportPlan;
    await applyImport(adapter, plan, places(), now());
    expect(read(`${DATA}/covers/rs-a-custom.png`)).toBe('png bytes');
    expect(JSON.parse(read(`${DATA}/covers/rs-a.json`))).toEqual({ version: 1, bookId: 'rs-a', cover, at: expect.any(String) });
    expect(adapter.files.has(`${ROOT}/covers/rs-a-custom.png`)).toBe(false);
    expect(adapter.files.has(`${ROOT}/covers/rs-a.webp`)).toBe(false);
    expect(indexOf(ROOT).entries['Books/a.pdf'].cover).toEqual(cover);
    expect(indexOf(ROOT).entries['Books/a.pdf'].thumb).toBeUndefined();
    expectUntouched(before);
    // Again: the cover is there already.
    const again = (await planImport(adapter, places())) as ImportPlan;
    expect(again.books[0].cover).toBeUndefined();
    expect(again.indexChanged).toBe(false);
    expect(nothingToImport(again)).toBe(true);
    // The picture lost from the data folder: copied again, the choice left as it is.
    adapter.files.delete(`${DATA}/covers/rs-a-custom.png`);
    const third = (await planImport(adapter, places())) as ImportPlan;
    expect(third.books[0].cover).toEqual({ choice: cover, record: false, picture: { from: `${RS}/covers/rs-a-custom.png`, to: `${DATA}/covers/rs-a-custom.png` } });
  });

  it('a chosen cover is saved for every device; Marknest’s own choice of a book Readside has none for stays', async () => {
    readside([
      { key: 'Books/a.pdf', file: book('rs-a', 'Books/a.pdf', 1), entry: { cover: { kind: 'vault', path: 'Art/a.png' } } },
      { key: 'Books/b.pdf', file: book('rs-b', 'Books/b.pdf', 1) },
    ]);
    adapter.files.set(`${DATA}/covers/rs-a.json`, JSON.stringify({ version: 1, bookId: 'rs-a', cover: { kind: 'tile' }, at: T0 }));
    const mine = JSON.stringify({ version: 1, bookId: 'rs-b', cover: { kind: 'page' }, at: T0 });
    adapter.files.set(`${DATA}/covers/rs-b.json`, mine);
    const plan = (await planImport(adapter, places())) as ImportPlan;
    expect(plan.books.map((b) => b.cover)).toEqual([{ choice: { kind: 'vault', path: 'Art/a.png' }, record: true }, undefined]);
    await applyImport(adapter, plan, places(), now());
    expect(JSON.parse(read(`${DATA}/covers/rs-a.json`)).cover).toEqual({ kind: 'vault', path: 'Art/a.png' });
    expect(read(`${DATA}/covers/rs-b.json`)).toBe(mine);
  });

  it('a pasted cover whose picture is gone goes back to automatic', async () => {
    readside([{ key: 'Books/a.pdf', file: book('rs-a', 'Books/a.pdf', 1), entry: { cover: { kind: 'pasted', ext: 'png', at: T0 } } }]);
    const plan = (await planImport(adapter, places())) as ImportPlan;
    expect(plan.index.entries['Books/a.pdf'].cover).toBeUndefined();
  });

  it('refuses, writing nothing: no Readside, Readside’s folder as Marknest’s, an index that can’t be read', async () => {
    expect(await planImport(adapter, places())).toEqual({ refused: expect.stringMatching(/^Marknest found no Readside books in this vault/) });
    readside([{ key: 'Books/a.pdf', file: book('rs-a', 'Books/a.pdf', 1) }]);
    for (const booksDir of [`${RS}/books`, `${RS}/books/x`, RS]) {
      expect(await planImport(adapter, { ...places(), booksDir })).toEqual({ refused: expect.stringMatching(/is Readside’s own/) });
    }
    adapter.files.set(`${ROOT}/index.json`, 'damaged');
    expect(await planImport(adapter, places())).toEqual({ refused: expect.stringMatching(/^Marknest’s index of books .* can’t be read/) });
    adapter.files.set(`${RS}/index.json`, 'damaged');
    expect(await planImport(adapter, places())).toEqual({ refused: expect.stringMatching(/^Readside’s index of books .* can’t be read/) });
    expect(changes()).toEqual([]);
  });

  it('the feature tells a refusal and writes nothing', async () => {
    const f = await booksOn();
    const written = changes().length;
    await f.importReadside();
    expect(notices[0]).toMatch(/^Marknest found no Readside books/);
    expect(changes()).toHaveLength(written);
  });

  it('an import cut short lists none of its books under their paths, and the books go on; the next one finishes it', async () => {
    readside([{ key: 'Books/a.pdf', file: book('rs-a', 'Books/a.pdf', 1, { a: ['h1'] }) }]);
    const f = await booksOn();
    adapter.failOn('write', `${ROOT}/index.json.tmp`);
    await f.importReadside();
    expect(notices).toContain('Marknest couldn’t import from Readside (Error: write failed). Readside’s files were not changed; run the import again.');
    expect(f.running).toBe(true);
    const store = (await f.loaded())!;
    expect(store.bookIdForPath('Books/a.pdf')).toBeNull();
    await f.importReadside();
    expect(store === (await f.loaded())).toBe(false);
    expect((await f.loaded())!.bookIdForPath('Books/a.pdf')).toBe('rs-a');
    expect(notices.at(-1)).toMatch(': 0 new, 0 merged, 1 already there.\nEvery highlight');
  });

  it('the books turned off while the dialog is open: nothing is written, and they stay off', async () => {
    readside([{ key: 'Books/a.pdf', file: book('rs-a', 'Books/a.pdf', 1, { a: ['h1'] }) }]);
    const f = await booksOn();
    answer = async () => {
      await f.stop();
      return true;
    };
    await f.importReadside();
    expect(adapter.files.has(`${DIR}/rs-a.json`)).toBe(false);
    expect(f.running).toBe(false);
  });

  it('the data folder can’t move while an import runs', async () => {
    readside([{ key: 'Books/a.pdf', file: book('rs-a', 'Books/a.pdf', 1) }]);
    const f = await booksOn();
    let moved: unknown = null;
    answer = async () => {
      moved = await f.moveTo(DATA, 'Elsewhere').catch((e: unknown) => String(e));
      return false;
    };
    await f.importReadside();
    expect(moved).toMatch('importing from Readside');
  });

  it('with the books off, the import is not there', async () => {
    readside([{ key: 'Books/a.pdf', file: book('rs-a', 'Books/a.pdf', 1) }]);
    const f = new BookFeature(host(), { now });
    await f.importReadside();
    expect(notices).toEqual(['Turn the books on in Settings → Marknest → Books to import from Readside.']);
    expect(changes()).toEqual([]);
  });

  it('the check after an import names a book that lacks some of Readside’s highlights', async () => {
    readside([{ key: 'Books/a.pdf', file: book('rs-a', 'Books/a.pdf', 1, { a: ['h1', 'h2'] }) }]);
    const plan = (await planImport(adapter, places())) as ImportPlan;
    await applyImport(adapter, plan, places(), now());
    expect(await checkImport(adapter, plan, places())).toEqual({ checked: 1, lacking: [] });
    const f = onDisk(`${DIR}/rs-a.json`);
    f.annotations = f.annotations.filter((a) => a.id !== 'h2');
    adapter.files.set(`${DIR}/rs-a.json`, text(f));
    const check = await checkImport(adapter, plan, places());
    expect(check).toEqual({ checked: 1, lacking: [{ name: 'A', count: 1 }] });
    expect(importedMessage(plan, check)).toBe(
      `Marknest imported Readside’s books into ${DIR}: 1 new, 0 merged, 0 already there.\nSome of Readside’s highlights or thoughts are not in Marknest: A (1). Readside’s files were not changed; run the import again.`,
    );
    // Deleted in Marknest counts as there.
    f.deleted = [{ id: 'h2', at: T1 }];
    adapter.files.set(`${DIR}/rs-a.json`, text(f));
    expect((await checkImport(adapter, plan, places())).lacking).toEqual([]);
  });

  it('a book file that arrived after the plan is merged with, not overwritten', async () => {
    readside([{ key: 'Books/a.pdf', file: book('rs-a', 'Books/a.pdf', 1, { a: ['h1'] }) }]);
    const plan = (await planImport(adapter, places())) as ImportPlan;
    adapter.folders.add(DIR);
    adapter.files.set(`${DIR}/rs-a.json`, text(book('rs-a', 'Books/a.pdf', 1, { a: ['h9'] })));
    await applyImport(adapter, plan, places(), now());
    expect(onDisk(`${DIR}/rs-a.json`).annotations.map((a) => a.id).sort()).toEqual(['h1', 'h9']);
    expect(adapter.files.has(`${ROOT}/backups/rs-a-2026-12-28.json`)).toBe(true);
  });

  it('never writes into Readside’s folders, even from a plan that says so', async () => {
    readside([{ key: 'Books/a.pdf', file: book('rs-a', 'Books/a.pdf', 1) }]);
    const plan = (await planImport(adapter, places())) as ImportPlan;
    const before = snapshot();
    await expect(applyImport(adapter, { ...plan, booksDir: `${RS}/books` }, places(), now())).rejects.toThrow('written into Readside’s folder');
    expectUntouched(before);
  });
});
