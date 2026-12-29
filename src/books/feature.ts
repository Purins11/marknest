// The books in Marknest, on or off (Settings → Marknest → Books). Off, none of this runs: no store, no folder
// read or written, no vault event looked at. On, Readside's book store (./store) keeps one file a book in the
// data folder's books/, which Obsidian Sync carries, and its index and backups in the plugin's folder, which
// belong to the device. How vault events reach the store, and the move of the data folder, follow the
// Readside fork's obsidian/src/main.ts at commit 51f9634 (bookFileChanged, booksFolderEvent, onRenamed,
// onDeleted, moveDataFolder). Readside: https://github.com/bilskyi/obsidian-readside.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// The import from Readside (importReadside), the store watchers (the reader, books/reader.ts, and the shelf,
// books/shelf/bookShelf.ts) and the covers chosen on the shelf and the Inbox marks moving with the data folder are
// Marknest's own.
import { copyCoverFolder, coversDirOf } from './covers/coverRecords';
import { hubDirOf } from './shelf/inboxMarks';
import {
  applyImport,
  checkImport,
  importedMessage,
  nothingMessage,
  nothingToImport,
  planImport,
  planLines,
  type ImportAdapter,
  type ImportPlaces,
  type ImportPlan,
  type ImportRefused,
} from './importReadside';
import { recoveryMessage } from './recoveryNotice';
import { BOOK_FOLDER } from '../names';
import { bookFolderError } from './settings';
import { BookStore, type StoreOptions } from './store/bookStore';
import { booksDirOf, copyBooksFolder, under, type BooksMoved, type MoveAdapter } from './store/booksFolder';
import { MarginError } from './store/errors';

export interface BookHost {
  /** The vault's adapter (`app.vault.adapter`). */
  adapter: MoveAdapter & ImportAdapter;
  /** The plugin's folder: the index and the backups, which belong to this device. */
  root: string;
  /** Obsidian's config folder (`app.vault.configDir`). */
  configDir: string;
  /** True when a vault path holds a file or a folder. */
  pathExists(path: string): boolean;
  /** A message that stays until it is dismissed. */
  notice(message: string): void;
  /** Saves the data folder setting. In a move it runs after the copy is checked, before the switch. */
  saveFolder(folder: string): Promise<void>;
  /** Asks the user (a modal): true for OK. */
  confirm(title: string, lines: string[], okLabel: string): Promise<boolean>;
  /** The book notes folder (normalised), which the data folder is kept apart from; BOOK_FOLDER.notes when not given. */
  notesFolder?(): string;
}

/** What a move did: null when nothing was copied (the folder was the same, or there were no book files yet). */
export type FolderMoved = BooksMoved | null;

/** Told as the books' store starts and stops: the reader (books/reader.ts) writes through it. */
export interface StoreWatcher {
  /** A store has started (it may still be loading); the books are on. */
  started(store: BookStore): void;
  /** The store closes next (the books go off, the plugin unloads, an import writes): what writes to it finishes first. */
  closing(): Promise<void>;
  /** The store has written what was waiting and closed. */
  closed(): void;
  /** Something of it is open that closes while an import writes (the import's question says so). */
  inUse?(): boolean;
}

export class BookFeature {
  private store: BookStore | null = null;
  private ready: Promise<void> = Promise.resolve();
  /** The data folder while the books are on (also while an import has the store off), else null. */
  private folder: string | null = null;
  /** An import is under way. */
  private importing = false;
  /** Book id → the pending merge of its file (vault events come in bursts: one merge after the last). */
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly watchers: StoreWatcher[] = [];
  /** How long a book file's vault events gather before it is merged. */
  delayMs = 300;

  /** `options`: for the tests (clock, ids, write delays); the folder and content ids are set here. */
  constructor(
    private readonly host: BookHost,
    private readonly options: Omit<StoreOptions, 'booksDir' | 'contentIds' | 'pathExists'> = {},
  ) {}

  /** `w` is told of every store from now on (and of the one running, if any). */
  watch(w: StoreWatcher): void {
    this.watchers.push(w);
    if (this.store) w.started(this.store);
  }

  /** True while the books are on. */
  get running(): boolean {
    return this.store !== null;
  }

  /** The books folder in use (`<data folder>/books`), or null when the books are off. */
  get booksDir(): string | null {
    return this.store?.booksDir ?? null;
  }

  /** The store once it has loaded, or null when the books are off. */
  async loaded(): Promise<BookStore | null> {
    const store = this.store;
    await this.ready.catch(() => undefined);
    return store === this.store ? store : null;
  }

  /**
   * Turns the books on, with their data in `folder` (normalised). Returns why the folder can't be used, and
   * then nothing starts; null once started (or when they were on already).
   */
  start(folder: string): string | null {
    if (this.store) return null;
    const error = this.folderError(folder);
    if (error) return error;
    this.folder = folder;
    // An import has the store off while it writes: the books start again when it is done.
    if (this.importing) return null;
    const store = new BookStore(this.host.adapter, this.host.root, {
      ...this.options,
      pathExists: (p) => this.host.pathExists(p),
      booksDir: booksDirOf(this.host.root, folder),
      // Two devices that open the same new file before a sync make one book, not two.
      contentIds: true,
    });
    // Anything load() repaired (a damaged book or index, books swept back) is named to the user.
    store.onRecovery((e) => this.host.notice(recoveryMessage(e)));
    this.store = store;
    this.ready = store.load();
    this.ready.catch((e) => this.host.notice(`Marknest couldn’t read its saved books: ${String(e)}`));
    for (const w of this.watchers) w.started(store);
    return null;
  }

  /** Why `folder` (normalised) can't hold the book data, or null. */
  private folderError(folder: string): string | null {
    return bookFolderError(folder, this.host.configDir, this.host.notesFolder?.() ?? BOOK_FOLDER.notes);
  }

  /** Turns the books off: what is waiting is written, then the store closes. Off already: nothing. */
  async stop(): Promise<void> {
    this.folder = null;
    await this.pause();
  }

  /** The store closes (what is waiting is written first); the folder stays, to start again. */
  private async pause(): Promise<void> {
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
    const store = this.store;
    if (!store) return;
    this.store = null;
    await this.ready.catch(() => undefined);
    for (const w of this.watchers) {
      try {
        await w.closing();
      } catch (e) {
        console.warn('marknest: could not close what was open of the books', e);
      }
    }
    try {
      await store.flush();
    } catch (e) {
      console.warn('marknest: could not write the books before turning them off', e);
    }
    store.close();
    for (const w of this.watchers) w.closed();
  }

  /** A vault file was created or changed. A book file (another device's copy, from Obsidian Sync) is merged in shortly. */
  fileChanged(path: string): void {
    const store = this.store;
    const dir = store?.booksDir;
    if (!store || !dir || !path.startsWith(`${dir}/`) || !path.endsWith('.json')) return;
    const id = path.slice(dir.length + 1, -'.json'.length);
    if (!id || id.includes('/')) return;
    const prev = this.timers.get(id);
    if (prev !== undefined) clearTimeout(prev);
    this.timers.set(
      id,
      setTimeout(() => {
        this.timers.delete(id);
        if (this.store !== store) return;
        void this.ready
          .then(() => store.syncFromDisk(id))
          .catch((e) => console.warn(`marknest: could not merge the changed book file ${path}`, e));
      }, this.delayMs),
    );
  }

  /** A vault file or folder moved: a book's file is followed; the book files themselves are not books. */
  async renamed(path: string, oldPath: string): Promise<void> {
    const store = this.store;
    if (!store) return;
    this.fileChanged(path);
    if (this.booksFolderEvent(oldPath, 'moved')) return;
    try {
      await this.ready;
      await store.renamePath(oldPath, path);
    } catch (e) {
      this.host.notice(`Marknest couldn’t follow the move of ${oldPath} to ${path}; its book stays under the old path: ${String(e)}`);
    }
  }

  /** A vault file or folder was deleted: the books under it are marked missing, their data kept. */
  async deleted(path: string): Promise<void> {
    const store = this.store;
    if (!store) return;
    if (this.booksFolderEvent(path, 'deleted')) return;
    try {
      await this.ready;
      await store.markMissing(path);
    } catch (e) {
      this.host.notice(`Marknest couldn’t mark the books under ${path} as missing: ${String(e)}`);
    }
  }

  /**
   * A vault event at or under the books folder is about book files, not books: true, nothing to follow. The
   * books folder itself, or a folder holding it, moved or deleted: the store keeps writing where it was, so
   * the user is told.
   */
  private booksFolderEvent(path: string, what: 'moved' | 'deleted'): boolean {
    const dir = this.store?.booksDir;
    if (!dir) return false;
    if (under(dir, path)) {
      this.host.notice(`Marknest keeps its book data in ${dir}, and ${path} was ${what}. Put it back there: Marknest goes on reading and writing ${dir}.`);
    }
    return under(path, dir);
  }

  /**
   * The book data moves from the folder `from` to `to` (both normalised): copy, check, then switch. The folder
   * it came from is left as it was. The setting is saved after the copy is checked and before the switch; a
   * failure leaves the books where they were, and the setting too. With the books off nothing writes the
   * files meanwhile, so they are copied and checked the same way, without a store.
   */
  async moveTo(from: string, to: string): Promise<FolderMoved> {
    if (this.importing) throw new MarginError('Marknest is importing from Readside; move the book data once that is done.');
    const error = this.folderError(to);
    if (error) throw new MarginError(error);
    const toDir = booksDirOf(this.host.root, to);
    const store = this.store;
    if (store) {
      await this.ready;
      if (store.booksDir === toDir) {
        await this.host.saveFolder(to);
        this.folder = to;
        return null;
      }
      const fromBooks = store.booksDir;
      const moved = await store.moveBooks(toDir, () => this.host.saveFolder(to));
      this.folder = to;
      await this.copyCovers(fromBooks, toDir);
      return moved;
    }
    const fromDir = booksDirOf(this.host.root, from);
    // A folder that can't be used (data.json edited by hand) never had books written to it: nothing to copy.
    if (fromDir === toDir || bookFolderError(from, this.host.configDir) || !(await this.host.adapter.exists(fromDir))) {
      await this.host.saveFolder(to);
      return null;
    }
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const moved = await copyBooksFolder(this.host.adapter, fromDir, toDir, stamp);
    await this.host.saveFolder(to);
    await this.copyCovers(fromDir, toDir);
    return moved;
  }

  /**
   * After the books moved: the covers chosen on the shelf, and the pictures pasted as covers, are copied beside them
   * (`<data folder>/covers`). A failure leaves them where they were, and the user is told; the books stay moved.
   */
  /** The chosen covers (covers/) and the notes hub's Inbox marks (hub/) go with the books, each folder on its own. */
  private async copyCovers(fromBooks: string, toBooks: string): Promise<void> {
    for (const [dirOf, what] of [
      [coversDirOf, 'the chosen covers'],
      [hubDirOf, 'the Inbox marks'],
    ] as const) {
      const from = dirOf(fromBooks);
      const to = dirOf(toBooks);
      try {
        await copyCoverFolder(this.host.adapter, from, to);
      } catch (e) {
        this.host.notice(`Marknest moved the book data, but couldn’t copy ${what} from ${from} to ${to} (${String(e)}). They are still in ${from}.`);
      }
    }
  }

  private places(booksDir: string): ImportPlaces {
    return { configDir: this.host.configDir, root: this.host.root, booksDir, pathExists: (p) => this.host.pathExists(p) };
  }

  /**
   * Imports Readside's books (importReadside.ts) once the user says yes to what it would do. The store is off
   * while Marknest's files are written, so nothing it holds overwrites them; it loads them when it starts again,
   * and then every book is checked against Readside's.
   */
  async importReadside(): Promise<void> {
    if (this.importing) return;
    const store = await this.loaded();
    if (!store) {
      this.host.notice('Turn the books on in Settings → Marknest → Books to import from Readside.');
      return;
    }
    this.importing = true;
    try {
      await store.flush();
      const booksDir = store.booksDir;
      const first = await planImport(this.host.adapter, this.places(booksDir));
      if ('refused' in first) {
        this.host.notice(first.refused);
        return;
      }
      if (nothingToImport(first)) {
        this.host.notice(nothingMessage(first));
        return;
      }
      const lines = planLines(first);
      if (this.watchers.some((w) => w.inUse?.())) lines.push('The books open in Marknest close while it imports.');
      if (!(await this.host.confirm('Import from Readside', lines, 'Import'))) return;
      if (this.store !== store) return; // turned off meanwhile
      await this.pause();
      let plan: ImportPlan | ImportRefused;
      try {
        // Planned again with the store off: the files may have changed while the question was open.
        plan = await planImport(this.host.adapter, this.places(booksDir));
        if (!('refused' in plan)) await applyImport(this.host.adapter, plan, this.places(booksDir), this.options.now?.() ?? new Date());
      } finally {
        this.importing = false;
        if (this.folder !== null) this.start(this.folder);
      }
      if ('refused' in plan) {
        this.host.notice(plan.refused);
        return;
      }
      await this.ready;
      this.host.notice(importedMessage(plan, await checkImport(this.host.adapter, plan, this.places(booksDir))));
    } catch (e) {
      this.host.notice(`Marknest couldn’t import from Readside (${String(e)}). Readside’s files were not changed; run the import again.`);
    } finally {
      this.importing = false;
      if (this.folder !== null && !this.store) this.start(this.folder);
    }
  }
}
