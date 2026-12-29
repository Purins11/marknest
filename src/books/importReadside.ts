// The import from Readside (the command “Import from Readside”, and its button in Settings → Marknest → Books).
// Readside's files are only read, never written, renamed or removed: its index of books
// (`<config folder>/plugins/readside/index.json`), its book files (in its data folder's books/, or in its own
// folder's), and the pictures pasted as covers. A book Marknest doesn't have is copied as it is; one it has (the
// same id) is merged with Marknest's copy the way two devices' copies are (store/mergeBook.ts), so nothing
// deleted on either side comes back, and where the reader was comes from Readside, the one in use. The book
// files are written first and the index last, so an import cut short leaves Marknest's index as it was, and the
// next one finishes it. Once everything is in, an import writes nothing. A cover chosen in Readside is saved
// where every device has it, in the book data folder's covers/ (covers/coverRecords.ts), with the picture
// pasted as the cover; a book Readside has no choice for keeps Marknest's.
// Marknest's own code; the files it reads and writes are in Readside's formats (store/types.ts), except the
// records of chosen covers, which are Marknest's.
import { coversDirOf, parseRecord, recordText, sameCover } from './covers/coverRecords';
import { bookFolderError, normalizeFolder } from './settings';
import { booksDirOf, under } from './store/booksFolder';
import { localDay, ORPHAN, parseBookFile, parseIndex, summarize } from './store/bookStore';
import { mergeBooks, sameContent, stableJson, tombstonesOf } from './store/mergeBook';
import type { BookFile, CoverChoice, IndexEntry, IndexFile, StoreAdapter } from './store/types';

/** Readside's plugin id: its folder is `<config folder>/plugins/readside`. */
export const READSIDE_ID = 'readside';
/** Readside's index key of a missing book with no vault path (its store's ORPHAN). */
export const READSIDE_ORPHAN = 'margin-missing:';

/** The adapter calls the import uses; Obsidian's `app.vault.adapter` has them. */
export interface ImportAdapter extends StoreAdapter {
  copy(path: string, newPath: string): Promise<void>;
}

/** Where Marknest's books are, on this device. */
export interface ImportPlaces {
  /** Obsidian's config folder (`app.vault.configDir`). */
  configDir: string;
  /** Marknest's plugin folder: its index, backups and first-page thumbnails. */
  root: string;
  /** Marknest's books folder in use (`<data folder>/books`). */
  booksDir: string;
  /** True when a vault path holds a file or a folder. */
  pathExists(path: string): boolean;
}

/** Why a book of Readside's was not imported. */
export type SkipReason = 'no-file' | 'unreadable' | 'marknest-unreadable' | 'other-book' | 'elsewhere' | 'twice';

export interface Skipped {
  bookId: string;
  /** The book's title, else its vault path, else its id. */
  name: string;
  reason: SkipReason;
  /** `elsewhere`: the vault path Marknest has the book for. */
  at?: string;
}

export interface PlannedBook {
  bookId: string;
  name: string;
  /** Readside's index key (a vault path, or its key of a missing book). */
  from: string;
  /** The index key it has in Marknest. */
  key: string;
  /** `new`: Marknest has no file for it; `merge`: its file changes; `same`: its file stays as it is. */
  action: 'new' | 'merge' | 'same';
  /** Readside's book file, as read. */
  text: string;
  readside: BookFile;
  /** `merge`: what Marknest's book file becomes, and what it was (kept in a backup first). */
  result?: BookFile;
  before?: string;
  /** Highlights and thoughts of Readside's that Marknest doesn't have yet (nor has deleted). */
  added: { annotations: number; thoughts: number };
  /**
   * Readside's cover choice, when Marknest's saved one differs (`record`) or its pasted picture isn't in the book
   * data folder yet (`picture`: from Readside's folder to Marknest's covers/).
   */
  cover?: { choice: CoverChoice; record: boolean; picture?: { from: string; to: string } };
}

export interface ImportPlan {
  /** Readside's folder, and the folder of its book files. */
  readsideRoot: string;
  readsideBooksDir: string;
  booksDir: string;
  books: PlannedBook[];
  skipped: Skipped[];
  /** Marknest's index as the import leaves it, and whether that differs from what is on disk. */
  index: IndexFile;
  indexChanged: boolean;
}

/** The import can't run at all: why, for the user. */
export interface ImportRefused {
  refused: string;
}

/** What the check after an import found: the books whose file lacks some of Readside's highlights or thoughts. */
export interface ImportCheck {
  checked: number;
  lacking: { name: string; count: number }[];
}

const NOT_DATA_ERROR = 'Marknest would have written into Readside’s folder; it stopped there.';

/** Readside's folder, and where its book files are: its data folder's books/ when it has one it can use. */
export async function readsidePlaces(adapter: StoreAdapter, configDir: string): Promise<{ root: string; booksDir: string }> {
  const root = `${normalizeFolder(configDir)}/plugins/${READSIDE_ID}`;
  let folder = '';
  try {
    if (await adapter.exists(`${root}/data.json`)) {
      const raw: unknown = (JSON.parse(await adapter.read(`${root}/data.json`)) as Record<string, unknown> | null)?.dataFolder;
      if (typeof raw === 'string') folder = normalizeFolder(raw);
    }
  } catch {
    folder = ''; // unreadable settings: Readside uses its own folder then too
  }
  // A folder Readside can't use, it doesn't: it keeps the books in its own folder (as its main.ts does).
  if (folder && bookFolderError(folder, configDir, '')) folder = '';
  return { root, booksDir: booksDirOf(root, folder) };
}

const idsOf = (xs: readonly { id: string }[]) => new Set(xs.map((x) => x.id));
/** Ids deleted in a book and not brought back. */
const goneOf = (f: BookFile) => new Set(tombstonesOf(f).filter((t) => t.restoredAt === undefined).map((t) => t.id));
/** The parts of a book file other than its highlights, thoughts and deletions (where the reader is, the title…). */
const restOf = (f: BookFile) => stableJson({ ...f, annotations: [], thoughts: [], deleted: [] });
const sameFile = (a: BookFile, b: BookFile) => sameContent(a, b) && restOf(a) === restOf(b);
const later = (a: string | undefined, b: string | undefined) => (a === undefined ? b : b === undefined ? a : a > b ? a : b);

function freeOrphanKey(index: IndexFile, bookId: string): string {
  const has = (k: string) => Object.prototype.hasOwnProperty.call(index.entries, k);
  let key = `${ORPHAN}${bookId}`;
  for (let n = 2; has(key); n++) key = `${ORPHAN}${bookId}:${n}`;
  return key;
}

/**
 * What an import would do, read from the files as they are now; nothing is written. Marknest's index is read
 * from disk, so the store must have written what it holds first (or be off).
 */
export async function planImport(adapter: StoreAdapter, places: ImportPlaces): Promise<ImportPlan | ImportRefused> {
  const rs = await readsidePlaces(adapter, places.configDir);
  const rsIndexPath = `${rs.root}/index.json`;
  if (!(await adapter.exists(rsIndexPath))) {
    return { refused: `Marknest found no Readside books in this vault (Readside keeps its index of books in ${rs.root}).` };
  }
  if (under(places.booksDir, rs.root) || under(places.booksDir, rs.booksDir) || under(rs.booksDir, places.booksDir)) {
    return {
      refused: `Marknest’s book data folder (${places.booksDir}) is Readside’s own (${rs.booksDir}), so nothing was imported. Choose another folder in Settings → Marknest → Book data folder first.`,
    };
  }
  const rsIndex = parseIndex(await adapter.read(rsIndexPath));
  if (!rsIndex) {
    return { refused: `Readside’s index of books (${rsIndexPath}) can’t be read, so nothing was imported. Open a book in Readside once: it repairs its index.` };
  }
  const indexPath = `${places.root}/index.json`;
  let current: IndexFile = { version: 1, entries: {} };
  if (await adapter.exists(indexPath)) {
    const parsed = parseIndex(await adapter.read(indexPath));
    if (!parsed) {
      return { refused: `Marknest’s index of books (${indexPath}) can’t be read, so nothing was imported. Turn the books off and on again: Marknest repairs it.` };
    }
    current = parsed;
  }
  const next: IndexFile = JSON.parse(JSON.stringify(current)) as IndexFile;
  const keysOf = (id: string) => Object.keys(next.entries).filter((k) => next.entries[k].bookId === id);

  const books: PlannedBook[] = [];
  const skipped: Skipped[] = [];
  const seen = new Set<string>();
  // Books with a vault path first, so one also listed as missing keeps its path.
  const keys = Object.keys(rsIndex.entries).sort((a, b) => Number(a.startsWith(READSIDE_ORPHAN)) - Number(b.startsWith(READSIDE_ORPHAN)) || (a < b ? -1 : a > b ? 1 : 0));
  for (const from of keys) {
    const e = rsIndex.entries[from];
    const id = e.bookId;
    const orphan = from.startsWith(READSIDE_ORPHAN);
    let name = e.summary?.title ?? (orphan ? id : from);
    if (seen.has(id) || !id || id.includes('/')) {
      skipped.push({ bookId: id, name, reason: 'twice' });
      continue;
    }
    seen.add(id);

    const rsPath = `${rs.booksDir}/${id}.json`;
    if (!(await adapter.exists(rsPath))) {
      skipped.push({ bookId: id, name, reason: 'no-file' });
      continue;
    }
    const text = await adapter.read(rsPath);
    let readside: BookFile;
    try {
      readside = parseBookFile(text, rsPath);
      if (readside.book.id !== id) throw new Error('another book’s id');
    } catch {
      skipped.push({ bookId: id, name, reason: 'unreadable' });
      continue;
    }
    if (typeof readside.book.title === 'string' && readside.book.title) name = readside.book.title;

    // The index key the book has in Marknest.
    const mine = keysOf(id);
    let key: string;
    if (orphan) key = mine[0] ?? freeOrphanKey(next, id);
    else {
      const there = next.entries[from];
      if (there && there.bookId !== id) {
        skipped.push({ bookId: id, name, reason: 'other-book' });
        continue;
      }
      const elsewhere = mine.find((k) => k !== from && !k.startsWith(ORPHAN) && !next.entries[k].missing && places.pathExists(k));
      if (elsewhere !== undefined) {
        skipped.push({ bookId: id, name, reason: 'elsewhere', at: elsewhere });
        continue;
      }
      key = from;
    }

    // The book file.
    const mnPath = `${places.booksDir}/${id}.json`;
    let action: PlannedBook['action'] = 'new';
    let result: BookFile | undefined;
    let before: string | undefined;
    let final = readside;
    let added = { annotations: readside.annotations.length, thoughts: readside.thoughts.length };
    if (await adapter.exists(mnPath)) {
      before = await adapter.read(mnPath);
      let marknest: BookFile;
      try {
        marknest = parseBookFile(before, mnPath);
      } catch {
        skipped.push({ bookId: id, name, reason: 'marknest-unreadable' });
        continue;
      }
      // Readside first: its book (where the reader is) wins; highlights and thoughts are joined, deletions kept.
      final = mergeBooks(readside, marknest);
      action = sameFile(final, marknest) ? 'same' : 'merge';
      if (action === 'merge') result = final;
      const have = new Set([...idsOf(marknest.annotations), ...idsOf(marknest.thoughts), ...goneOf(marknest)]);
      added = {
        annotations: readside.annotations.filter((a) => !have.has(a.id)).length,
        thoughts: readside.thoughts.filter((t) => !have.has(t.id)).length,
      };
    }

    // Its index entry: Readside's, with what the book file now says; no first-page picture (Marknest makes its own).
    const prev = mine.length ? next.entries[mine[0]] : undefined;
    const { thumb: _thumb, ...fromReadside } = e;
    const entry: IndexEntry = { ...fromReadside, bookId: id };
    const openedAt = later(prev?.openedAt, e.openedAt);
    if (openedAt !== undefined) entry.openedAt = openedAt;
    // Missing: under Marknest's key of a missing book always; under a vault path Readside lists, as Readside
    // says or when the file isn't there; under a vault path only Marknest has, as Marknest says.
    if (key.startsWith(ORPHAN)) entry.missing = true;
    else if (orphan) entry.missing = prev?.missing ?? !places.pathExists(key);
    else entry.missing = e.missing || !places.pathExists(key);
    const pageCount = e.summary?.pageCount ?? prev?.summary?.pageCount;
    entry.summary = { ...summarize(final), ...(pageCount !== undefined ? { pageCount } : {}) };
    if (prev?.thumb && prev.fingerprint === entry.fingerprint) entry.thumb = prev.thumb;
    let cover: PlannedBook['cover'];
    let picture: { from: string; to: string } | undefined;
    if (e.cover?.kind === 'pasted') {
      const coverFrom = `${rs.root}/covers/${id}-custom.${e.cover.ext}`;
      if (!(await adapter.exists(coverFrom))) delete entry.cover;
      else picture = { from: coverFrom, to: `${coversDirOf(places.booksDir)}/${id}-custom.${e.cover.ext}` };
    }
    if (entry.cover) {
      const recordPath = `${coversDirOf(places.booksDir)}/${id}.json`;
      const saved = (await adapter.exists(recordPath)) ? parseRecord(await adapter.read(recordPath), id) : undefined;
      const record = !sameCover(saved, entry.cover);
      if (picture && !record && (await adapter.exists(picture.to))) picture = undefined;
      if (record || picture) cover = { choice: entry.cover, record, ...(picture ? { picture } : {}) };
    }
    for (const k of mine) delete next.entries[k];
    next.entries[key] = entry;

    books.push({ bookId: id, name, from, key, action, text, readside, result, before, added, cover });
  }
  return {
    readsideRoot: rs.root,
    readsideBooksDir: rs.booksDir,
    booksDir: places.booksDir,
    books,
    skipped,
    index: next,
    indexChanged: stableJson(next) !== stableJson(current),
  };
}

/** True when an import would write nothing: every book is in Marknest already, as it is in Readside. */
export const nothingToImport = (plan: ImportPlan): boolean =>
  !plan.indexChanged && plan.books.every((b) => b.action === 'same' && !b.cover);

/**
 * Carries out a plan made with the store off: Marknest's book files (a backup first of each one that changes),
 * the chosen covers and their pasted pictures, then its index. Nothing is written in Readside's folders. A book
 * file that appeared since the plan (Obsidian Sync) is merged with, never overwritten.
 */
export async function applyImport(adapter: ImportAdapter, plan: ImportPlan, places: ImportPlaces, now: Date = new Date()): Promise<void> {
  const mine = (path: string) => {
    if (under(path, plan.readsideRoot) || under(path, plan.readsideBooksDir)) throw new Error(NOT_DATA_ERROR);
    return path;
  };
  const write = async (path: string, data: string) => {
    const tmp = mine(`${path}.tmp`);
    await adapter.write(tmp, data);
    if (await adapter.exists(mine(path))) await adapter.remove(path);
    await adapter.rename(tmp, path);
  };
  const folder = async (path: string) => {
    if (!(await adapter.exists(path))) await adapter.mkdir(mine(path));
  };
  const backups = `${places.root}/backups`;
  const backup = async (bookId: string, text: string) => {
    await folder(backups);
    const target = mine(`${backups}/${bookId}-${localDay(now)}.json`);
    // One a day, from before the day's first change, as the store keeps them.
    if (!(await adapter.exists(target))) await adapter.write(target, text);
  };
  await folder(plan.booksDir);
  for (const b of plan.books) {
    const path = `${plan.booksDir}/${b.bookId}.json`;
    if (b.action === 'new') {
      if (await adapter.exists(path)) {
        const text = await adapter.read(path);
        const merged = mergeBooks(b.readside, parseBookFile(text, path));
        await backup(b.bookId, text);
        await write(path, JSON.stringify(merged, null, 2));
      } else await write(path, b.text);
    } else if (b.action === 'merge' && b.result) {
      if (b.before !== undefined) await backup(b.bookId, b.before);
      await write(path, JSON.stringify(b.result, null, 2));
    }
    if (b.cover) {
      const covers = coversDirOf(plan.booksDir);
      await folder(mine(covers));
      const picture = b.cover.picture;
      if (picture) {
        if (await adapter.exists(mine(picture.to))) await adapter.remove(picture.to);
        await adapter.copy(picture.from, picture.to);
      }
      if (b.cover.record) await write(`${covers}/${b.bookId}.json`, recordText(b.bookId, b.cover.choice, now.toISOString()));
    }
  }
  if (plan.indexChanged) await write(`${places.root}/index.json`, JSON.stringify(plan.index, null, 2));
}

/**
 * Reads Marknest's book files and index back: every highlight and thought of Readside's must be in Marknest, or
 * deleted there, and each book listed under its key.
 */
export async function checkImport(adapter: StoreAdapter, plan: ImportPlan, places: ImportPlaces): Promise<ImportCheck> {
  const lacking: ImportCheck['lacking'] = [];
  const index = parseIndex(await adapter.read(`${places.root}/index.json`).catch(() => ''));
  for (const b of plan.books) {
    const all = [...b.readside.annotations, ...b.readside.thoughts];
    let count = all.length;
    try {
      const f = parseBookFile(await adapter.read(`${plan.booksDir}/${b.bookId}.json`), b.bookId);
      const have = new Set([...idsOf(f.annotations), ...idsOf(f.thoughts), ...goneOf(f)]);
      count = all.filter((x) => !have.has(x.id)).length;
      if (index?.entries[b.key]?.bookId !== b.bookId) count = Math.max(count, 1);
    } catch {
      count = Math.max(count, 1);
    }
    if (count) lacking.push({ name: b.name, count });
  }
  return { checked: plan.books.length, lacking };
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const things = (a: number, t: number) => `${plural(a, 'highlight')} and ${plural(t, 'thought')}`;

const REASON: Record<SkipReason, (s: Skipped) => string> = {
  'no-file': () => 'Readside lists it, but its book file isn’t there.',
  unreadable: () => 'its book file in Readside can’t be read.',
  'marknest-unreadable': () => 'Marknest’s copy of it can’t be read, so it was left as it is.',
  'other-book': () => 'Marknest has another book for this file.',
  elsewhere: (s) => `Marknest has this book for ${s.at ?? 'another file'}.`,
  twice: () => 'Readside lists it more than once; it was taken once.',
};

/** The lines about the books that are not imported. */
export function skippedLines(plan: ImportPlan): string[] {
  if (!plan.skipped.length) return [];
  return [`Not imported: ${plural(plan.skipped.length, 'book')}.`, ...plan.skipped.map((s) => `• ${s.name}: ${REASON[s.reason](s)}`)];
}

/** What the confirm dialog says before an import. */
export function planLines(plan: ImportPlan): string[] {
  const of = (action: PlannedBook['action']) => plan.books.filter((b) => b.action === action);
  const sum = (bs: PlannedBook[], k: 'annotations' | 'thoughts') => bs.reduce((n, b) => n + b.added[k], 0);
  const lines = [`Marknest copies Readside’s books into ${plan.booksDir}. Readside’s own files are only read, never changed.`];
  const added = of('new');
  if (added.length) lines.push(`New: ${plural(added.length, 'book')}, with ${things(sum(added, 'annotations'), sum(added, 'thoughts'))}.`);
  const merged = of('merge');
  if (merged.length) {
    lines.push(`Merged with the copy Marknest has: ${plural(merged.length, 'book')}, adding ${things(sum(merged, 'annotations'), sum(merged, 'thoughts'))}. Each one’s copy is kept in a backup first.`);
  }
  const same = of('same');
  if (same.length) lines.push(`Already in Marknest: ${plural(same.length, 'book')}.`);
  return [...lines, ...skippedLines(plan)];
}

/** The Notice when there is nothing to import. */
export function nothingMessage(plan: ImportPlan): string {
  const head = plan.books.length
    ? `Marknest already has every book it can take from Readside (${plural(plan.books.length, 'book')}); nothing was written.`
    : 'Marknest found no book it can take from Readside; nothing was written.';
  return [head, ...skippedLines(plan)].join('\n');
}

/** The Notice after an import. */
export function importedMessage(plan: ImportPlan, check: ImportCheck): string {
  const n = (action: PlannedBook['action']) => plan.books.filter((b) => b.action === action).length;
  const head = `Marknest imported Readside’s books into ${plan.booksDir}: ${n('new')} new, ${n('merge')} merged, ${n('same')} already there.`;
  const result = check.lacking.length
    ? `Some of Readside’s highlights or thoughts are not in Marknest: ${check.lacking.map((l) => `${l.name} (${l.count})`).join(', ')}. Readside’s files were not changed; run the import again.`
    : 'Every highlight and thought of Readside’s is in Marknest. Readside’s files were not changed.';
  return [head, result, ...skippedLines(plan)].join('\n');
}
