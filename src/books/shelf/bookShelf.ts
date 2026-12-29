// The shelf and the book covers, as a part of Marknest's plugin that works only while the books are on: the shelf
// view (shelf/ShelfView.tsx) and the ways into it (the ribbon button and "Open shelf"), the covers' manager
// (covers/covers.ts) on the book feature's store, the chosen covers kept for every device (covers/coverRecords.ts),
// the notes hub's Inbox marks kept for every device (shelf/inboxMarks.ts), and the vault events that change a cover
// or bring marks. The host the view gets, the shelf's opening and the cover setup follow
// the Readside fork's obsidian/src/main.ts at commit 51f9634 (shelfHost with its hub writes and link suggestions,
// openShelf, the CoverManager it builds).
// Readside: https://github.com/bilskyi/obsidian-readside. Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// The records of the chosen covers, and how they reach each device's index, and the Inbox marks' files are
// Marknest's own. A cover picture taken away goes where the user's deletion setting says (FileManager.trashFile).
import { Notice, type Plugin, type TAbstractFile, type TFile } from 'obsidian';
import { COMMAND } from '../../names';
import { ensureFolders } from '../boxImages/boxImages';
import { isCoverImage, showCoverMenu } from '../covers/coverMenu';
import { CoverRecords } from '../covers/coverRecords';
import { CoverManager, type CoverView } from '../covers/covers';
import { epubCoverWebp } from '../covers/epubCover';
import { COVER_QUALITY, COVER_WIDTH, renderFirstPage } from '../covers/thumbnail';
import type { BookFeature, StoreWatcher } from '../feature';
import { backend } from '../lib/backend';
import { suggestNotes, suggestTags } from '../linkSuggest';
import { isBook, PdfPicker, recentFirst } from '../open';
import { BOOKS_OFF, type BookReader } from '../reader';
import { pdfjs, pdfjsDocOptions } from '../renderers/pdf/pdfjsProvider';
import type { BookStore } from '../store/bookStore';
import { COVER_EXTENSIONS } from '../store/types';
import { InboxMarks } from './inboxMarks';
import { SHELF_VIEW_TYPE, ShelfView, type ShelfHost } from './ShelfView';

/** The ribbon button's and the command's name. */
export const OPEN_SHELF = 'Open shelf';

const TILE: CoverView = { src: null, wantsThumb: false };
/** A path a cover image may have (a deleted file has no TFile left to ask). */
const COVER_IMAGE = new RegExp(`\\.(${COVER_EXTENSIONS.join('|')})$`, 'i');

export class BookShelf implements StoreWatcher {
  private store: BookStore | null = null;
  private covers: CoverManager | null = null;
  private records: CoverRecords | null = null;
  private marks: InboxMarks | null = null;
  private stopIndex: (() => void) | null = null;
  private ribbon: HTMLElement | null = null;
  /** The plugin unloads: Obsidian keeps the shelf's tabs for the next instance. */
  private unloading = false;
  /** Books whose saved choice was looked at since the store started (a book seen later is looked at then). */
  private readonly checked = new Set<string>();
  /** Record path → its pending read (Obsidian Sync writes in bursts: one read after the last). */
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  /** How long a record's vault events gather before it is read. */
  delayMs = 300;
  /** The thumbnails' delay (tests set it to 0). */
  coverDelayMs: number | undefined = undefined;

  constructor(
    private readonly plugin: Plugin,
    private readonly books: BookFeature,
    private readonly reader: BookReader,
  ) {}

  private get app() {
    return this.plugin.app;
  }

  /** Registers the view and the ways into it; called once, from the plugin's onload, after the reader's. */
  load(): void {
    const p = this.plugin;
    p.registerView(SHELF_VIEW_TYPE, (leaf) => new ShelfView(leaf, this.host));
    // The reader's Shelf button and its tab header's action; a book just opened gets its thumbnail meanwhile.
    this.reader.showShelf = () => void this.open();
    this.reader.bookOpened = (bookId) => this.covers?.request(bookId);
    this.ribbon = p.addRibbonIcon('library', 'Open Marknest shelf', () => void this.open());
    p.addCommand({
      id: COMMAND.openShelf,
      name: OPEN_SHELF,
      checkCallback: (checking) => {
        if (!this.books.running) return false;
        if (!checking) void this.open();
        return true;
      },
    });
    p.registerEvent(this.app.vault.on('create', (f: TAbstractFile) => this.vaultFile(f.path)));
    p.registerEvent(this.app.vault.on('modify', (f: TAbstractFile) => this.vaultFile(f.path)));
    p.registerEvent(this.app.vault.on('delete', (f: TAbstractFile) => this.vaultFile(f.path)));
    p.registerEvent(this.app.vault.on('rename', (f: TAbstractFile, oldPath: string) => void this.renamed(f.path, oldPath)));
    // A shelf tab left from a session with the books on: gone while they are off.
    this.app.workspace.onLayoutReady(() => {
      if (!this.books.running) this.detachViews();
    });
    this.books.watch(this);
    this.showRibbon();
  }

  /** The plugin unloads next (before the books stop): the shelf's tabs stay for the next instance. */
  ending(): void {
    this.unloading = true;
  }

  /** Shows the shelf: an open one is revealed, else it opens in a new tab. */
  async open(): Promise<void> {
    if (!this.books.running) {
      new Notice(BOOKS_OFF);
      return;
    }
    const open = this.app.workspace.getLeavesOfType(SHELF_VIEW_TYPE)[0];
    if (open) {
      await this.app.workspace.revealLeaf(open);
      return;
    }
    const leaf = this.app.workspace.getLeaf('tab');
    await leaf.setViewState({ type: SHELF_VIEW_TYPE, active: true });
    await this.app.workspace.revealLeaf(leaf);
  }

  /** The covers, while the books are on (tests). */
  get coverManager(): CoverManager | null {
    return this.covers;
  }

  // ---- the store (StoreWatcher) ----

  started(store: BookStore): void {
    this.store = store;
    this.checked.clear();
    const records = new CoverRecords(this.app.vault.adapter, () => store.booksDir);
    this.records = records;
    const covers = new CoverManager({
      adapter: this.app.vault.adapter,
      root: store.indexPath.slice(0, store.indexPath.lastIndexOf('/')),
      index: store,
      records,
      ready: async () => {
        await this.books.loaded();
        await this.reader.loadPdf();
      },
      readBytes: (path) => this.reader.readBytes(path),
      render: (bytes) => renderFirstPage(pdfjs(), pdfjsDocOptions(), bytes),
      renderEpub: (bytes) => epubCoverWebp(bytes, { width: COVER_WIDTH, quality: COVER_QUALITY }),
      pictures: {
        write: async (path, data) => {
          const vault = this.app.vault;
          const file = vault.getFileByPath(path);
          if (file) await vault.modifyBinary(file, data);
          else {
            await ensureFolders(vault, path.slice(0, path.lastIndexOf('/')));
            await vault.createBinary(path, data);
          }
        },
        remove: async (path) => {
          const file = this.app.vault.getFileByPath(path);
          if (file) await this.app.fileManager.trashFile(file);
        },
      },
      vaultImage: (path) => {
        const file = this.app.vault.getFileByPath(path);
        return isCoverImage(file) ? this.app.vault.getResourcePath(file) : null;
      },
      delayMs: this.coverDelayMs,
    });
    this.covers = covers;
    const marks = new InboxMarks(this.app.vault.adapter, () => store.booksDir);
    this.marks = marks;
    this.showRibbon();
    void this.books.loaded().then(async (s) => {
      if (s !== store || this.covers !== covers) return;
      // A book this device sees for the first time (opened, or another device's) takes its saved choice.
      this.stopIndex = store.onIndexChange(() => void this.lookAtRecords());
      await this.lookAtRecords();
      await marks.load().catch((e) => console.warn('marknest: could not read the Inbox marks', e));
      // Thumbnails of books the index no longer has, and writes cut short, go.
      await covers.sweep().catch((e) => console.warn('marknest: could not tidy the covers folder', e));
    });
  }

  async closing(): Promise<void> {
    // The books went off (or an import writes): the shelf's tabs close. An unload leaves them to Obsidian.
    if (!this.unloading) this.detachViews();
  }

  closed(): void {
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
    this.stopIndex?.();
    this.stopIndex = null;
    this.covers?.dispose();
    this.covers = null;
    this.records = null;
    this.marks = null;
    this.store = null;
    this.showRibbon();
  }

  inUse(): boolean {
    return this.app.workspace.getLeavesOfType(SHELF_VIEW_TYPE).length > 0;
  }

  // ---- covers ----

  /** Every book not looked at yet takes its saved choice, if it has one. */
  private async lookAtRecords(): Promise<void> {
    const { store, covers, records } = this;
    if (!store || !covers || !records) return;
    for (const bookId of store.bookIds()) {
      if (this.checked.has(bookId)) continue;
      this.checked.add(bookId);
      const cover = await records.read(bookId);
      if (this.covers !== covers) return;
      if (cover !== undefined) await covers.adopt(bookId, cover).catch((e) => console.warn(`marknest: could not take the cover of ${bookId}`, e));
    }
  }

  /** A vault file was created, changed or deleted: a saved choice is read again; an image may be a cover. */
  private vaultFile(path: string): void {
    const { covers, records, marks } = this;
    if (!covers || !records) return;
    const marked = marks?.idOf(path) ?? null;
    if (marked !== null) {
      this.soon(path, () => {
        if (this.marks === marks && marks) void marks.arrived(marked);
      });
      return;
    }
    const bookId = records.idOf(path);
    if (bookId !== null) {
      this.readRecordSoon(path, bookId);
      return;
    }
    if (COVER_IMAGE.test(path)) covers.imagesChanged();
  }

  /** `run` once `path`'s vault events have stopped for delayMs. */
  private soon(path: string, run: () => void): void {
    const prev = this.timers.get(path);
    if (prev !== undefined) clearTimeout(prev);
    this.timers.set(
      path,
      setTimeout(() => {
        this.timers.delete(path);
        run();
      }, this.delayMs),
    );
  }

  private readRecordSoon(path: string, bookId: string): void {
    const covers = this.covers;
    this.soon(path, () => {
      const records = this.records;
      if (!records || this.covers !== covers || !covers) return;
      void records
        .read(bookId)
        .then((cover) => (cover !== undefined && this.covers === covers ? covers.adopt(bookId, cover) : undefined))
        .catch((e) => console.warn(`marknest: could not read the cover chosen for ${bookId}`, e));
    });
  }

  /** A vault file or folder moved: a cover chosen from an image there follows it; the cards look again. */
  private async renamed(path: string, oldPath: string): Promise<void> {
    const covers = this.covers;
    if (!covers) return;
    try {
      await this.books.loaded();
      if (this.covers !== covers) return;
      await covers.moved(oldPath, path);
    } catch (e) {
      console.warn(`marknest: a cover could not follow the move of ${oldPath}`, e);
    }
    covers.imagesChanged();
  }

  // ---- the view ----

  /** The shelf reads the index (and, in the background, book files) through this; one object, so its views share it. */
  readonly host: ShelfHost = {
    source: {
      entries: () => this.store?.shelfEntries() ?? [],
      // Uncached: search and the lists look at a book without keeping it in the store's memory.
      file: (bookId) => (this.store ? this.store.peekFile(bookId) : Promise.reject(new Error(BOOKS_OFF))),
      subscribe: (onChange) => {
        const store = this.store;
        const covers = this.covers;
        if (!store || !covers) return () => {};
        const offBooks = store.onChange((bookId) => onChange(bookId));
        const offIndex = store.onIndexChange(() => onChange());
        // A cover changed: the cards redraw; no book is read again.
        const offCovers = covers.onChange(() => onChange());
        return () => {
          offBooks();
          offIndex();
          offCovers();
        };
      },
      cover: (entry) => this.covers?.view(entry) ?? TILE,
      requestCover: (bookId) => this.covers?.request(bookId),
      coverMenu: (bookId, title, at, opener) => {
        const covers = this.covers;
        if (!covers) return;
        showCoverMenu(this.app, covers, this.store?.entryOf(bookId)?.cover ?? null, { bookId, title }, at, opener);
      },
      // The notes hub writes through the reader's backend; a reader open on that book shows the change.
      hub: {
        writes: {
          saveThought: async (bookId, id, body) => {
            if (!this.store) throw new Error(BOOKS_OFF);
            await backend().updateThought(id, { body });
            this.reader.editedElsewhere(bookId);
          },
          createThought: async (bookId, anchorId, body) => {
            if (!this.store) throw new Error(BOOKS_OFF);
            const t = await backend().createThought({ bookId, anchorId, body });
            this.reader.editedElsewhere(bookId);
            return t.id;
          },
          markDone: (bookId, id, done) => {
            const marks = this.marks;
            if (!marks) return;
            void marks.mark(bookId, id, done).catch((e) => {
              console.warn('marknest: could not save the Inbox', e);
              new Notice(`Marknest couldn’t save the Inbox: ${e instanceof Error ? e.message : String(e)}`);
            });
          },
        },
        inboxDone: () => this.marks?.doneIds() ?? [],
        onInboxChange: (listener) => this.marks?.onChange(listener) ?? (() => {}),
      },
      linkSuggest: (query, session, kind) =>
        kind === 'tag' ? suggestTags(this.app, query, undefined, session) : suggestNotes(this.app, query, undefined, session),
    },
    ready: async () => {
      if (!(await this.books.loaded())) throw new Error(BOOKS_OFF);
    },
    openBook: (path, location, openIn = false) => {
      const file = this.app.vault.getFileByPath(path);
      if (!isBook(file)) {
        new Notice(`Marknest can't find ${path} in this vault.`);
        return;
      }
      void this.reader.openInMarknest(file, location, openIn);
    },
    pickPdf: () => void this.pick(),
  };

  private async pick(): Promise<void> {
    const store = await this.books.loaded();
    if (!store) return;
    const files = recentFirst(this.app.vault.getFiles(), store.openedAtByPath());
    new PdfPicker(this.app, files, (f: TFile) => void this.reader.openInMarknest(f)).open();
  }

  private detachViews(): void {
    for (const leaf of this.app.workspace.getLeavesOfType(SHELF_VIEW_TYPE)) leaf.detach();
  }

  /** The ribbon button shows only while the books are on. */
  private showRibbon(): void {
    if (this.ribbon) this.ribbon.style.display = this.books.running ? '' : 'none';
  }
}

