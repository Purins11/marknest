// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: obsidian/src/main.ts.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: of that file, the reader's host, opening books and links, "Open PDFs in Readside" and
// its take-over, the menus and commands, and the views' release on unload and quit, as a part of Marknest's
// plugin that works only while the books are on, on the book feature's store (feature.ts); pdf.js loads with
// the first PDF; PDFs are claimed only once every plugin has loaded, and never from another plugin; .epub the
// same way, while the books are on (Obsidian has no EPUB viewer); translation through the plugin's translate host
// (Google, as for notes: no downloads); the book notes through notes/bookNotes.ts, with the pictures of PDF boxes,
// which the reader's list shows too; the shelf and covers in shelf/bookShelf.ts, which loads pdf.js and reads books
// through the reader (loadPdf, readBytes), and which the reader's Shelf button opens; a box's picture can be
// copied; Marknest in what the user reads; Readside's links open in Marknest while Readside is off (readsideLinks.ts); type assertions TypeScript does not need are gone; timers are the window's (window.setTimeout and the like).
import {
  FileView,
  loadPdfJs,
  normalizePath,
  Notice,
  TFile,
  type Editor,
  type MarkdownFileInfo,
  type MarkdownView,
  type Menu,
  type ObsidianProtocolData,
  type PaneType,
  type Plugin,
  type TAbstractFile,
  type Tasks,
  type WorkspaceLeaf,
} from 'obsidian';
import './App.css';
import { COMMAND, PROTOCOL_ACTION, UNLOADING_KEY } from '../names';
import { VaultBackend } from './backend/vaultBackend';
import { READSIDE_ID } from './importReadside';
import { ReadsideLinks, type LinkRegistry } from './readsideLinks';
import { BacklinkIndex } from './backlinks';
import { registerViewCommands } from './commands';
import { confirmModal } from './confirmModal';
import type { BookFeature, StoreWatcher } from './feature';
import * as bodySaves from './features/notebook/bodySaves';
import type { BoxHost } from './features/reader/ReaderView';
import { flushAll, flushAllBounded } from './features/notebook/editorRegistry';
import { setBackend } from './lib/backend';
import type { ReaderCommand } from './lib/keys';
import { markdownLink, parseMarginParams } from './links';
import { suggestNotes, suggestTags } from './linkSuggest';
import { pdfLocation, serializeLocation } from './model/location';
import { displayTitle } from './model/titles';
import type { Location } from './model/types';
import type { TranslateHost } from './translate/types';
import { bookLinkAt, isBook, isPdf } from './open';
import { setPdfjs } from './renderers/pdf/pdfjsProvider';
import type { BookStore } from './store/bookStore';
import { BookFileMissing, MarginError } from './store/errors';
import { fingerprint } from './store/hash';
import { BookNotes, type BookNotesSettings } from './notes/bookNotes';
import { MarginView, OBSIDIAN_PDF_VIEW, VIEW_TYPE, type MarginHost } from './view/MarginView';
import './renderers/pdf/pdf.css';
import './renderers/epub/epub.css';

/**
 * The getDocument options Obsidian's own PDF viewer uses (app.js, pdf.js 5.3): its bundled cmaps, standard
 * fonts, wasm decoders and ICC profiles, and no eval (Obsidian's CSP forbids it). Without them, non-embedded
 * fonts and some images render blank.
 */
export const OBSIDIAN_PDF_OPTIONS = {
  cMapUrl: '/lib/pdfjs/cmaps/',
  cMapPacked: true,
  standardFontDataUrl: '/lib/pdfjs/standard_fonts/',
  wasmUrl: '/lib/pdfjs/wasm/',
  iccUrl: '/lib/pdfjs/iccs/',
  isEvalSupported: false,
} as const;

/** When to look again for the PDF tab being opened (ms after file-open): Obsidian may still be loading it. */
export const TAKE_OVER_RETRY_MS = [0, 50, 150, 400, 1000];
/** How long a new instance waits for the old one's last writes at most (a plugin update). */
export const HANDOFF_TIMEOUT_MS = 5000;
/** What opening a book says while the books are off. */
export const BOOKS_OFF = 'Marknest’s books are off. Turn them on in Settings → Marknest → Books.';
/** The file menu's item and the command's name. */
export const OPEN_IN_MARKNEST = 'Open in Marknest';

interface PdfViewRegistry {
  getTypeByExtension(extension: string): string | undefined;
  registerExtensions(extensions: string[], viewType: string): void;
  unregisterExtensions(extensions: string[]): void;
}

type HandoffWindow = Window & { [UNLOADING_KEY]?: Promise<void> };

/** Resolves when `p` settles or after `ms`, whichever comes first. */
async function settledOrTimeout(p: Promise<unknown>, ms: number, onTimeout?: () => void): Promise<void> {
  let timer: number | undefined;
  const timeout = new Promise<void>((r) => (timer = window.setTimeout(() => (onTimeout?.(), r()), ms)));
  try {
    await Promise.race([p.then(() => undefined, () => undefined), timeout]);
  } finally {
    window.clearTimeout(timer);
  }
}

/**
 * A plugin update unloads Marknest and at once loads it again: the previous instance may still be writing
 * its books. Resolves once it is done (at most HANDOFF_TIMEOUT_MS), before this one reads the same files.
 */
export async function afterPreviousInstance(ms = HANDOFF_TIMEOUT_MS): Promise<void> {
  const previous = (window as HandoffWindow)[UNLOADING_KEY];
  if (previous) {
    await settledOrTimeout(previous, ms, () =>
      console.warn(`marknest: the previous instance did not finish unloading within ${ms} ms; loading anyway`),
    );
  }
}

/** Puts this instance's last writes where the next instance waits for them (afterPreviousInstance). */
export function handOff(tail: Promise<void>): void {
  const w = window as HandoffWindow;
  w[UNLOADING_KEY] = tail;
  void tail.finally(() => {
    if (w[UNLOADING_KEY] === tail) delete w[UNLOADING_KEY];
  });
}

export interface ReaderSettings {
  /** "Open PDFs in Marknest" (Settings → Books). */
  openPdfs(): boolean;
  /** "Copy the image right after boxing" (Settings → Books). */
  copyBoxOnDraw(): boolean;
  /** The plugin's translate host, the same object on every call; null (or none): no Translate in the reader. */
  translate?(): TranslateHost | null;
  /** The book notes' settings; none: no book notes. */
  notes?: BookNotesSettings;
}

/**
 * The book reader in Marknest: the view (view/MarginView.tsx), what it needs from the plugin (the host), and
 * the ways into it: "Open in Marknest" in the file and editor menus, a command, obsidian://marknest links,
 * and, with "Open PDFs in Marknest" on, every PDF. While the books are off, none of these opens anything.
 */
export class BookReader implements StoreWatcher {
  /** Every reader view from construction until its teardown has finished (closing ones too). */
  readonly views = new Set<MarginView>();
  /** The books' store while they are on; the views write through it (VaultBackend). */
  private store: BookStore | null = null;
  private stopExternal: (() => void) | null = null;
  /** Obsidian's pdf.js, loaded with the first PDF; null before (and after a failure, to try again). */
  private pdfReady: Promise<void> | null = null;
  /** Every plugin has loaded: only then is .pdf claimed, so a claim made by another plugin is seen. */
  private layoutReady = false;
  private unloading = false;
  /** setPdfDefault mapped .pdf to Marknest (and nothing has changed the mapping since, as far as it knows). */
  private pdfMapped = false;
  /**
   * Leaves the user switched to Obsidian's viewer, with the file they showed then: takeOver leaves them
   * there while they show that file. A map, not a set: "that file" must be known.
   */
  private readonly keptInViewer = new WeakMap<WorkspaceLeaf, string>();
  /** The split leaf backlinks open in (reused while it is still in the workspace). */
  private backlinkLeaf: WorkspaceLeaf | null = null;
  /** Opens the shelf (set by the shelf as it loads). */
  /** Readside's links, taken while Readside is off (tests). */
  readsideLinks: ReadsideLinks | null = null;
  showShelf: (() => void) | null = null;
  /** Told when a book has opened: its cover is made in the background (set by the shelf). */
  bookOpened: ((bookId: string) => void) | null = null;
  /** Where vault notes link into open books; idle until a view watches one. */
  backlinks: BacklinkIndex | null = null;
  /** The book notes (spec §6), when the plugin has them. */
  readonly notes: BookNotes | null;
  /**
   * PDF boxes in notes: a new box goes in as a picture (no setting for it yet), and the reader's list shows the
   * pictures the book notes made of them (any device's).
   */
  private readonly boxHost: BoxHost = {
    defaultAs: () => 'image',
    image: (a) => this.notes?.pictures.image(a) ?? null,
    onImagesChange: (cb) => this.notes?.pictures.onChange(cb) ?? (() => {}),
  };

  readonly host: MarginHost = {
    copyBoxOnDraw: () => this.settings.copyBoxOnDraw(),
    translate: () => this.settings.translate?.() ?? null,
    openBook: async (file, bytes, meta) => {
      const store = await this.books.loaded();
      if (!store) throw new MarginError(BOOKS_OFF);
      if (!isBook(file)) throw new MarginError(`Marknest opens PDF and EPUB books only; ${(file as TFile).path} is not one.`);
      // Only a PDF needs Obsidian's pdf.js: an EPUB opens even when it failed to load.
      if (isPdf(file)) await this.loadPdf();
      const fp = await fingerprint(bytes);
      const title = displayTitle(file.basename);
      let f;
      try {
        f = await store.openPath(file.path, fp, title, meta);
      } catch (e) {
        // Its book file isn't there (a sync may still be bringing it): the user says whether to start over.
        if (!(e instanceof BookFileMissing)) throw e;
        const startOver = await confirmModal(
          this.app,
          `${e.message} Start over gives ${file.basename} an empty book now. Nothing is deleted: if the old book file turns up later, Marknest keeps it.`,
          { title: 'This book’s highlights aren’t here', kind: 'warning', okLabel: 'Start over', cancelLabel: 'Wait' },
        );
        if (!startOver) throw e;
        f = await store.openPath(file.path, fp, title, meta, { startOver: true });
      }
      // For the order of recent books; a failure here does not stop the book opening.
      await store.markOpened(file.path).catch((e) => console.warn('marknest: could not record the open', e));
      // Its cover, later and in the background (skipped when the thumbnail is from this content).
      this.bookOpened?.(f.book.id);
      return f.book;
    },
    book: (bookId) => {
      const book = this.store?.peek(bookId)?.book;
      return book ? { ...book } : null;
    },
    // Called from the view, never from inside a store operation: flush waits for those, so it would deadlock there.
    closed: async (bookId) => {
      const store = this.store;
      if (store && !store.isClosed) await store.flush(bookId);
      // The book's note, now (not NOTE_DELAY_MS later); bounded, it never holds the teardown long.
      await this.notes?.viewClosed(bookId);
    },
    notebookNote: async (file) => (this.notes ? this.notes.noteFor(file.path) : { path: null, enabled: false }),
    boxes: () => this.boxHost,
    // The reader says "Link copied" itself; a failure is rethrown, so its problem banner is the one message.
    copyLink: async (file, location, quote) => {
      try {
        await navigator.clipboard.writeText(markdownLink(file.path, location, quote));
      } catch (e) {
        throw new MarginError(`Marknest couldn't copy the link: ${e instanceof Error ? e.message : String(e)}`);
      }
    },
    linkSuggest: (query, session, kind) =>
      kind === 'tag' ? suggestTags(this.app, query, undefined, session) : suggestNotes(this.app, query, undefined, session),
    watchBacklinks: (file, onChange) => this.backlinks?.watch(file, onChange) ?? (() => {}),
    // Beside the reader, never in its place: one split leaf, reused while it is still in the workspace
    // (and not itself a reader by then); ⌘/Ctrl or a middle click: a new tab.
    openBacklink: (view, link, newTab) => {
      const note = this.app.vault.getFileByPath(link.sourcePath);
      if (!note) return;
      let leaf: WorkspaceLeaf;
      if (newTab) leaf = this.app.workspace.getLeaf('tab');
      else {
        const kept = this.backlinkLeaf;
        const reusable = kept && this.inWorkspace(kept) && kept.view.getViewType() !== VIEW_TYPE && !kept.getViewState().pinned;
        // Split the reader's own leaf, not whichever leaf happens to be active.
        leaf = reusable ? kept : this.app.workspace.createLeafBySplit(view.leaf, 'vertical');
        this.backlinkLeaf = leaf;
      }
      void leaf.openFile(note, link.line !== undefined ? { eState: { line: link.line } } : undefined);
    },
    hoverBacklink: (view, link, event, targetEl) => {
      this.app.workspace.trigger('hover-link', {
        event,
        source: VIEW_TYPE,
        hoverParent: view,
        targetEl,
        linktext: link.sourcePath,
        sourcePath: link.sourcePath,
        state: link.line !== undefined ? { scroll: link.line } : undefined,
      });
    },
    // The reader's Shelf button and the tab header's action (the shelf, shelf/bookShelf.ts, sets showShelf).
    openShelf: () => this.showShelf?.(),
    // Kept in the index summary, never in the book file (the shelf's "p. N of M").
    pageCount: (bookId, pageCount) => this.store?.setPageCount(bookId, pageCount),
    viewStarted: (view) => void this.views.add(view),
    viewEnded: (view) => void this.views.delete(view),
    openInObsidian: async (leaf, file) => {
      // The user asked for Obsidian's viewer for this file in this leaf: takeOver leaves it there.
      this.keptInViewer.set(leaf, file.path);
      await leaf.setViewState({ type: OBSIDIAN_PDF_VIEW, state: { file: file.path }, active: true });
    },
  };

  constructor(
    private readonly plugin: Plugin,
    private readonly books: BookFeature,
    private readonly settings: ReaderSettings,
  ) {
    this.notes = settings.notes
      ? new BookNotes({
          app: plugin.app,
          books,
          settings: settings.notes,
          pdfReady: () => this.loadPdf(),
          notice: (message) => new Notice(message),
        })
      : null;
  }

  private get app() {
    return this.plugin.app;
  }

  /** Registers the view and the ways into it; called once, from the plugin's onload. */
  load(): void {
    const p = this.plugin;
    p.registerView(VIEW_TYPE, (leaf) => new MarginView(leaf, this.host));
    // Hovering a linking note in a marker's list previews it (Page preview core plugin; with Mod by default).
    p.registerHoverLinkSource(VIEW_TYPE, { display: 'Marknest', defaultMod: true });
    // Registered after registerView, so it runs before the view type goes (cleanups run last first):
    // .pdf is handed back to Obsidian's viewer before Marknest's view type is unregistered.
    p.register(() => this.setPdfDefault(false));
    p.register(() => this.setEpubDefault(false));
    // Plugins load before the layout is ready: by then another plugin's claim on .pdf or .epub (Readside's) is made.
    this.app.workspace.onLayoutReady(() => {
      this.layoutReady = true;
      this.applyPdfClaim();
    });
    this.books.watch(this);
    // After the reader: when the books stop, the views' last changes reach the store before the notes are written.
    this.notes?.load(p);

    const backlinks = new BacklinkIndex(this.app);
    this.backlinks = backlinks;
    p.register(() => {
      backlinks.dispose();
      if (this.backlinks === backlinks) this.backlinks = null;
    });
    p.registerEvent(this.app.metadataCache.on('changed', (file: TFile, data: string) => backlinks.changed(file, data)));
    p.registerEvent(this.app.metadataCache.on('resolved', () => backlinks.resolved()));
    p.registerEvent(this.app.vault.on('rename', (file: TAbstractFile, oldPath: string) => backlinks.renamed(file, oldPath)));
    p.registerEvent(this.app.vault.on('delete', (file: TAbstractFile) => backlinks.deleted(file)));

    p.registerObsidianProtocolHandler(PROTOCOL_ACTION, (params) => this.openLink(params));
    // Readside's links, once every plugin has loaded and only while Readside is off.
    const readsideLinks = new ReadsideLinks({
      registry: () => {
        const r = (this.app.workspace as unknown as { protocolHandler?: Partial<LinkRegistry> }).protocolHandler;
        return r && r.handlers instanceof Map && typeof r.register === 'function' && typeof r.unregister === 'function' ? (r as LinkRegistry) : null;
      },
      readsideOn: () => {
        const enabled = (this.app as unknown as { plugins?: { enabledPlugins?: unknown } }).plugins?.enabledPlugins;
        return enabled instanceof Set ? enabled.has(READSIDE_ID) : true;
      },
      open: (params) => void this.openLink(params),
    });
    this.readsideLinks = readsideLinks;
    this.app.workspace.onLayoutReady(() => readsideLinks.claim());
    p.register(() => readsideLinks.release());
    p.addCommand({
      id: COMMAND.openCurrentFile,
      name: 'Open current book',
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        if (!this.books.running || !isBook(file)) return false;
        if (!checking) void this.openInMarknest(file);
        return true;
      },
    });
    registerViewCommands(p, () => this.activeView());
    p.registerEvent(this.app.workspace.on('file-menu', (menu: Menu, file: TAbstractFile) => this.addOpenItem(menu, file)));
    p.registerEvent(
      this.app.workspace.on('editor-menu', (menu: Menu, editor: Editor, info: MarkdownView | MarkdownFileInfo) => {
        if (!this.books.running) return;
        const cursor = editor.getCursor();
        const link = bookLinkAt(editor.getLine(cursor.line), cursor.ch);
        const dest = link ? this.app.metadataCache.getFirstLinkpathDest(link, info.file?.path ?? '') : null;
        if (dest) this.addOpenItem(menu, dest);
      }),
    );
    p.registerEvent(this.app.workspace.on('file-open', (file: TFile | null) => void this.takeOver(file)));
    p.registerEvent(this.app.workspace.on('layout-change', () => this.pruneKeptInViewer()));
    // Quit: Obsidian waits for these tasks before it closes.
    p.registerEvent(
      this.app.workspace.on('quit', (tasks: Tasks) =>
        tasks.add(async () => {
          this.notes?.ending();
          // The window goes next: release the views so their pending position and zoom are written too.
          const released = this.releaseViews();
          await flushAllBounded();
          await released;
          await this.notes?.flushAll();
          const store = this.store;
          if (store && !store.isClosed) await store.flush();
        }),
      ),
    );
    // Reload, or a quit that skips the tasks: best effort, the window may go before the writes land.
    p.registerDomEvent(window, 'beforeunload', () => {
      void flushAll().then(async () => {
        await this.notes?.flushAll();
        const store = this.store;
        if (store && !store.isClosed) return store.flush();
      });
    });
  }

  /**
   * The plugin unloads. Obsidian has already closed the views (the registerView cleanup) but their teardowns
   * are still in flight: each is finished now, while the backend is installed, so the reading position and
   * unsent thought text are written. Resolves once the books have stopped (the store written and closed).
   */
  unload(): Promise<void> {
    this.unloading = true;
    this.notes?.ending();
    const released = this.releaseViews();
    const tail = (async () => {
      try {
        await flushAllBounded();
        await released;
        bodySaves.stopRetries();
        await this.books.stop();
      } catch (e) {
        console.error('marknest: saving the books on unload failed', e);
      } finally {
        // This instance's own module state (each load evaluates main.js afresh).
        setBackend(null);
        setPdfjs(null);
      }
    })();
    handOff(tail);
    return tail;
  }

  // ---- the store (StoreWatcher) ----

  started(store: BookStore): void {
    this.store = store;
    setBackend(
      new VaultBackend(store, {
        readBytes: (path) => this.readBytes(path),
        confirm: (message, opts) => confirmModal(this.app, message, opts),
      }),
    );
    // Another device's changes merged into a loaded book: a reader open on it reads it again.
    this.stopExternal = store.onExternalChange((bookId) => this.editedElsewhere(bookId));
    this.applyPdfClaim();
  }

  async closing(): Promise<void> {
    // No PDF or EPUB opens here any more.
    this.setPdfDefault(false);
    this.setEpubDefault(false);
    // An unload has released the views and sent their text already (unload), and leaves their tabs to
    // Obsidian, which brings them back after a plugin update.
    if (this.unloading) return;
    // The books went off (or an import writes): the views are released, so their last writes reach the
    // store, and their tabs close.
    const released = this.releaseViews();
    await flushAllBounded().catch(() => {});
    await released;
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) leaf.detach();
  }

  closed(): void {
    this.stopExternal?.();
    this.stopExternal = null;
    this.store = null;
    setBackend(null);
    // After the store's last write: a body save in flight then has landed or failed by now.
    const failed = bodySaves.failedCount();
    if (failed > 0) {
      new Notice(
        `Marknest couldn't save the text of ${failed} ${failed === 1 ? 'thought' : 'thoughts'} before ${this.unloading ? 'it was turned off' : 'the books were turned off'}; that text is not in the vault.`,
        0,
      );
    }
  }

  inUse(): boolean {
    return this.views.size > 0 || this.app.workspace.getLeavesOfType(VIEW_TYPE).length > 0;
  }

  /** The books open in a reader view. */
  openBookIds(): string[] {
    return [...this.views].map((v) => v.bookId).filter((id): id is string => !!id);
  }

  // ---- for the plugin ----

  /**
   * A reader command for the book in focus (Marknest's New thought and Open notebook): null when no reader is
   * in focus, else whether it can run (`checking`) or ran.
   */
  inBook(cmd: ReaderCommand, checking: boolean): boolean | null {
    const view = this.activeView();
    if (!view) return null;
    const run = view.commands.current;
    return run ? run(cmd, checking) : false;
  }

  /** Book files moved (the store has followed): the open views show the new names. */
  refreshViews(): void {
    for (const v of this.readerViews()) v.refreshBook();
  }

  /**
   * "Open PDFs in Marknest" changed, or the books went on or off: .pdf goes to Marknest or back, and .epub
   * (which no setting holds back: Obsidian can't open it at all) with the books.
   */
  applyPdfClaim(): void {
    if (!this.layoutReady) return;
    this.setPdfDefault(this.books.running && this.settings.openPdfs());
    this.setEpubDefault(this.books.running);
  }

  /**
   * Opens `file` in Marknest, reusing a reader that already shows it; `location` jumps there. `openIn`: false
   * uses the active leaf, a pane type ('tab' for ⌘/Ctrl- or middle-click) a new one.
   */
  async openInMarknest(file: TFile, location: Location | null = null, openIn: PaneType | false = false): Promise<void> {
    if (!this.books.running) {
      new Notice(BOOKS_OFF);
      return;
    }
    const open = this.readerViews().find((v) => v.file?.path === file.path);
    if (open) {
      await this.app.workspace.revealLeaf(open.leaf);
      if (location) open.navigate(location);
      return;
    }
    // A reader tab of this file that is still deferred (a background tab since startup): reveal it, which
    // loads it, rather than opening a second tab of the same book.
    const deferred = this.deferredReaderLeaf(file.path);
    if (deferred) {
      await this.app.workspace.revealLeaf(deferred);
      if (!location) return;
      if (deferred.view instanceof MarginView) deferred.view.navigate(location);
      else await deferred.setViewState({ type: VIEW_TYPE, state: { file: file.path, loc: serializeLocation(location) }, active: true });
      return;
    }
    const leaf = this.app.workspace.getLeaf(openIn);
    await leaf.setViewState({ type: VIEW_TYPE, state: { file: file.path }, active: true });
    if (!location) return;
    // Through navigate, not state.loc: an explicit jump flashes even at the book's stored position,
    // which a `loc` in the view state skips (that is a restored layout).
    if (leaf.view instanceof MarginView) leaf.view.navigate(location);
    // Not a reader yet (a deferred leaf): the view state carries the jump to it instead of dropping it.
    else await leaf.setViewState({ type: VIEW_TYPE, state: { file: file.path, loc: serializeLocation(location) }, active: true });
  }

  /**
   * `obsidian://marknest?file=<vault path>&loc=<Location JSON>`: opens the PDF in Marknest (an open reader of
   * it is reused) and jumps there with a flash. No usable `loc`: the book opens where it was left.
   */
  async openLink(params: ObsidianProtocolData): Promise<void> {
    if (!this.books.running) {
      new Notice(BOOKS_OFF);
      return;
    }
    const target = parseMarginParams(params);
    if (!target) {
      new Notice('Marknest: this link names no file.');
      return;
    }
    // A hand-written link may say `/Books/x.pdf` or `Books\x.pdf`.
    const file = this.app.vault.getFileByPath(normalizePath(target.file));
    if (!file) {
      new Notice(`Marknest can't find ${target.file} in this vault.`);
      return;
    }
    if (!isBook(file)) {
      new Notice(`Marknest opens PDF and EPUB books only; ${target.file} is not one.`);
      return;
    }
    await this.openInMarknest(file, target.location);
  }

  /** The reader views in the workspace. */
  readerViews(): MarginView[] {
    return this.app.workspace
      .getLeavesOfType(VIEW_TYPE)
      .map((l) => l.view)
      .filter((v): v is MarginView => v instanceof MarginView);
  }

  // ---- inside ----

  private activeView(): MarginView | null {
    return this.app.workspace.getActiveViewOfType(MarginView);
  }

  /** Releases every live reader view (closing ones too); resolves once their teardowns have finished. */
  private releaseViews(): Promise<void> {
    return Promise.all([...this.views].map((v) => v.release())).then(() => undefined);
  }

  /** Obsidian's pdf.js, loaded once (the first PDF, or the shelf's first thumbnail). */
  loadPdf(): Promise<void> {
    if (!this.pdfReady) {
      const ready = loadPdfJs().then(
        (lib) => setPdfjs(lib, OBSIDIAN_PDF_OPTIONS),
        (e: unknown) => {
          throw new MarginError(`Marknest couldn't load Obsidian's PDF engine, so it can't show PDFs: ${String(e)}`);
        },
      );
      // A later open tries again.
      ready.catch(() => {
        if (this.pdfReady === ready) this.pdfReady = null;
      });
      this.pdfReady = ready;
    }
    return this.pdfReady;
  }

  /** A vault file's bytes (a book's). */
  async readBytes(path: string): Promise<ArrayBuffer> {
    const file = this.app.vault.getFileByPath(path);
    if (!file) throw new MarginError(`Marknest can't find ${path} in this vault.`);
    return this.app.vault.readBinary(file);
  }

  /** Changes to a book made elsewhere (another device, the shelf's notes hub): a reader open on it shows them. */
  editedElsewhere(bookId: string): void {
    for (const v of this.readerViews()) if (v.bookId === bookId) v.externalEdit();
  }

  private inWorkspace(leaf: WorkspaceLeaf): boolean {
    let found = false;
    this.app.workspace.iterateAllLeaves((l) => {
      if (l === leaf) found = true;
    });
    return found;
  }

  /** A leaf whose saved state is a reader of `path` but that holds no reader yet (deferred). */
  private deferredReaderLeaf(path: string): WorkspaceLeaf | null {
    let found: WorkspaceLeaf | null = null;
    this.app.workspace.iterateAllLeaves((leaf) => {
      if (found || leaf.view instanceof MarginView) return;
      const vs = leaf.getViewState();
      if (vs.type === VIEW_TYPE && vs.state?.file === path) found = leaf;
    });
    return found;
  }

  private addOpenItem(menu: Menu, file: TAbstractFile): void {
    if (!this.books.running || !(file instanceof TFile) || !isBook(file)) return;
    menu.addItem((item) => item.setTitle(OPEN_IN_MARKNEST).setIcon('book-open').onClick(() => void this.openInMarknest(file)));
  }

  private registry(): Partial<PdfViewRegistry> | undefined {
    return (this.app as unknown as { viewRegistry?: Partial<PdfViewRegistry> }).viewRegistry;
  }

  /**
   * "Open PDFs in Marknest": while on, Obsidian's view registry maps .pdf to Marknest, so every PDF opens here
   * directly (file list, switcher, links). Off, .pdf goes back to Obsidian's own viewer. Only ever swapped
   * between Obsidian's viewer and Marknest: another plugin's claim on .pdf (Readside's) is left alone.
   * app.viewRegistry is internal (not in the typings) but stable; a missing or changed registry leaves PDFs
   * with Obsidian, and Marknest reachable through "Open in Marknest".
   */
  private setPdfDefault(on: boolean): void {
    const registry = this.registry();
    if (!registry?.getTypeByExtension || !registry.registerExtensions || !registry.unregisterExtensions) return;
    const want = on ? VIEW_TYPE : OBSIDIAN_PDF_VIEW;
    const current = registry.getTypeByExtension('pdf');
    this.pdfMapped = current === VIEW_TYPE;
    if (current === want) return;
    if (current !== undefined && current !== VIEW_TYPE && current !== OBSIDIAN_PDF_VIEW) return;
    try {
      registry.unregisterExtensions(['pdf']);
      registry.registerExtensions(['pdf'], want);
      this.pdfMapped = want === VIEW_TYPE;
    } catch (e) {
      this.pdfMapped = false;
      console.warn('marknest: could not change which view opens PDFs', e);
      try {
        if (registry.getTypeByExtension('pdf') === undefined) registry.registerExtensions(['pdf'], OBSIDIAN_PDF_VIEW);
      } catch {
        /* leave it */
      }
    }
  }

  /**
   * .epub to Marknest while the books are on (Obsidian has no EPUB viewer), and only when no plugin has it:
   * another one's claim (Readside's) is left alone, now and when it is handed back. Off, it goes back to
   * nobody, and an EPUB opens through "Open in Marknest" again. Without a usable registry, it always does.
   */
  private setEpubDefault(on: boolean): void {
    const registry = this.registry();
    if (!registry?.getTypeByExtension || !registry.registerExtensions || !registry.unregisterExtensions) return;
    const current = registry.getTypeByExtension('epub');
    try {
      if (on && current === undefined) registry.registerExtensions(['epub'], VIEW_TYPE);
      else if (!on && current === VIEW_TYPE) registry.unregisterExtensions(['epub']);
    } catch (e) {
      console.warn('marknest: could not change which view opens EPUBs', e);
    }
  }

  /** "Open PDFs in Marknest" is on and may act: every plugin has loaded and the books are on. */
  private wantsPdfs(): boolean {
    return this.layoutReady && this.books.running && this.settings.openPdfs();
  }

  /**
   * A PDF that opened in Obsidian's viewer may be taken over only when the mapping could not be made: .pdf is
   * still Obsidian's (or the registry can't be read and nothing was mapped). Never when it is Marknest's (it
   * opens here by itself, so a leaf in the viewer is one the user chose) or another plugin's.
   */
  private mayTakeOver(): boolean {
    const registry = this.registry();
    if (typeof registry?.getTypeByExtension !== 'function') return !this.pdfMapped;
    return registry.getTypeByExtension('pdf') === OBSIDIAN_PDF_VIEW;
  }

  /**
   * "Open PDFs in Marknest" on, and .pdf could not be mapped: the PDF that just opened in Obsidian's viewer,
   * in the active leaf, switches to Marknest at the page the viewer was asked for. Other leaves (other
   * windows, a restored layout) stay.
   */
  private async takeOver(file: TFile | null): Promise<void> {
    // file-open also fires on every tab switch: forget leaves that no longer show what the user kept in the viewer.
    this.pruneKeptInViewer();
    if (!this.wantsPdfs() || !isPdf(file) || !this.mayTakeOver()) return;
    // Obsidian announces file-open while the PDF tab is still loading (its view may not hold the file yet,
    // and a click in the explorer activates the leaf only afterwards), so the leaf is found by the state
    // Obsidian is opening, and looked for again for a moment.
    for (const wait of TAKE_OVER_RETRY_MS) {
      if (wait) await new Promise((r) => window.setTimeout(r, wait));
      if (!this.wantsPdfs() || !this.mayTakeOver()) return;
      const leaf = this.pdfLeafFor(file.path);
      if (!leaf) continue;
      // The user switched this leaf to the viewer for this file: it stays while it shows it.
      if (this.keptInViewer.get(leaf) === file.path) return;
      const state: Record<string, unknown> = { file: file.path };
      const page = requestedPage(leaf);
      if (page) state.loc = serializeLocation(pdfLocation({ page, start: 0, end: 0 }));
      await leaf.setViewState({ type: VIEW_TYPE, state, active: true });
      return;
    }
  }

  /** Drops kept leaves that now show another file or another view type (or have left the workspace's view). */
  private pruneKeptInViewer(): void {
    this.app.workspace.iterateAllLeaves((leaf) => {
      const kept = this.keptInViewer.get(leaf);
      if (kept === undefined) return;
      const vs = leaf.getViewState();
      const file = (vs.state as { file?: unknown } | undefined)?.file ?? (leaf.view as FileView | undefined)?.file?.path;
      if (vs.type !== OBSIDIAN_PDF_VIEW || file !== kept) this.keptInViewer.delete(leaf);
    });
  }

  /** The leaf that is opening `path` in Obsidian's PDF viewer: the active (or most recent) leaf only. */
  private pdfLeafFor(path: string): WorkspaceLeaf | null {
    const ws = this.app.workspace;
    const showing = (leaf: WorkspaceLeaf | null | undefined): leaf is WorkspaceLeaf => {
      if (!leaf) return false;
      const vs = leaf.getViewState();
      if (vs.type !== OBSIDIAN_PDF_VIEW) return false;
      const file = (vs.state as { file?: unknown } | undefined)?.file ?? (leaf.view as FileView | undefined)?.file?.path;
      return file === path;
    };
    const active = ws.getActiveViewOfType(FileView)?.leaf ?? null;
    if (showing(active)) return active;
    const recent = ws.getMostRecentLeaf();
    return showing(recent) ? recent : null;
  }
}

/** The page a pdf leaf was opened at: `page` in its state, or a `#page=N` subpath in its state or ephemeral state. */
function requestedPage(leaf: WorkspaceLeaf): number | null {
  const fromSubpath = (v: unknown) => {
    const m = typeof v === 'string' ? /[#&]page=(\d+)/.exec(v) : null;
    return m ? Number(m[1]) : null;
  };
  const state = leaf.getViewState().state ?? {};
  const eState = (leaf.getEphemeralState() ?? {}) as Record<string, unknown>;
  for (const s of [eState, state]) {
    const page = typeof s.page === 'number' ? s.page : fromSubpath(s.subpath);
    if (page && Number.isInteger(page) && page >= 1) return page;
  }
  return null;
}
