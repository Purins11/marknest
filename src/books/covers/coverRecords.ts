// The covers chosen on the shelf, kept where every device has them: one small file a book in the book data
// folder's covers/ (`<bookId>.json`), beside the pictures pasted as covers (`<bookId>-custom.<ext>`). Obsidian Sync
// and git carry that folder as they carry the book files. Each device's index keeps its own copy of the choice
// (IndexEntry.cover), which the shelf reads: a choice made here is saved to both (covers.ts choose), and a record
// that arrives from another device is copied into the index (covers.ts adopt). The first-page thumbnails are not
// here: each device makes its own.
// Marknest's own: Readside keeps the choice in its index and the pictures in its plugin folder, on one device.
import { validCover } from '../store/bookStore';
import type { CoverChoice } from '../store/types';

/** The format of a record; a record of another version is not read. */
export const RECORD_VERSION = 1;

/** The folder of the choices and pasted pictures for the books folder `<data folder>/books`: `<data folder>/covers`. */
export const coversDirOf = (booksDir: string): string => `${booksDir.slice(0, booksDir.lastIndexOf('/'))}/covers`;

/** The adapter calls the records need; Obsidian's `app.vault.adapter` satisfies it. */
export interface RecordAdapter {
  exists(path: string): Promise<boolean>;
  read(path: string): Promise<string>;
  write(path: string, data: string): Promise<void>;
  remove(path: string): Promise<void>;
  rename(path: string, newPath: string): Promise<void>;
  mkdir(path: string): Promise<void>;
}

/** What a record holds: the book, its choice (null: automatic) and when it was made. */
export function recordText(bookId: string, cover: CoverChoice | null, at: string): string {
  return `${JSON.stringify({ version: RECORD_VERSION, bookId, cover, at }, null, 2)}\n`;
}

/** The choice a record holds (null: automatic), or undefined when the text is not a record of this book. */
export function parseRecord(text: string, bookId: string): CoverChoice | null | undefined {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!v || typeof v !== 'object') return undefined;
  const r = v as { version?: unknown; bookId?: unknown; cover?: unknown };
  if (r.version !== RECORD_VERSION || r.bookId !== bookId) return undefined;
  if (r.cover === null) return null;
  return validCover(r.cover) ?? undefined;
}

/** Whether two choices are the same (null and undefined: automatic). */
export function sameCover(a: CoverChoice | null | undefined, b: CoverChoice | null | undefined): boolean {
  if (!a || !b) return !a && !b;
  if (a.kind !== b.kind) return false;
  if (a.kind === 'vault' && b.kind === 'vault') return a.path === b.path;
  if (a.kind === 'pasted' && b.kind === 'pasted') return a.ext === b.ext && a.at === b.at;
  return true;
}

/** A book id as a file name: what the store writes (`<bookId>.json`), nothing that leaves the folder. */
const BOOK_ID = /^[\w-]+$/;

export class CoverRecords {
  /** `booksDir`: the books folder in use (`<data folder>/books`), which a move of the data folder changes. */
  constructor(
    private readonly adapter: RecordAdapter,
    private readonly booksDir: () => string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  get dir(): string {
    return coversDirOf(this.booksDir());
  }

  path(bookId: string): string {
    return `${this.dir}/${bookId}.json`;
  }

  /** The book of the record at `path`, or null when `path` is not a record in the folder. */
  idOf(path: string): string | null {
    const dir = `${this.dir}/`;
    if (!path.startsWith(dir) || !path.endsWith('.json')) return null;
    const id = path.slice(dir.length, -'.json'.length);
    return BOOK_ID.test(id) ? id : null;
  }

  /** True when `path` is in the folder (a record, a pasted picture, a write cut short). */
  holds(path: string): boolean {
    return path.startsWith(`${this.dir}/`);
  }

  /** The book's saved choice (null: automatic), or undefined when it has no record, or one that can't be read. */
  async read(bookId: string): Promise<CoverChoice | null | undefined> {
    const path = this.path(bookId);
    try {
      if (!(await this.adapter.exists(path))) return undefined;
      return parseRecord(await this.adapter.read(path), bookId);
    } catch {
      return undefined;
    }
  }

  /** Saves the book's choice (null: automatic), as the store writes: tmp → remove → rename. */
  async save(bookId: string, cover: CoverChoice | null): Promise<void> {
    if (!BOOK_ID.test(bookId)) throw new Error(`not a book id: ${bookId}`);
    const { adapter } = this;
    const dir = this.dir;
    const path = this.path(bookId);
    const tmp = `${path}.tmp`;
    if (!(await adapter.exists(dir))) await adapter.mkdir(dir);
    await adapter.write(tmp, recordText(bookId, cover, this.now().toISOString()));
    if (await adapter.exists(path)) await adapter.remove(path);
    await adapter.rename(tmp, path);
  }
}

/** What copyCoverFolder needs: the records' calls, and listing and copying files. */
export interface CopyAdapter {
  exists(path: string): Promise<boolean>;
  mkdir(path: string): Promise<void>;
  list(path: string): Promise<{ files: string[]; folders: string[] }>;
  copy(path: string, newPath: string): Promise<void>;
}

/**
 * The data folder moved: its covers/ (choices and pasted pictures) is copied to the new one, file by file. A file
 * already there is left as it is; the folder it came from is not changed. Returns how many files were copied.
 */
export async function copyCoverFolder(adapter: CopyAdapter, fromDir: string, toDir: string): Promise<number> {
  if (fromDir === toDir || !(await adapter.exists(fromDir))) return 0;
  const files = (await adapter.list(fromDir)).files.filter((f) => !f.endsWith('.tmp'));
  if (files.length === 0) return 0;
  if (!(await adapter.exists(toDir))) await adapter.mkdir(toDir);
  let copied = 0;
  for (const f of files) {
    const to = `${toDir}/${f.slice(f.lastIndexOf('/') + 1)}`;
    if (await adapter.exists(to)) continue;
    await adapter.copy(f, to);
    copied++;
  }
  return copied;
}
