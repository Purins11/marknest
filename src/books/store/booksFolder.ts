// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: obsidian/src/store/booksFolder.ts.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: the log name.
// Fork: the books folder (one `<bookId>.json` per book) can live in a vault folder, so Obsidian Sync carries
// it (Settings → Data folder). The index, backups, covers and translation stay in the plugin's own folder:
// they belong to one device. Moving the books is copy → check → switch, and the folder they came from is
// never changed.
import { MarginError } from './errors';
import type { StoreAdapter } from './types';

/** What a move needs beyond the store's calls; `rmdir` tidies a copy that failed its check. */
export interface MoveAdapter extends StoreAdapter {
  rmdir?(path: string, recursive: boolean): Promise<void>;
}

/** What a move copied and checked. */
export interface BooksMoved {
  from: string;
  to: string;
  /** Book files (`<bookId>.json` that read as a book). */
  books: number;
  annotations: number;
  thoughts: number;
  /** Every file copied: the book files, and anything kept beside them (a kept-aside copy, an interrupted write). */
  files: number;
  /** Where a non-empty folder that was already at `to` was kept (renamed), or null. */
  setAside: string | null;
}

/** The books folder for a data folder: `<folder>/books`, or the plugin's own `<root>/books` for ''. */
export const booksDirOf = (root: string, dataFolder: string): string => `${dataFolder || root}/books`;

const base = (path: string) => path.slice(path.lastIndexOf('/') + 1);
const parentOf = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');
export const under = (path: string, folder: string) => path === folder || path.startsWith(`${folder}/`);

/** A book file's highlight and thought counts, or null when it doesn't read as one (it is still copied). */
function counts(text: string): { annotations: number; thoughts: number } | null {
  try {
    const v = JSON.parse(text) as { version?: unknown; book?: unknown; annotations?: unknown; thoughts?: unknown } | null;
    if (v?.version !== 1 || !v.book || !Array.isArray(v.annotations) || !Array.isArray(v.thoughts)) return null;
    return { annotations: v.annotations.length, thoughts: v.thoughts.length };
  } catch {
    return null;
  }
}

async function freePath(adapter: StoreAdapter, wanted: string): Promise<string> {
  let path = wanted;
  for (let n = 2; await adapter.exists(path); n++) path = `${wanted}-${n}`;
  return path;
}

/** Every file of `dir` (not its subfolders) is there with exactly the text read from the source. */
async function check(adapter: StoreAdapter, dir: string, texts: Map<string, string>): Promise<void> {
  const names = (await adapter.list(dir)).files.map(base).sort();
  const wanted = [...texts.keys()].sort();
  if (names.length !== wanted.length || names.some((n, i) => n !== wanted[i])) {
    throw new MarginError(`the copy in ${dir} has ${names.length} files, not ${wanted.length}`);
  }
  for (const [name, text] of texts) {
    if ((await adapter.read(`${dir}/${name}`)) !== text) throw new MarginError(`${dir}/${name} differs from the original`);
  }
}

/**
 * Copies every file of `from` (the books folder in use) into `to`, then checks the copy. The copy is made
 * in a folder beside `to` and checked there, then renamed into place and checked again; a folder already
 * at `to` with anything in it is kept, renamed to `<to>.before-<stamp>`. `from` is only read. A failure
 * leaves `from` as it was and removes the copy (never anything else), and the caller keeps using `from`.
 */
export async function copyBooksFolder(adapter: MoveAdapter, from: string, to: string, stamp: string): Promise<BooksMoved> {
  if (under(to, from) || under(from, to)) throw new MarginError(`${to} and ${from} can't be inside each other`);
  // Read once: these texts are what is copied and what both checks compare with.
  const texts = new Map<string, string>();
  if (await adapter.exists(from)) {
    for (const f of (await adapter.list(from)).files) texts.set(base(f), await adapter.read(f));
  }
  let books = 0;
  let annotations = 0;
  let thoughts = 0;
  for (const [name, text] of texts) {
    if (!name.endsWith('.json')) continue;
    const c = counts(text);
    if (!c) continue;
    books++;
    annotations += c.annotations;
    thoughts += c.thoughts;
  }
  const parent = parentOf(to);
  if (parent && !(await adapter.exists(parent))) await adapter.mkdir(parent);
  const staging = await freePath(adapter, `${to}.copying-${stamp}`);
  let placed = false;
  try {
    await adapter.mkdir(staging);
    for (const [name, text] of texts) await adapter.write(`${staging}/${name}`, text);
    await check(adapter, staging, texts);
    let setAside: string | null = null;
    if (await adapter.exists(to)) {
      const there = await adapter.list(to);
      if (there.files.length === 0 && there.folders.length === 0 && adapter.rmdir) await adapter.rmdir(to, false);
      else {
        setAside = await freePath(adapter, `${to}.before-${stamp}`);
        await adapter.rename(to, setAside);
      }
    }
    await adapter.rename(staging, to);
    placed = true;
    await check(adapter, to, texts);
    return { from, to, books, annotations, thoughts, files: texts.size, setAside };
  } catch (e) {
    // Only the copy goes; once in place it stays (unused) for the next move to keep aside.
    if (!placed && adapter.rmdir && (await adapter.exists(staging).catch(() => false))) {
      await adapter.rmdir(staging, true).catch((err) => console.warn(`marknest: could not remove the copy ${staging}`, err));
    }
    throw e;
  }
}
