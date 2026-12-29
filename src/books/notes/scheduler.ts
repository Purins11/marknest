// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: obsidian/src/mirror/scheduler.ts.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: the names (NOTE_DELAY_MS, NoteScheduler), and a change synced from another device waits
// longer (NOTE_SYNCED_DELAY_MS) without putting off a write that a change made here is waiting for; timers are the window's (window.setTimeout and the like).
/** A change made here: the book's note is written this long after the last one. */
export const NOTE_DELAY_MS = 1500;
/**
 * A change synced from another device. That device writes the same note from the same change, and its note
 * usually arrives through the sync first; this one then finds it already up to date and writes nothing.
 */
export const NOTE_SYNCED_DELAY_MS = 10_000;

/** Debounces book-note writes per book; runs for one book never overlap. */
export class NoteScheduler {
  private readonly run: (bookId: string, synced: boolean) => Promise<void>;
  /** The waits (NOTE_DELAY_MS, NOTE_SYNCED_DELAY_MS); tests shorten them. */
  delayMs: number;
  syncedDelayMs: number;
  private timers = new Map<string, { timer: number; synced: boolean }>();
  private running = new Map<string, Promise<void>>();

  /** `run(bookId, synced)`: `synced` when only changes from another device were waiting. */
  constructor(run: (bookId: string, synced: boolean) => Promise<void>, delayMs = NOTE_DELAY_MS, syncedDelayMs = NOTE_SYNCED_DELAY_MS) {
    this.run = run;
    this.delayMs = delayMs;
    this.syncedDelayMs = syncedDelayMs;
  }

  /**
   * A change to the book: write its note `delayMs` after the last one. `synced`: the change came from
   * another device, so `syncedDelayMs` after it; a write already waiting for a change made here is left as
   * it is (it writes the book as it is then, the synced change included).
   */
  touch(bookId: string, synced = false): void {
    const t = this.timers.get(bookId);
    if (synced && t && !t.synced) return;
    if (t) window.clearTimeout(t.timer);
    const timer = window.setTimeout(() => void this.flush(bookId), synced ? this.syncedDelayMs : this.delayMs);
    this.timers.set(bookId, { timer, synced });
  }

  /** A change to the book is waiting for its note, or the note is being written. */
  isPending(bookId: string): boolean {
    return this.timers.has(bookId) || this.running.has(bookId);
  }

  /** Writes the book's note now (view close), whether or not a change is pending. */
  flush(bookId: string): Promise<void> {
    const t = this.timers.get(bookId);
    if (t) window.clearTimeout(t.timer);
    this.timers.delete(bookId);
    const synced = t?.synced ?? false;
    const next = (this.running.get(bookId) ?? Promise.resolve())
      .then(() => this.run(bookId, synced))
      .catch((e) => console.error(`marknest: could not write the book note for ${bookId}`, e));
    this.running.set(bookId, next);
    void next.then(() => {
      if (this.running.get(bookId) === next) this.running.delete(bookId);
    });
    return next;
  }

  /** Writes every pending note now and waits for writes in flight (plugin unload). */
  async flushAll(): Promise<void> {
    const pending = [...this.timers.keys()];
    await Promise.all([...pending.map((id) => this.flush(id)), ...this.running.values()]);
  }

  /** Cancels the pending writes; writes in flight finish. */
  dispose(): void {
    for (const t of this.timers.values()) window.clearTimeout(t.timer);
    this.timers.clear();
  }

  /** Waits for the writes in flight (after dispose: nothing new starts). */
  async settled(): Promise<void> {
    await Promise.all([...this.running.values()]);
  }
}
