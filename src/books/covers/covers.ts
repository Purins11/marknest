// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: obsidian/src/covers/covers.ts.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: the thumbnails in Marknest's plugin folder; a choice is saved to the book data folder too
// (CoverChoices, coverRecords.ts), where pasted pictures go, so that every device shows it; a pasted picture is
// shown as a vault image, and the cover is automatic while it isn't there; another device's choice is taken
// (adopt), a cover chosen from a moved image follows it (moved), changed images redraw the cards (imagesChanged);
// the sweep leaves the data folder's pictures alone; pasted pictures can be written through the vault (pictures);
// the log names; timers are the window's (window.setTimeout and the like).
import type { ShelfEntry } from '../store/bookStore';
import { under } from '../store/booksFolder';
import { sameCover } from './coverRecords';
import { isZip } from './epubCover';
import type { CoverChoice, CoverExt, IndexEntry } from '../store/types';

/** How long after a request a thumbnail job starts: the book's own open (or the shelf's first paint) goes first. */
export const COVER_DELAY_MS = 1500;
/** The largest pasted image taken as a cover. */
/** The pause between two queued thumbnail jobs, so a big shelf never hogs the main thread. */
export const JOB_GAP_MS = 50;
/** A `.tmp` younger than this may belong to a write in flight: the sweep leaves it. */
export const TMP_GRACE_MS = 60_000;
export const MAX_PASTED_BYTES = 10 * 1024 * 1024;

/** The adapter calls covers need; Obsidian's `app.vault.adapter` satisfies it. */
export interface CoverAdapter {
  exists(path: string): Promise<boolean>;
  writeBinary(path: string, data: ArrayBuffer): Promise<void>;
  remove(path: string): Promise<void>;
  rename(path: string, newPath: string): Promise<void>;
  mkdir(path: string): Promise<void>;
  list(path: string): Promise<{ files: string[]; folders: string[] }>;
  getResourcePath(path: string): string;
  stat(path: string): Promise<{ mtime: number } | null>;
}

/** The index calls covers need (BookStore satisfies it). */
export interface CoverIndex {
  entryOf(bookId: string): (IndexEntry & { path: string }) | null;
  bookIds(): Set<string>;
  setCover(bookId: string, cover: CoverChoice | null): Promise<void>;
  setThumb(bookId: string, fp: string): Promise<void>;
}

/**
 * Where the chosen covers are kept for every device, and how a choice is saved there (CoverRecords satisfies it).
 * Marknest: the index is the device's own, so a choice only in it would not reach the user's other devices.
 */
export interface CoverChoices {
  /** The folder of the choices and the pasted pictures: `<book data folder>/covers`. */
  readonly dir: string;
  save(bookId: string, cover: CoverChoice | null): Promise<void>;
}

export interface CoverDeps {
  adapter: CoverAdapter;
  /** Marknest's plugin folder (`<configDir>/plugins/marknest`): the first-page thumbnails, which belong to this device. */
  root: string;
  index: CoverIndex;
  /** The choices, in the book data folder. */
  records: CoverChoices;
  /** Resolves once the store and pdf.js are ready (a job waits for it; a rejection skips the job). */
  ready: () => Promise<void>;
  readBytes: (path: string) => Promise<ArrayBuffer>;
  /** Page 1 as WebP bytes, or null when it can't be drawn. */
  render: (bytes: ArrayBuffer) => Promise<ArrayBuffer | null>;
  /** The cover image of an EPUB (a zip) as WebP bytes, or null. Without it an EPUB goes to `render`. */
  renderEpub?: (bytes: ArrayBuffer) => Promise<ArrayBuffer | null>;
  /**
   * Marknest: writes and removes a pasted picture through Obsidian's vault, so that the vault (and Obsidian Sync)
   * knows it at once, on a phone too. Absent: through the adapter, as the fork does (a temp file, then a rename).
   */
  pictures?: {
    write(path: string, data: ArrayBuffer): Promise<void>;
    remove(path: string): Promise<void>;
  };
  /** The resource URL of a vault image, or null when there is no such image (deleted, not synced yet, or not an image). */
  vaultImage: (path: string) => string | null;
  delayMs?: number;
  /** The pause between two queued thumbnail jobs (default JOB_GAP_MS). */
  gapMs?: number;
}

/** What a shelf card draws: an image, or the colour tile (`src` null). */
export interface CoverView {
  src: string | null;
  /** The automatic thumbnail is wanted and not made yet: the card asks for it. */
  wantsThumb: boolean;
}

const THUMB_FILE = /^(.+)\.webp$/;
const withQuery = (url: string, v: string) => `${url}${url.includes('?') ? '&' : '?'}v=${encodeURIComponent(v)}`;

/**
 * Book covers: first-page thumbnails rendered in the background, one at a time, into the plugin folder's
 * `covers/<bookId>.webp` (each device makes its own); pasted images in the book data folder's
 * `covers/<bookId>-custom.<ext>`, beside the choices; and what each shelf card shows.
 */
export class CoverManager {
  private readonly deps: CoverDeps;
  private readonly delayMs: number;
  private readonly gapMs: number;
  private queue: string[] = [];
  private queued = new Set<string>();
  private running: Promise<void> | null = null;
  private timer: number | null = null;
  /** `bookId fingerprint` pairs whose page 1 could not be drawn this session: not tried again. */
  private failed = new Set<string>();
  /** Book id → how many times its thumbnail was rewritten this session (so a rewritten file is not shown from cache). */
  private written = new Map<string, number>();
  /** `null`: images changed somewhere (every card may look again). */
  private listeners = new Set<(bookId: string | null) => void>();
  private disposed = false;

  constructor(deps: CoverDeps) {
    this.deps = deps;
    this.delayMs = deps.delayMs ?? COVER_DELAY_MS;
    this.gapMs = deps.gapMs ?? JOB_GAP_MS;
  }

  /** The thumbnails' folder (this device's). */
  get dir(): string {
    return `${this.deps.root}/covers`;
  }
  thumbPath(bookId: string): string {
    return `${this.dir}/${bookId}.webp`;
  }
  /** A pasted picture's vault path, in the book data folder. */
  pastedPath(bookId: string, ext: CoverExt): string {
    return `${this.deps.records.dir}/${bookId}-custom.${ext}`;
  }

  /** Tells `listener` when a book's cover changed (null: images changed, any card may); returns the unsubscribe. */
  onChange(listener: (bookId: string | null) => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  /** What the shelf card of `entry` shows (its cover choice and thumbnail record come from the index). */
  view(entry: Pick<ShelfEntry, 'bookId' | 'missing'>): CoverView {
    const found = this.deps.index.entryOf(entry.bookId);
    if (!found) return { src: null, wantsThumb: false };
    const e = { bookId: entry.bookId, missing: entry.missing, fingerprint: found.fingerprint, thumb: found.thumb ?? null };
    const c = found.cover;
    if (c?.kind === 'tile') return { src: null, wantsThumb: false };
    if (c?.kind === 'vault') {
      const src = this.deps.vaultImage(c.path);
      if (src) return { src, wantsThumb: false };
      // The image is gone (deleted while Margin wasn't watching): automatic until the user chooses again.
    }
    if (c?.kind === 'pasted') {
      const src = this.deps.vaultImage(this.pastedPath(e.bookId, c.ext));
      if (src) return { src, wantsThumb: false };
      // Not here yet (pasted on another device, and Obsidian Sync hasn't brought it) or gone: automatic meanwhile.
    }
    if (e.thumb !== null && e.thumb === e.fingerprint) {
      const v = `${e.thumb.slice(-8)}-${this.written.get(e.bookId) ?? 0}`;
      return { src: withQuery(this.deps.adapter.getResourcePath(this.thumbPath(e.bookId)), v), wantsThumb: false };
    }
    const wantsThumb = !e.missing && !this.failed.has(`${e.bookId} ${e.fingerprint}`);
    return { src: null, wantsThumb };
  }

  /**
   * Asks for the book's first-page thumbnail. In the background: the job starts COVER_DELAY_MS later, one
   * book at a time, and is skipped when the thumbnail on disk is from the book's current content.
   */
  request(bookId: string): void {
    if (this.disposed || this.queued.has(bookId)) return;
    this.queued.add(bookId);
    this.queue.push(bookId);
    this.kick();
  }

  /** Resolves once every requested job has run (tests; and nothing else waits on covers). */
  async idle(): Promise<void> {
    while (this.running || this.timer !== null) {
      if (this.running) await this.running;
      else await new Promise((r) => window.setTimeout(r, this.delayMs + 1));
    }
  }

  private kick(): void {
    if (this.running || this.timer !== null || this.queue.length === 0 || this.disposed) return;
    this.timer = window.setTimeout(() => {
      this.timer = null;
      this.running = this.drain().finally(() => {
        this.running = null;
        this.kick();
      });
    }, this.delayMs);
  }

  private async drain(): Promise<void> {
    while (this.queue.length && !this.disposed) {
      const bookId = this.queue.shift()!;
      try {
        await this.generate(bookId);
      } catch (e) {
        console.debug(`marknest: no cover for ${bookId}`, e);
      } finally {
        this.queued.delete(bookId);
      }
      if (this.queue.length && !this.disposed) await new Promise((r) => window.setTimeout(r, this.gapMs));
    }
  }

  private async generate(bookId: string): Promise<void> {
    await this.deps.ready();
    const e = this.deps.index.entryOf(bookId);
    if (!e || e.missing || this.disposed) return;
    // A tile, or a pasted or vault image that is there, shows no thumbnail: none is made.
    const c = e.cover;
    if (c?.kind === 'tile') return;
    if (c?.kind === 'pasted' && this.deps.vaultImage(this.pastedPath(bookId, c.ext)) !== null) return;
    if (c?.kind === 'vault' && this.deps.vaultImage(c.path) !== null) return;
    const fp = e.fingerprint;
    const key = `${bookId} ${fp}`;
    if (this.failed.has(key)) return;
    const path = this.thumbPath(bookId);
    if (e.thumb === fp && (await this.deps.adapter.exists(path))) return;
    let webp: ArrayBuffer | null = null;
    try {
      const bytes = await this.deps.readBytes(e.path);
      webp = await (this.deps.renderEpub && isZip(bytes) ? this.deps.renderEpub : this.deps.render)(bytes);
    } catch {
      webp = null;
    }
    if (!webp) {
      // The colour tile stays; not tried again this session for this content.
      this.failed.add(key);
      this.emit(bookId);
      return;
    }
    if (this.disposed) return;
    // A write that fails (the rename, say) is not remembered as failed: the next request tries again.
    await this.write(path, webp);
    this.written.set(bookId, (this.written.get(bookId) ?? 0) + 1);
    await this.deps.index.setThumb(bookId, fp);
    this.emit(bookId);
  }

  /**
   * The user's choice from the card menu. A pasted image no longer chosen is removed. `install` puts a new
   * file in place once the index took the choice; then the choice is saved for the other devices. If either
   * fails the choice is put back.
   */
  async choose(bookId: string, cover: CoverChoice | null, install?: () => Promise<void>): Promise<void> {
    const before = this.deps.index.entryOf(bookId)?.cover;
    await this.deps.index.setCover(bookId, cover);
    try {
      if (install) await install();
      await this.deps.records.save(bookId, cover);
    } catch (e) {
      await this.deps.index.setCover(bookId, before ?? null).catch(() => {});
      throw e;
    }
    if (before?.kind === 'pasted' && !(cover?.kind === 'pasted' && cover.ext === before.ext)) {
      await this.removePicture(this.pastedPath(bookId, before.ext));
    }
    if (cover === null || cover.kind === 'page') this.request(bookId);
    this.emit(bookId);
  }

  /**
   * An image pasted as the book's cover. It is written under a temp name first; the earlier `-custom` file is
   * replaced only after the index took the new choice, and on any failure the temp file is removed.
   */
  async paste(bookId: string, data: ArrayBuffer, ext: CoverExt): Promise<void> {
    if (data.byteLength > MAX_PASTED_BYTES) throw new Error('the image is larger than 10 MB');
    const { adapter, records, pictures } = this.deps;
    const path = this.pastedPath(bookId, ext);
    if (pictures) {
      // The picture replaces the earlier one of its type once the index took the choice; a failure puts the choice back.
      await this.choose(bookId, { kind: 'pasted', ext, at: new Date().toISOString() }, () => pictures.write(path, data));
      return;
    }
    const tmp = `${path}.tmp`;
    try {
      if (!(await adapter.exists(records.dir))) await adapter.mkdir(records.dir);
      await adapter.writeBinary(tmp, data);
      await this.choose(bookId, { kind: 'pasted', ext, at: new Date().toISOString() }, async () => {
        if (await adapter.exists(path)) await adapter.remove(path);
        await adapter.rename(tmp, path);
      });
    } catch (e) {
      await this.removeIfThere(tmp);
      throw e;
    }
  }

  /**
   * Another device's choice, read from its record in the book data folder: this device's index takes it. A book
   * this device doesn't know is left for later (it takes the record when it first sees the book).
   */
  async adopt(bookId: string, cover: CoverChoice | null): Promise<void> {
    if (this.disposed) return;
    const e = this.deps.index.entryOf(bookId);
    if (!e || sameCover(e.cover, cover)) return;
    await this.deps.index.setCover(bookId, cover);
    if (cover === null || cover.kind === 'page') this.request(bookId);
    this.emit(bookId);
  }

  /**
   * A vault file or folder moved: a cover chosen from an image at or under `oldPath` follows it, and the new
   * path is saved for the other devices. (A deleted image changes no choice: on another device the deletion may
   * be only Obsidian Sync on its way; the card shows the automatic cover while the image isn't there.)
   */
  async moved(oldPath: string, newPath: string): Promise<void> {
    if (oldPath === newPath || this.disposed) return;
    for (const bookId of this.deps.index.bookIds()) {
      const c = this.deps.index.entryOf(bookId)?.cover;
      if (c?.kind !== 'vault' || !under(c.path, oldPath)) continue;
      const next: CoverChoice = { kind: 'vault', path: newPath + c.path.slice(oldPath.length) };
      await this.deps.index.setCover(bookId, next);
      await this.deps.records.save(bookId, next);
      this.emit(bookId);
    }
  }

  /** Images were added, changed, moved or deleted: the cards look at their covers again. */
  imagesChanged(): void {
    if (!this.disposed) this.emit(null);
  }

  /**
   * After the store loads: thumbnails of books the index no longer knows, files that are not thumbnails (pasted
   * pictures an earlier Marknest kept here; they are in the book data folder now), and writes cut short (`.tmp`,
   * older than a minute) are removed from this device's folder, so it never outgrows the index. In the book data
   * folder only writes cut short go: its pictures and choices may be another device's books.
   */
  async sweep(): Promise<void> {
    const { adapter, index, records } = this.deps;
    const stale = async (f: string) => {
      // A write in flight owns a young .tmp.
      const st = await adapter.stat(f).catch(() => null);
      return !(st && Date.now() - st.mtime < TMP_GRACE_MS);
    };
    if (await adapter.exists(this.dir)) {
      const ids = index.bookIds();
      for (const f of (await adapter.list(this.dir)).files) {
        const name = f.slice(f.lastIndexOf('/') + 1);
        if (name.endsWith('.tmp') && !(await stale(f))) continue;
        const m = THUMB_FILE.exec(name);
        if (m && ids.has(m[1])) continue;
        await this.removeIfThere(f);
      }
    }
    if (await adapter.exists(records.dir)) {
      for (const f of (await adapter.list(records.dir)).files) {
        if (f.endsWith('.tmp') && (await stale(f))) await this.removeIfThere(f);
      }
    }
  }

  /** No more jobs (the plugin is unloading); a job in flight stops before it writes. */
  dispose(): void {
    this.disposed = true;
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = null;
    this.queue = [];
    this.queued.clear();
    this.listeners.clear();
  }

  /** tmp → remove → rename, like the store's writes. */
  private async write(path: string, data: ArrayBuffer): Promise<void> {
    const { adapter } = this.deps;
    if (!(await adapter.exists(this.dir))) await adapter.mkdir(this.dir);
    const tmp = `${path}.tmp`;
    try {
      await adapter.writeBinary(tmp, data);
      if (await adapter.exists(path)) await adapter.remove(path);
      await adapter.rename(tmp, path);
    } catch (e) {
      await this.removeIfThere(tmp);
      throw e;
    }
  }

  /** A pasted picture no longer chosen goes (through the vault when it can). */
  private async removePicture(path: string): Promise<void> {
    const pictures = this.deps.pictures;
    if (!pictures) return this.removeIfThere(path);
    try {
      await pictures.remove(path);
    } catch (e) {
      console.warn(`marknest: could not remove ${path}`, e);
    }
  }

  private async removeIfThere(path: string): Promise<void> {
    try {
      if (await this.deps.adapter.exists(path)) await this.deps.adapter.remove(path);
    } catch (e) {
      console.warn(`marknest: could not remove ${path}`, e);
    }
  }

  private emit(bookId: string | null): void {
    for (const l of [...this.listeners]) {
      try {
        l(bookId);
      } catch (e) {
        console.error('marknest: cover listener failed', e);
      }
    }
  }
}
