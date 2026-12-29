// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: obsidian/src/main.ts.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: the book notes' part of the fork's plugin (writeMirror, the notebook note for the reader, the writes
// at a view's close, at quit and at unload, and the settings' changes) as a class of its own that watches the store as the
// reader does. A change synced from another device waits longer; a book without highlights or thoughts gets a note only when
// it is asked for; no box pictures yet.
import { TFile, type App, type Plugin, type TAbstractFile } from 'obsidian';
import type { BookFeature, StoreWatcher } from '../feature';
import type { Annotation, Book, Thought } from '../model/types';
import { pdfjs } from '../renderers/pdf/pdfjsProvider';
import type { BookStore } from '../store/bookStore';
import { generateNote } from './generate';
import { OutlineCache } from './outline';
import { NoteScheduler } from './scheduler';
import { NoteWriter } from './writer';

/** How long a view's close, the quit and the unload wait for book notes at most (all of them together at quit and unload). */
export const NOTE_FLUSH_TIMEOUT_MS = 2500;

export interface BookNotesSettings {
  /** "Book notes" (Settings → Books). */
  enabled(): boolean;
  /** The book notes folder in use (normalised, and one that can be used). */
  folder(): string;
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
}

/** Resolves when `p` settles or after `ms`, whichever comes first. */
async function settledOrTimeout(p: Promise<unknown>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((r) => (timer = setTimeout(r, ms)));
  try {
    await Promise.race([p.then(() => undefined, () => undefined), timeout]);
  } finally {
    clearTimeout(timer);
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

  constructor(private readonly deps: BookNotesDeps) {
    this.scheduler = new NoteScheduler((bookId, synced) => this.writeNote(bookId, synced), deps.delayMs, deps.syncedDelayMs);
    this.writer = new NoteWriter({ app: deps.app, notice: deps.notice, now: deps.now });
    this.outlines = new OutlineCache((path) => this.readBytes(path), () => pdfjs());
  }

  /** Watches the vault and the store; called once, from the reader's load (after it watches the store itself). */
  load(plugin: Plugin): void {
    const { vault } = this.deps.app;
    const changed = (file: TAbstractFile) => {
      this.writer.changed();
      // A book file replaced or gone: its outline is read again next time.
      const id = file instanceof TFile ? this.store?.bookIdForPath(file.path) : null;
      if (id) this.outlines.forget(id);
    };
    plugin.registerEvent(vault.on('create', changed));
    plugin.registerEvent(vault.on('rename', changed));
    plugin.registerEvent(vault.on('delete', changed));
    plugin.registerEvent(
      vault.on('modify', (file: TAbstractFile) => {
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
  }

  /** The store closes next: every note waiting is written from its final state first (bounded). */
  async closing(): Promise<void> {
    await this.flushAll();
  }

  closed(): void {
    this.stopChanges?.();
    this.stopChanges = null;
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

  /** The book notes folder changes: the notes in `from` move to `to` now. */
  moveFolder(from: string, to: string): Promise<{ moved: number; stayed: number }> {
    return this.writer.move(from, to);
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
    const generated = generateNote({ book, annotations, thoughts, outline });
    const create = asked || annotations.length > 0 || thoughts.length > 0;
    const path = await this.writer.write(bookId, this.deps.settings.folder(), book, generated, { create, synced });
    if (path) this.written.set(bookId, path);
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
