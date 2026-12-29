// The notes hub's Inbox marks ("Done, nothing to add"), kept where every device has them: one small file a book in
// the book data folder's hub/ (`<bookId>.json`), beside the folder of chosen covers. Obsidian Sync and git carry it
// as they carry the book files. Each mark keeps when it was made, so two devices' files merge by taking the newer
// mark of each highlight: a mark made here and one that arrives from another device both stay.
// Marknest's own: Readside keeps the marks in its settings (hubInboxDone), on one device; they are not imported.
import type { RecordAdapter } from '../covers/coverRecords';

/** The format of a file; a file of another version is not read. */
export const MARKS_VERSION = 1;

/** The folder of the marks for the books folder `<data folder>/books`: `<data folder>/hub`. */
export const hubDirOf = (booksDir: string): string => `${booksDir.slice(0, booksDir.lastIndexOf('/'))}/hub`;

/** One highlight's mark: done or not, and when that was said. */
export interface InboxMark {
  done: boolean;
  at: string;
}

type Marks = Map<string, InboxMark>;

/** What a book's file holds. */
export function marksText(bookId: string, marks: ReadonlyMap<string, InboxMark>): string {
  const out: Record<string, InboxMark> = {};
  for (const id of [...marks.keys()].sort()) out[id] = marks.get(id)!;
  return `${JSON.stringify({ version: MARKS_VERSION, bookId, marks: out }, null, 2)}\n`;
}

const MARK_ID = /^[\w-]+$/;

/** The marks a file holds, or undefined when the text is not a marks file of this book. */
export function parseMarks(text: string, bookId: string): Marks | undefined {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!v || typeof v !== 'object') return undefined;
  const r = v as { version?: unknown; bookId?: unknown; marks?: unknown };
  if (r.version !== MARKS_VERSION || r.bookId !== bookId || !r.marks || typeof r.marks !== 'object') return undefined;
  const out: Marks = new Map();
  for (const [id, m] of Object.entries(r.marks as Record<string, unknown>)) {
    const mark = m as { done?: unknown; at?: unknown } | null;
    if (!MARK_ID.test(id) || !mark || typeof mark.done !== 'boolean' || typeof mark.at !== 'string') continue;
    out.set(id, { done: mark.done, at: mark.at });
  }
  return out;
}

/** `into` takes every mark of `from` that is newer than its own; true when anything changed. */
export function mergeMarks(into: Marks, from: ReadonlyMap<string, InboxMark>): boolean {
  let changed = false;
  for (const [id, m] of from) {
    const mine = into.get(id);
    if (mine && mine.at >= m.at) continue;
    into.set(id, m);
    changed = true;
  }
  return changed;
}

/** A book id as a file name: what the store writes (`<bookId>.json`), nothing that leaves the folder. */
const BOOK_ID = /^[\w-]+$/;

/** The adapter calls the marks need: the records' calls and listing a folder. */
export interface MarksAdapter extends RecordAdapter {
  list(path: string): Promise<{ files: string[]; folders: string[] }>;
}

export class InboxMarks {
  private readonly books = new Map<string, Marks>();
  /** Each book's writes, one after another. */
  private readonly writing = new Map<string, Promise<void>>();
  private readonly listeners = new Set<() => void>();

  /** `booksDir`: the books folder in use (`<data folder>/books`), which a move of the data folder changes. */
  constructor(
    private readonly adapter: MarksAdapter,
    private readonly booksDir: () => string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  get dir(): string {
    return hubDirOf(this.booksDir());
  }

  path(bookId: string): string {
    return `${this.dir}/${bookId}.json`;
  }

  /** The book of the file at `path`, or null when `path` is not a marks file in the folder. */
  idOf(path: string): string | null {
    const dir = `${this.dir}/`;
    if (!path.startsWith(dir) || !path.endsWith('.json')) return null;
    const id = path.slice(dir.length, -'.json'.length);
    return BOOK_ID.test(id) ? id : null;
  }

  /** Every highlight marked done. */
  doneIds(): string[] {
    const out: string[] = [];
    for (const marks of this.books.values()) for (const [id, m] of marks) if (m.done) out.push(id);
    return out;
  }

  /** Called when marks change here or arrive; returns the unsubscribe. */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Reads every book's file in the folder (the books' load). */
  async load(): Promise<void> {
    const dir = this.dir;
    if (!(await this.adapter.exists(dir))) return;
    let changed = false;
    for (const f of (await this.adapter.list(dir)).files) {
      const id = this.idOf(f);
      if (id && (await this.readFile(id))) changed = true;
    }
    if (changed) this.emit();
  }

  /** A book's file changed (another device's marks): the newer marks are taken. */
  async arrived(bookId: string): Promise<void> {
    if (await this.readFile(bookId)) this.emit();
  }

  /** Marks a highlight done (or not) here, then saves the book's file, merged with what is in it now. */
  mark(bookId: string, noteId: string, done: boolean): Promise<void> {
    if (!BOOK_ID.test(bookId)) return Promise.reject(new Error(`not a book id: ${bookId}`));
    if (!MARK_ID.test(noteId)) return Promise.reject(new Error(`not a highlight id: ${noteId}`));
    const marks = this.marksOf(bookId);
    marks.set(noteId, { done, at: this.now().toISOString() });
    this.emit();
    const run = (this.writing.get(bookId) ?? Promise.resolve()).then(() => this.save(bookId));
    const tail = run.catch(() => {});
    this.writing.set(bookId, tail);
    void tail.then(() => {
      if (this.writing.get(bookId) === tail) this.writing.delete(bookId);
    });
    return run;
  }

  private marksOf(bookId: string): Marks {
    let marks = this.books.get(bookId);
    if (!marks) {
      marks = new Map();
      this.books.set(bookId, marks);
    }
    return marks;
  }

  /** The book's file merged into memory; true when anything changed. */
  private async readFile(bookId: string): Promise<boolean> {
    const path = this.path(bookId);
    try {
      if (!(await this.adapter.exists(path))) return false;
      const marks = parseMarks(await this.adapter.read(path), bookId);
      return marks ? mergeMarks(this.marksOf(bookId), marks) : false;
    } catch {
      return false;
    }
  }

  /** As the store writes: tmp → remove → rename, with the file's newer marks taken first. */
  private async save(bookId: string): Promise<void> {
    const { adapter } = this;
    const dir = this.dir;
    const path = this.path(bookId);
    const tmp = `${path}.tmp`;
    if (await this.readFile(bookId)) this.emit();
    if (!(await adapter.exists(dir))) await adapter.mkdir(dir);
    await adapter.write(tmp, marksText(bookId, this.marksOf(bookId)));
    if (await adapter.exists(path)) await adapter.remove(path);
    await adapter.rename(tmp, path);
  }

  private emit(): void {
    for (const l of [...this.listeners]) {
      try {
        l();
      } catch (e) {
        console.error('marknest: an Inbox listener failed', e);
      }
    }
  }
}
