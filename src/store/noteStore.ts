import { mayNeedRepair, parseNote, pruneTombstones, sameRecords, writeNote } from './format';
import { mergeRecords } from './merge';
import type { StoredRecord } from './types';

/** How the store reaches the vault (Obsidian's in the plugin, a fake in tests). */
export interface NoteIO {
  read(path: string): Promise<string>;
  /** Reads the note, hands its text to `fn` and writes what `fn` returns (unless it is the same text). */
  process(path: string, fn: (text: string) => string): Promise<void>;
  /** Tells the person something (Obsidian's Notice). */
  notice(message: string): void;
  now(): Date;
}

interface NoteState {
  /** The records as last read from the note. */
  disk: StoredRecord[];
  /** Changes made here and not written yet, by id. */
  pending: Map<string, StoredRecord>;
  loaded: Promise<void> | null;
  timer: ReturnType<typeof setTimeout> | null;
  writing: Promise<void> | null;
  /** A git conflict that holds the note's own text was found: nothing is written until it's gone. */
  blocked: boolean;
  listeners: Set<() => void>;
}

/** How long changes wait before they're written, so a burst of them is one write. */
export const WRITE_DELAY_MS = 250;

/**
 * Each note's records, shared by every view of the note. Changes are kept here and written to the note's
 * block shortly after; a write first reads the note again and merges what is there (another device's
 * changes, brought by git), so nothing either side did is lost. When the note changes on disk the records
 * are read again and the views are told.
 */
export class NoteStore {
  private notes = new Map<string, NoteState>();

  constructor(private io: NoteIO) {}

  private state(path: string): NoteState {
    let s = this.notes.get(path);
    if (!s) {
      s = { disk: [], pending: new Map(), loaded: null, timer: null, writing: null, blocked: false, listeners: new Set() };
      this.notes.set(path, s);
    }
    return s;
  }

  /** The note's records: what the note holds, with this device's unwritten changes on top. */
  records(path: string): StoredRecord[] {
    const s = this.notes.get(path);
    if (!s) return [];
    return mergeRecords(s.disk, [...s.pending.values()]);
  }

  /** Calls `fn` whenever the note's records change. Returns the unsubscribe. */
  subscribe(path: string, fn: () => void): () => void {
    const s = this.state(path);
    s.listeners.add(fn);
    return () => s.listeners.delete(fn);
  }

  private emit(path: string): void {
    for (const fn of [...(this.notes.get(path)?.listeners ?? [])]) fn();
  }

  /** Reads the note (once; later calls wait for the same read). */
  load(path: string): Promise<void> {
    const s = this.state(path);
    if (!s.loaded) s.loaded = this.reload(path);
    return s.loaded;
  }

  /** Reads the note again (it changed on disk). A block left untidy by a git conflict is rewritten clean. */
  async reload(path: string): Promise<void> {
    const s = this.state(path);
    let text: string;
    try {
      text = await this.io.read(path);
    } catch {
      return;
    }
    const parsed = parseNote(text);
    const wasBlocked = s.blocked;
    s.blocked = parsed.blocked !== null;
    const changed = !sameRecords(s.disk, parsed.records);
    s.disk = parsed.records;
    if (changed) this.emit(path);
    if (s.blocked && !wasBlocked) this.io.notice(`Marknest: ${parsed.blocked}`);
    if (!s.blocked && (parsed.untidy || (wasBlocked && s.pending.size > 0))) this.schedule(path);
  }

  /**
   * Repairs a note git left with conflict markers in its block (when every conflict there is the block's):
   * read, merged, written clean. True when it was repaired (or is being written).
   */
  async repair(path: string): Promise<boolean> {
    let text: string;
    try {
      text = await this.io.read(path);
    } catch {
      return false;
    }
    if (!mayNeedRepair(text)) return false;
    const parsed = parseNote(text);
    if (parsed.blocked || !parsed.untidy) return false;
    await this.reload(path);
    await this.flush(path);
    return true;
  }

  /** Puts a record (new or changed) and writes it soon. */
  put(path: string, ...records: StoredRecord[]): void {
    const s = this.state(path);
    for (const r of records) s.pending.set(r.id, r);
    this.emit(path);
    this.schedule(path);
  }

  private schedule(path: string): void {
    const s = this.state(path);
    if (s.timer) clearTimeout(s.timer);
    s.timer = setTimeout(() => {
      s.timer = null;
      void this.flush(path);
    }, WRITE_DELAY_MS);
  }

  /** Writes the note's block now (merged with what the note holds). */
  async flush(path: string): Promise<void> {
    const s = this.state(path);
    if (s.timer) {
      clearTimeout(s.timer);
      s.timer = null;
    }
    while (s.writing) await s.writing;
    const sent = new Map(s.pending);
    // Set inside process's callback (a plain object, so the checks below read what it set).
    const out: { written: StoredRecord[] | null; blockedBy: string | null } = { written: null, blockedBy: null };
    s.writing = this.io
      .process(path, (text) => {
        const parsed = parseNote(text);
        if (parsed.blocked) {
          out.blockedBy = parsed.blocked;
          return text;
        }
        const merged = pruneTombstones(mergeRecords(parsed.records, [...sent.values()]), this.io.now());
        out.written = merged;
        if (!parsed.untidy && sameRecords(merged, parsed.records)) return text;
        return writeNote(parsed, merged);
      })
      .catch((e: unknown) => {
        this.io.notice(`Marknest couldn't save the highlights: ${e instanceof Error ? e.message : String(e)}`);
      })
      .finally(() => {
        s.writing = null;
      });
    await s.writing;
    const { written, blockedBy } = out;
    if (blockedBy) {
      if (!s.blocked) this.io.notice(`Marknest: ${blockedBy}`);
      s.blocked = true;
      return;
    }
    if (!written) return;
    s.blocked = false;
    // What was sent is in the note now; a change made meanwhile stays pending (and is written next).
    for (const [id, r] of sent) if (s.pending.get(id) === r) s.pending.delete(id);
    const changed = !sameRecords(s.disk, written);
    s.disk = written;
    if (changed) this.emit(path);
  }

  /** The note was renamed: its records follow it. */
  rename(from: string, to: string): void {
    const s = this.notes.get(from);
    if (!s) return;
    this.notes.delete(from);
    this.notes.set(to, s);
  }

  /** Writes everything still pending (on unload). */
  async flushAll(): Promise<void> {
    await Promise.all([...this.notes.entries()].filter(([, s]) => s.pending.size > 0 || s.timer).map(([p]) => this.flush(p)));
  }
}
