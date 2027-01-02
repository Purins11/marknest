// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: obsidian/src/main.ts.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: the book notes' part of the fork's plugin (writeMirror, the notebook note for the reader, the writes
// at a view's close, at quit and at unload, and the settings' changes) as a class of its own that watches the store as the
// reader does. A change synced from another device waits longer (and, for a PDF, for that device's box pictures); a book
// without highlights or thoughts gets a note only when it is asked for; this device's box pictures are tidied after a
// note is written, at start and when a box's grace period is over (boxImages.ts); they move with the notes folder (unless they have a folder of their own), and to a folder of their own when one is chosen; timers are the window's (window.setTimeout and the like).
import { TFile, type App, type Plugin, type TAbstractFile } from 'obsidian';
import { BoxImages, boxImagesFolder, ensureFolders, type BoxImage, type BoxImageStorage } from '../boxImages/boxImages';
import { renderBoxes } from '../boxImages/render';
import type { BookFeature, StoreWatcher } from '../feature';
import type { Annotation, Book, Thought } from '../model/types';
import { pdfjs, pdfjsDocOptions } from '../renderers/pdf/pdfjsProvider';
import type { BookStore } from '../store/bookStore';
import type { BookFile } from '../store/types';
import { generateNote } from './generate';
import { OutlineCache } from './outline';
import { NoteScheduler } from './scheduler';
import { NoteWriter, notePath } from './writer';

/** How long a view's close, the quit and the unload wait for book notes at most (all of them together at quit and unload). */
export const NOTE_FLUSH_TIMEOUT_MS = 2500;
/** How long after the books start this device's pictures of boxes gone in an earlier session are looked at. */
export const BOX_SWEEP_DELAY_MS = 30_000;
/**
 * How many times a change synced from another device waits (NOTE_SYNCED_DELAY_MS each) for that device's box
 * pictures before this one draws them itself.
 */
export const PICTURE_WAITS = 3;
/** A look at a box's picture whose grace period ends: this long after it ends. */
const SWEEP_MARGIN_MS = 1000;

export interface BookNotesSettings {
  /** "Book notes" (Settings → Books). */
  enabled(): boolean;
  /** The book notes folder in use (normalised, and one that can be used). */
  folder(): string;
  /** The box pictures' folder in use (normalised, and one that can be used); default: the notes folder's `Marknest images`. */
  picturesFolder?(): string;
}

export interface BookNotesDeps {
  app: App;
  books: BookFeature;
  settings: BookNotesSettings;
  /** Obsidian's pdf.js is loaded (the reader's): a PDF's sections come from its outline. */
  pdfReady(): Promise<void>;
  notice(message: string): void;
  /** For the tests: the waits (NoteScheduler) and the clock of the "(edited …)" names. */
  delayMs?: number;
  syncedDelayMs?: number;
  now?: () => Date;
  /** For the tests: this device's record of box pictures, and the clock and grace period of their tidying. */
  boxStorage?: BoxImageStorage;
  boxClock?: () => Date;
  boxGraceMs?: number;
}

/** Resolves when `p` settles or after `ms`, whichever comes first. */
async function settledOrTimeout(p: Promise<unknown>, ms: number): Promise<void> {
  let timer: number | undefined;
  const timeout = new Promise<void>((r) => (timer = window.setTimeout(r, ms)));
  try {
    await Promise.race([p.then(() => undefined, () => undefined), timeout]);
  } finally {
    window.clearTimeout(timer);
  }
}

/**
 * The book notes (spec §6): each book's highlights and thoughts as a Markdown note in the book notes folder,
 * written a moment after the book changes (NoteScheduler), from the store only. Told of the store as the
 * reader is (a StoreWatcher, after the reader): when the books stop, the notes are written from the store's
 * final state before it closes.
 */
export class BookNotes implements StoreWatcher {
  readonly scheduler: NoteScheduler;
  readonly writer: NoteWriter;
  readonly outlines: OutlineCache;
  readonly pictures: BoxImages;
  /** How long after the books start the pictures of an earlier session's boxes are tidied (tests shorten it). */
  boxSweepDelayMs = BOX_SWEEP_DELAY_MS;
  /** How long after a picture's grace period ends it is looked at again (tests shorten it). */
  sweepMarginMs = SWEEP_MARGIN_MS;
  /** One bound for the writes at a view's close, the quit's and the unload's (tests shorten it). */
  flushTimeoutMs = NOTE_FLUSH_TIMEOUT_MS;
  private store: BookStore | null = null;
  private stopChanges: (() => void) | null = null;
  /** Books whose note was asked for ("Open book note"): made even without highlights or thoughts. */
  private readonly asked = new Set<string>();
  /** Book id → where its note was last written or found. */
  private readonly written = new Map<string, string>();
  /** Set once the quit or the unload has begun: its waits share what is left of one bound. */
  private deadline: number | null = null;
  /** Book id → how many times its note has waited for another device's box pictures. */
  private readonly pictureWaits = new Map<string, number>();
  /** The tidying at start, and each book's next look at pictures in their grace period. */
  private firstSweep: number | null = null;
  private readonly sweeps = new Map<string, number>();
  private stopRecovery: (() => void) | null = null;

  constructor(private readonly deps: BookNotesDeps) {
    this.scheduler = new NoteScheduler((bookId, synced) => this.writeNote(bookId, synced), deps.delayMs, deps.syncedDelayMs);
    this.writer = new NoteWriter({ app: deps.app, notice: deps.notice, now: deps.now });
    this.outlines = new OutlineCache((path) => this.readBytes(path), () => pdfjs());
    const { adapter } = deps.app.vault;
    this.pictures = new BoxImages({
      app: deps.app,
      folder: () => deps.settings.folder(),
      picturesFolder: () => this.picturesFolder(),
      readBookFile: async (id) => {
        const path = this.store?.bookPath(id);
        return path && (await adapter.exists(path)) ? adapter.read(path) : null;
      },
      bookFileTime: async (id) => {
        const path = this.store?.bookPath(id);
        return path ? ((await adapter.stat(path))?.mtime ?? null) : null;
      },
      readPdf: (path) => this.readBytes(path),
      render: (pdf, crops) => renderBoxes(pdfjs(), pdfjsDocOptions(), pdf, crops),
      storage: deps.boxStorage,
      now: deps.boxClock,
      graceMs: deps.boxGraceMs,
      isClosed: () => !this.store || this.store.isClosed,
    });
  }

  /** Watches the vault and the store; called once, from the reader's load (after it watches the store itself). */
  load(plugin: Plugin): void {
    const { vault } = this.deps.app;
    const changed = (file: TAbstractFile, oldPath?: string) => {
      this.writer.changed();
      this.pictures.vaultChanged(file.path, oldPath);
      // A book file replaced or gone: its outline is read again next time.
      const id = file instanceof TFile ? this.store?.bookIdForPath(file.path) : null;
      if (id) this.outlines.forget(id);
    };
    plugin.registerEvent(vault.on('create', changed));
    plugin.registerEvent(vault.on('rename', changed));
    plugin.registerEvent(vault.on('delete', changed));
    plugin.registerEvent(
      vault.on('modify', (file: TAbstractFile) => {
        this.pictures.vaultChanged(file.path);
        const id = file instanceof TFile ? this.store?.bookIdForPath(file.path) : null;
        if (id) this.outlines.forget(id);
      }),
    );
    this.deps.books.watch(this);
  }

  // ---- the store (StoreWatcher) ----

  started(store: BookStore): void {
    this.store = store;
    this.stopChanges = store.onChange((bookId, fromDisk) => {
      if (this.deps.settings.enabled()) this.scheduler.touch(bookId, fromDisk);
    });
    // A book the store repaired as it loaded keeps every picture this session.
    this.stopRecovery = store.onRecovery((e) => this.pictures.noteRecovery(e));
    // Pictures whose box went in an earlier session: once the vault has settled (links indexed, a sync caught up).
    this.firstSweep = window.setTimeout(() => {
      this.firstSweep = null;
      void this.sweepAll();
    }, this.boxSweepDelayMs);
  }

  /** The store closes next: every note waiting is written from its final state first (bounded). */
  async closing(): Promise<void> {
    await this.flushAll();
  }

  closed(): void {
    this.stopChanges?.();
    this.stopChanges = null;
    this.stopRecovery?.();
    this.stopRecovery = null;
    if (this.firstSweep !== null) window.clearTimeout(this.firstSweep);
    this.firstSweep = null;
    for (const timer of this.sweeps.values()) window.clearTimeout(timer);
    this.sweeps.clear();
    this.pictureWaits.clear();
    this.scheduler.dispose();
    this.store = null;
    this.outlines.clear();
  }

  // ---- for the reader ----

  /** A reader on the book closed: its note now, if a change is waiting for it (bounded). */
  async viewClosed(bookId: string): Promise<void> {
    if (this.scheduler.isPending(bookId)) await this.bounded(this.scheduler.flush(bookId));
  }

  /**
   * "Open book note": the book's note, written now (and made, if it has none yet), bounded like a view's
   * close. `path`: null when there is none to open.
   */
  async noteFor(bookPath: string): Promise<{ path: string | null; enabled: boolean }> {
    const enabled = this.deps.settings.enabled();
    const store = await this.deps.books.loaded();
    const bookId = store?.bookIdForPath(bookPath) ?? null;
    if (!enabled || !store || !bookId) return { path: null, enabled };
    this.asked.add(bookId);
    await this.bounded(this.scheduler.flush(bookId));
    const path = this.written.get(bookId) ?? null;
    return { path: path && this.deps.app.vault.getFileByPath(path) ? path : null, enabled };
  }

  /** The quit or the unload has begun: from now on every wait for the notes shares one bound. */
  ending(): void {
    this.deadline ??= Date.now() + this.flushTimeoutMs;
  }

  /** Every note waiting, now, and the writes under way (bounded). */
  async flushAll(): Promise<void> {
    await this.bounded(this.scheduler.flushAll());
  }

  // ---- for the settings ----

  /** "Book notes" turned on: the notes in the folder, and those of `openBooks`, are written again shortly. */
  async turnedOn(openBooks: Iterable<string>): Promise<void> {
    const store = this.store;
    if (!store) return;
    const ids = new Set([...(await this.writer.booksIn(this.deps.settings.folder())), ...openBooks]);
    for (const id of ids) if (store.hasBook(id)) this.scheduler.touch(id);
  }

  /**
   * The book notes folder changes (the setting already says `to`): the notes in `from` move to `to` now, and the box
   * pictures with them, unless they have a folder of their own.
   */
  async moveFolder(from: string, to: string): Promise<{ moved: number; stayed: number }> {
    const moved = await this.writer.move(from, to);
    if (this.picturesFolder() === boxImagesFolder(to)) await this.writer.linksMoving(to, () => this.movePictures(boxImagesFolder(from), boxImagesFolder(to)));
    return moved;
  }

  /**
   * The box pictures' folder changes from `from` to `to` (the setting already says `to`; both pictures folders): the
   * pictures move there now, unless `to` is there already. Resolves to whether they moved (false: none to move,
   * `to` there already, or the move failed; the pictures then stay in `from`).
   */
  async movePicturesFolder(from: string, to: string): Promise<boolean> {
    const folder = this.deps.settings.folder();
    const moved = await this.writer.linksMoving(folder, () => this.movePictures(from, to));
    // Each note is written again shortly, with its pictures where they are now: links Obsidian was told not to
    // update are right again too.
    const store = this.store;
    if (moved && store && this.deps.settings.enabled()) for (const id of await this.writer.booksIn(folder)) if (store.hasBook(id)) this.scheduler.touch(id);
    return moved;
  }

  /** The box pictures' folder in use. */
  private picturesFolder(): string {
    return this.deps.settings.picturesFolder?.() ?? boxImagesFolder(this.deps.settings.folder());
  }

  // ---- inside ----

  /** Regenerates the book's note (spec §6). Reads the store only: never inside a store operation. */
  private async writeNote(bookId: string, synced: boolean): Promise<void> {
    const asked = this.asked.delete(bookId);
    const store = this.store;
    if (!this.deps.settings.enabled() || !store || store.isClosed || !store.hasBook(bookId)) return;
    let f;
    try {
      // The live book when it is loaded, else read without loading it (another device's change to a book not open here).
      f = await store.peekFile(bookId);
    } catch {
      // Its book file isn't here (a sync may still be bringing it): nothing to write the note from.
      return;
    }
    // generateNote is pure: the live (read-only) book is only read.
    const { book, annotations, thoughts } = f as unknown as { book: Book; annotations: Annotation[]; thoughts: Thought[] };
    const file = this.deps.app.vault.getFileByPath(book.path);
    // Another device's change to a book whose file hasn't come yet: that device writes the note, with its sections.
    if (synced && !file) return;
    // A PDF's outline needs Obsidian's pdf.js; without it the note has no sections, but is still written.
    if (book.format === 'pdf') await this.deps.pdfReady().catch(() => {});
    // Keyed by the content too: a file replaced at its path keeps its book but gets a new outline.
    const outline = await this.outlines.get(bookId, book.path, book.contentHash, book.format);
    const folder = this.deps.settings.folder();
    const pdf = book.format === 'pdf';
    let boxImages: Map<string, BoxImage> | undefined;
    if (pdf) {
      const name = ((await this.writer.noteOf(bookId, folder)) ?? notePath(folder, book)).replace(/^.*\//, '').replace(/\.md$/, '');
      // Another device's change: that device draws its boxes' pictures and a sync brings them. This one waits for them
      // (not at the quit or the unload: that device writes the note), and draws them itself only after PICTURE_WAITS.
      const waits = this.pictureWaits.get(bookId) ?? 0;
      const draw = !synced || asked || waits >= PICTURE_WAITS;
      // Pictures first, so the note embeds them; a failure leaves the note without them, not unwritten.
      const made = await this.pictures.ensure(f as unknown as BookFile, name, { draw }).catch((e) => {
        console.warn('marknest: could not make the box pictures', e);
        return null;
      });
      if (made && made.missing > 0 && !draw) {
        if (this.deadline === null) {
          this.pictureWaits.set(bookId, waits + 1);
          this.scheduler.touch(bookId, true);
        }
        return;
      }
      boxImages = made?.images;
    }
    this.pictureWaits.delete(bookId);
    const generated = generateNote({ book, annotations, thoughts, outline, boxImages });
    const create = asked || annotations.length > 0 || thoughts.length > 0;
    const path = await this.writer.write(bookId, folder, book, generated, { create, synced });
    if (path) this.written.set(bookId, path);
    // Not awaited: tidying never holds up the note (or the unload that waits for it).
    if (pdf) void this.sweepBook(bookId, f as unknown as BookFile, path).catch((e) => console.warn('marknest: could not tidy the box pictures', e));
  }

  /**
   * Tidies this device's pictures of the book's boxes (BoxImages.sweep): `f` the book as it is now and `note` its
   * note, else both looked up. A picture still in its grace period is looked at again when it ends.
   */
  private async sweepBook(bookId: string, f?: BookFile, note?: string | null): Promise<void> {
    const store = this.store;
    if (!this.deps.settings.enabled() || !store || store.isClosed || !store.hasBook(bookId)) return;
    if (!f) {
      try {
        f = (await store.peekFile(bookId)) as unknown as BookFile;
      } catch {
        return;
      }
    }
    const notePathNow = note !== undefined ? note : await this.writer.noteOf(bookId, this.deps.settings.folder());
    const next = await this.pictures.sweep(bookId, f, notePathNow);
    if (next === null) return;
    const old = this.sweeps.get(bookId);
    if (old !== undefined) window.clearTimeout(old);
    const now = (this.deps.boxClock?.() ?? new Date()).getTime();
    const timer = window.setTimeout(
      () => {
        this.sweeps.delete(bookId);
        void this.sweepBook(bookId).catch((e) => console.warn('marknest: could not tidy the box pictures', e));
      },
      Math.max(0, next - now) + this.sweepMarginMs,
    );
    this.sweeps.set(bookId, timer);
  }

  /** Every book with pictures this device made, tidied: a book that is gone or won't load is left alone. */
  private async sweepAll(): Promise<void> {
    try {
      if (!(await this.deps.books.loaded())) return;
      for (const id of await this.pictures.bookIds()) await this.sweepBook(id);
    } catch (e) {
      console.warn('marknest: could not tidy the box pictures', e);
    }
  }

  /** The pictures folder `from` becomes `to` (pictures folders), unless `to` is there already (then each stays where it is). */
  private async movePictures(from: string, to: string): Promise<boolean> {
    const { vault, fileManager } = this.deps.app;
    const pictures = vault.getFolderByPath(from);
    if (!pictures || from === to || to.startsWith(`${from}/`) || vault.getAbstractFileByPath(to)) return false;
    try {
      const parent = to.includes('/') ? to.slice(0, to.lastIndexOf('/')) : '';
      if (parent) await ensureFolders(vault, parent);
      await fileManager.renameFile(pictures, to);
      this.pictures.moved(from, to);
      return true;
    } catch (e) {
      console.warn('marknest: could not move the box pictures', e);
      return false;
    }
  }

  private async readBytes(path: string): Promise<ArrayBuffer> {
    const file = this.deps.app.vault.getFileByPath(path);
    if (!file) throw new Error(`${path} is not in the vault`);
    return this.deps.app.vault.readBinary(file);
  }

  /** Waits for `p`: one bound, or what is left of the quit's or the unload's. */
  private bounded(p: Promise<unknown>): Promise<void> {
    const ms = this.deadline === null ? this.flushTimeoutMs : Math.max(0, this.deadline - Date.now());
    return settledOrTimeout(p, ms);
  }
}
