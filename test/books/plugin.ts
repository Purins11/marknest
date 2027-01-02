// A plugin for the book tests: Marknest's book part (src/main.ts), and only that, built as main.ts builds it,
// under the Readside fork's Obsidian stand-in. main.ts also runs the notes, which this stand-in doesn't model.
import { normalizePath, Notice, Plugin, type App, type PluginManifest } from 'obsidian';
import { confirmModal } from '../../src/books/confirmModal';
import { BookFeature } from '../../src/books/feature';
import type { ImportAdapter } from '../../src/books/importReadside';
import { afterPreviousInstance, BookReader } from '../../src/books/reader';
import { BookShelf } from '../../src/books/shelf/bookShelf';
import type { CoverManager } from '../../src/books/covers/covers';
import { defaultPicturesFolder, readBookSettings, type BookSettings } from '../../src/books/settings';
import type { BookStore } from '../../src/books/store/bookStore';
import type { MoveAdapter } from '../../src/books/store/booksFolder';
import type { TranslateHost } from '../../src/books/translate/types';
import { manifest as testManifest } from './helpers';

/** Where the test plugin keeps its books (BOOK_FOLDER.data). */
export const BOOKS = 'Marknest data/books';

export class BooksPlugin extends Plugin {
  settings!: BookSettings;
  books!: BookFeature;
  reader!: BookReader;
  shelf!: BookShelf;
  /** The covers' thumbnail delay, set before onload (the fork's plugin field; COVER_DELAY_MS when not set). */
  coverDelayMs: number | undefined = undefined;
  /** The covers, while the books are on (the fork's plugin field). */
  get covers(): CoverManager {
    const covers = this.shelf.coverManager;
    if (!covers) throw new Error('the books are off');
    return covers;
  }
  /** The store, once `ready` has resolved (the books are on unless savedData says otherwise). */
  store!: BookStore;
  ready: Promise<void> = Promise.resolve();
  /** The translate host the reader gets (main.ts: the notes' Google provider, translate/bookHost.ts); none by default. */
  translation: TranslateHost | null = null;
  /** The unload's last writes (BookReader.unload). */
  unloading: Promise<void> = Promise.resolve();

  constructor(app: App, manifest: PluginManifest = testManifest) {
    super(app, manifest);
  }

  async onload(): Promise<void> {
    // The books are on in these tests unless the saved settings say otherwise.
    this.settings = readBookSettings({ booksEnabled: true, ...((await this.loadData()) as Record<string, unknown> | null) });
    this.books = new BookFeature({
      adapter: this.app.vault.adapter as unknown as MoveAdapter & ImportAdapter,
      root: normalizePath(`${this.app.vault.configDir}/plugins/${this.manifest.id}`),
      configDir: this.app.vault.configDir,
      pathExists: (p) => this.app.vault.getAbstractFileByPath(p) !== null,
      notice: (m) => new Notice(m, 0),
      saveFolder: async (folder) => {
        this.settings.bookDataFolder = folder;
        await this.saveSettings();
      },
      confirm: (title, lines, okLabel) => confirmModal(this.app, lines, { title, okLabel }),
      notesFolder: () => this.settings.bookNotesFolder,
    });
    await afterPreviousInstance();
    if (this.settings.booksEnabled) this.books.start(this.settings.bookDataFolder);
    this.reader = new BookReader(this, this.books, {
      openPdfs: () => this.settings.openPdfsInMarknest,
      copyBoxOnDraw: () => this.settings.copyBoxImageOnDraw,
      translate: () => this.translation,
      notes: {
        enabled: () => this.settings.bookNotesEnabled,
        folder: () => this.settings.bookNotesFolder,
        picturesFolder: () => this.settings.boxImagesFolder || defaultPicturesFolder(this.settings.bookNotesFolder),
      },
    });
    this.reader.load();
    this.shelf = new BookShelf(this, this.books, this.reader);
    this.shelf.coverDelayMs = this.coverDelayMs;
    this.shelf.load();
    // The reader's Shelf button goes through openShelf, as in the fork's plugin.
    this.reader.showShelf = () => void this.openShelf();
    this.ready = this.books.loaded().then((s) => {
      if (s) this.store = s;
    });
    this.registerEvent(this.app.vault.on('modify', (f) => this.books.fileChanged(f.path)));
    this.registerEvent(this.app.vault.on('create', (f) => this.books.fileChanged(f.path)));
    this.registerEvent(
      this.app.vault.on('rename', (f, oldPath) => void this.books.renamed(f.path, oldPath).then(() => this.reader.refreshViews())),
    );
    this.registerEvent(this.app.vault.on('delete', (f) => void this.books.deleted(f.path)));
  }

  /** The fork's plugin method: shows the shelf. */
  openShelf(): Promise<void> {
    return this.shelf.open();
  }

  onunload(): void {
    this.shelf.ending();
    this.unloading = this.reader.unload();
  }

  /** As the settings tab does: saved, and where PDFs open follows at once. */
  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
    this.reader.applyPdfClaim();
  }

  /** As the settings tab's toggle does (main.ts booksSetting.setEnabled). */
  async setBooks(on: boolean): Promise<string | null> {
    if (on) {
      const error = this.books.start(this.settings.bookDataFolder);
      if (error) return error;
      this.ready = this.books.loaded().then((s) => {
        if (s) this.store = s;
      });
    } else await this.books.stop();
    this.settings.booksEnabled = on;
    await this.saveSettings();
    return null;
  }

  get host() {
    return this.reader.host;
  }

  get views() {
    return this.reader.views;
  }

  openInMarknest(...args: Parameters<BookReader['openInMarknest']>): Promise<void> {
    return this.reader.openInMarknest(...args);
  }

  /** Opening a book waits, as for a slow store, until the returned function is called. */
  holdStore(): () => void {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const loaded = this.books.loaded.bind(this.books);
    this.books.loaded = async () => {
      await gate;
      return loaded();
    };
    return release;
  }
}
