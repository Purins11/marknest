import { getLanguage, MarkdownView, normalizePath, Notice, Platform, Plugin, TFile, type WorkspaceLeaf } from 'obsidian';
import { confirmModal } from './books/confirmModal';
import { BookFeature } from './books/feature';
import { useVaultStorage } from './books/lib/deviceStorage';
import { afterPreviousInstance, BookReader } from './books/reader';
import { BookShelf } from './books/shelf/bookShelf';
import { defaultPicturesFolder, noteFolderError, picturesFolderError, readBookSettings } from './books/settings';
import { BOOK_FOLDER, COMMAND } from './names';
import { NOTEBOOK_BUTTON, showNotebookCount } from './notebook/headerButton';
import { NotebookHub } from './notebook/hub';
import { NOTEBOOK_VIEW, NotebookView } from './notebook/view';
import { ReadingSession, type Draft, type SessionHost } from './reader/session';
import { MarknestSettingTab, otherSettings, readSettings, settingsData, type BooksSettingHost, type MarknestSettings } from './settings';
import { BookTranslateHost } from './translate/bookHost';
import { GoogleTranslator } from './translate/google';
import { isLanguage, languages, targetFor } from './translate/languages';
import type { TranslateHost } from './translate/types';
import { newId } from './store/merge';
import { mayNeedRepair } from './store/format';
import { NoteStore } from './store/noteStore';
import type { Thought } from './store/types';

/**
 * Marknest: Readside-style highlights and thoughts in ordinary Markdown notes, kept in a block at the end
 * of each note.
 * Stage 1: the block (written, read, merged), and highlighting in the reading view: five colours, copy,
 * delete with undo.
 * Stage 2: notes on highlights, thoughts (on a highlight, a paragraph or the whole note), and the notebook
 * beside the note (on a phone, a drawer: the header's button, with the count on it).
 * Stage 3: Translate, with Google Cloud Translation (the key in Obsidian's SecretStorage).
 * Books (beta, off by default): their data, kept by Readside's book store (books/feature.ts),
 * the import of Readside's books (books/importReadside.ts), and Readside's PDF and EPUB reader
 * (books/reader.ts), which translates through the notes' provider (translate/bookHost.ts) and writes each
 * book's highlights and thoughts to a book note (books/notes), and the shelf of books with their covers
 * (books/shelf/bookShelf.ts).
 */
export default class MarknestPlugin extends Plugin {
  store!: NoteStore;
  private sessions = new Map<WorkspaceLeaf, ReadingSession>();
  private hub = new NotebookHub();
  /** Markdown views that have the notebook button in their header, and the buttons (removed on unload). */
  private withAction = new WeakMap<MarkdownView, HTMLElement>();
  private actions: HTMLElement[] = [];
  /** On a phone or tablet: each session's count kept on its view's notebook button, and how to stop it. */
  private counting = new Map<ReadingSession, () => void>();
  settings!: MarknestSettings;
  /** Settings in data.json that this version doesn't know: kept as they were (otherSettings). */
  private otherData: Record<string, unknown> = {};
  /** The one way to translate (TranslateProvider), for notes and books alike. */
  private google = new GoogleTranslator({
    // Read from Obsidian's SecretStorage on every request; the settings hold only the secret's name.
    apiKey: () => {
      const id = this.settings.googleApiKeySecret;
      return id ? this.app.secretStorage.getSecret(id) : null;
    },
  });
  private translator: TranslateHost = {
    translate: (text, from, to, signal) => this.google.translate(text, from, to, signal),
    target: () => this.settings.translateTarget,
    setTarget: (code) => {
      if (!isLanguage(code)) return;
      this.settings.translateTarget = code;
      void this.saveSettings();
    },
    languages,
  };
  /** The book reader's translate host, over the same provider, target and languages as the notes'. */
  private bookTranslation = new BookTranslateHost({
    provider: this.google,
    target: () => this.translator.target(),
    setTarget: (code) => this.translator.setTarget(code),
    languages,
  });
  /** The books: on or off (Settings → Books); off, nothing of them runs. */
  private books!: BookFeature;
  /** The book reader: its view, and the ways into it; nothing opens while the books are off. */
  private reader!: BookReader;
  /** The shelf and the covers; shown only while the books are on. */
  private shelf!: BookShelf;
  private booksSetting: BooksSettingHost = {
    setEnabled: async (on) => {
      if (on) {
        const error = this.books.start(this.settings.bookDataFolder);
        if (error) return error;
      } else await this.books.stop();
      this.settings.booksEnabled = on;
      await this.saveSettings();
      return null;
    },
    move: (folder) => this.books.moveTo(this.settings.bookDataFolder, folder),
    inUse: () => this.books.booksDir,
    importReadside: () => this.books.importReadside(),
    setOpenPdfs: async (on) => {
      this.settings.openPdfsInMarknest = on;
      await this.saveSettings();
      this.reader.applyPdfClaim();
    },
    setCopyBoxImage: async (on) => {
      this.settings.copyBoxImageOnDraw = on;
      await this.saveSettings();
    },
    setNotesEnabled: async (on) => {
      this.settings.bookNotesEnabled = on;
      await this.saveSettings();
      if (on) await this.reader.notes?.turnedOn(this.reader.openBookIds());
    },
    moveNotes: async (folder) => {
      const from = this.notesFolder();
      const error = noteFolderError(folder, this.app.vault.configDir, this.settings.bookDataFolder);
      if (error) throw new Error(error);
      // Saved first: from now on every note is written there, whatever the move manages.
      this.settings.bookNotesFolder = folder;
      await this.saveSettings();
      return (await this.reader.notes?.moveFolder(from, folder)) ?? { moved: 0, stayed: 0 };
    },
    movePictures: async (folder) => {
      const from = this.picturesFolder();
      const error = picturesFolderError(folder, this.app.vault.configDir, this.settings.bookDataFolder);
      if (error) throw new Error(error);
      // Saved first, as the notes folder is: from now on every picture is made and looked for there.
      this.settings.boxImagesFolder = folder;
      await this.saveSettings();
      const to = this.picturesFolder();
      return { from, to, moved: (await this.reader.notes?.movePicturesFolder(from, to)) ?? false };
    },
  };
  private host: SessionHost = {
    openThought: (path, id, draft) => this.openThought(path, id, draft),
    openNotebook: (path, focusId) => void this.openNotebook(path, focusId),
    phone: Platform.isMobile,
    translator: this.translator,
    showDates: () => this.settings.showDates,
  };

  async onload(): Promise<void> {
    // What the reader remembers on this device is kept per vault (the browser's storage is every vault's).
    useVaultStorage(this.app);
    const data: unknown = await this.loadData();
    this.settings = readSettings(data, targetFor(getLanguage()));
    this.otherData = otherSettings(data);
    this.books = new BookFeature({
      adapter: this.app.vault.adapter,
      root: normalizePath(`${this.app.vault.configDir}/plugins/${this.manifest.id}`),
      configDir: this.app.vault.configDir,
      pathExists: (p) => this.app.vault.getAbstractFileByPath(p) !== null,
      notice: (m) => new Notice(m, 0),
      saveFolder: async (folder) => {
        const previous = this.settings.bookDataFolder;
        this.settings.bookDataFolder = folder;
        try {
          await this.saveSettings();
        } catch (e) {
          this.settings.bookDataFolder = previous;
          throw e;
        }
      },
      confirm: (title, lines, okLabel) => confirmModal(this.app, lines, { title, okLabel }),
      notesFolder: () => this.notesFolder(),
    });
    // A plugin update: the previous instance may still be writing its books. Obsidian awaits onload, so
    // the leaves wait too.
    await afterPreviousInstance();
    if (this.settings.booksEnabled) {
      const error = this.books.start(this.settings.bookDataFolder);
      // data.json edited by hand, or from another device: the books stay off until a folder that can be used is chosen.
      if (error) new Notice(`Marknest’s books are off: ${error} Choose another folder in Settings → Marknest → Book data folder.`, 0);
    }
    // After the books have started: registering the view reopens the reader tabs a plugin update left.
    this.reader = new BookReader(this, this.books, {
      openPdfs: () => this.settings.openPdfsInMarknest,
      copyBoxOnDraw: () => this.settings.copyBoxImageOnDraw,
      translate: () => this.bookTranslation,
      notes: { enabled: () => this.settings.bookNotesEnabled, folder: () => this.notesFolder(), picturesFolder: () => this.picturesFolder() },
    });
    this.reader.load();
    // After the reader: it releases the books' views first when the books stop.
    this.shelf = new BookShelf(this, this.books, this.reader);
    this.shelf.load();
    this.addSettingTab(new MarknestSettingTab(this.app, this, () => this.settings, () => this.saveSettings(), this.booksSetting, () => this.datesChanged()));
    const fileAt = (path: string): TFile => {
      const f = this.app.vault.getAbstractFileByPath(path);
      if (!(f instanceof TFile)) throw new Error(`${path} isn't in the vault`);
      return f;
    };
    this.store = new NoteStore({
      read: (path) => this.app.vault.read(fileAt(path)),
      process: async (path, fn) => {
        await this.app.vault.process(fileAt(path), fn);
      },
      notice: (m) => new Notice(m, 8000),
      now: () => new Date(),
    });

    this.registerView(
      NOTEBOOK_VIEW,
      (leaf) =>
        new NotebookView(leaf, {
          app: this.app,
          store: this.store,
          hub: this.hub,
          phone: Platform.isMobile,
          showDates: () => this.settings.showDates,
          session: (path) => this.sessionFor(path),
          navigate: (path, id) => this.navigate(path, id),
          addGeneral: (path) => this.addGeneralThought(path),
          back: () => this.app.workspace.rightSplit.collapse(),
          toText: (path) => this.focusNote(path),
        }),
    );

    this.app.workspace.onLayoutReady(() => this.syncViews());
    this.registerEvent(this.app.workspace.on('layout-change', () => this.syncViews()));
    this.registerEvent(this.app.workspace.on('file-open', () => this.syncViews()));
    this.registerEvent(this.app.workspace.on('active-leaf-change', () => this.syncViews()));

    this.addCommand({
      id: COMMAND.openNotebook,
      name: 'Open notebook',
      checkCallback: (checking) => {
        // A book in focus: its own notebook opens or closes.
        const inBook = this.reader.inBook('toggleNotebook', checking);
        if (inBook !== null) return inBook;
        if (!checking) void this.openNotebook(this.hub.get().path ?? this.app.workspace.getActiveFile()?.path ?? null);
        return true;
      },
    });
    this.addCommand({
      id: COMMAND.newThought,
      name: 'New thought',
      checkCallback: (checking) => {
        // A book in focus: a thought at its reading line.
        const inBook = this.reader.inBook('newThought', checking);
        if (inBook !== null) return inBook;
        const view = this.app.workspace.getActiveViewOfType(MarkdownView);
        const path = view?.file?.path;
        if (!view || !path) return false;
        if (checking) return true;
        const s = this.sessions.get(view.leaf);
        // The selection (with its menu open): a thought on it. Otherwise the paragraph at the reading line,
        // in a reading view; a general thought when the note is being edited.
        if (s && view.getMode() === 'preview') {
          if (!s.thoughtFromMenu()) s.addThoughtHere();
        } else this.addGeneralThought(path);
        return true;
      },
    });
    // A reading view that renders (a note opened, a mode switched, a section scrolled into view): repaint.
    this.registerMarkdownPostProcessor((_el, ctx) => {
      for (const s of this.sessions.values()) if (s.boundPath === ctx.sourcePath) s.schedule();
      if (![...this.sessions.values()].some((s) => s.boundPath === ctx.sourcePath)) queueMicrotask(() => this.syncViews());
    });

    this.registerEvent(
      this.app.vault.on('modify', (f) => {
        // A book file another device changed (Obsidian Sync): merged in, when the books are on.
        this.books.fileChanged(f.path);
        if (!(f instanceof TFile) || f.extension !== 'md') return;
        if (this.isWatched(f.path)) void this.store.reload(f.path);
        // git (a pull, a merge) left conflict markers in a note's block: repaired at once, open or not.
        else void this.app.vault.cachedRead(f).then((t) => (mayNeedRepair(t) ? this.store.repair(f.path) : false));
      }),
    );
    // A merge or rebase stopped while Obsidian was closed (on the phone, say): look through the notes once.
    this.app.workspace.onLayoutReady(async () => {
      const git = ['.git/MERGE_HEAD', '.git/rebase-merge', '.git/rebase-apply'];
      const stopped = await Promise.all(git.map((p) => this.app.vault.adapter.exists(p).catch(() => false)));
      if (stopped.some(Boolean)) void this.repairAll(false);
    });
    this.addCommand({
      id: COMMAND.importReadside,
      name: 'Import from Readside',
      checkCallback: (checking) => {
        if (!this.books.running) return false;
        if (!checking) void this.books.importReadside();
        return true;
      },
    });
    this.addCommand({
      id: COMMAND.repairGitConflicts,
      name: 'Repair git conflicts in highlights',
      callback: () => void this.repairAll(true),
    });
    this.registerEvent(
      this.app.vault.on('rename', (f, oldPath) => {
        // A book's file (or a folder of them) moved: its book follows, when the books are on, and its reader shows it.
        void this.books.renamed(f.path, oldPath).then(() => this.reader.refreshViews());
        if (!(f instanceof TFile)) return;
        this.store.rename(oldPath, f.path);
        this.hub.renamed(oldPath, f.path);
        this.syncViews();
      }),
    );
    this.registerEvent(
      this.app.vault.on('delete', (f) => {
        void this.books.deleted(f.path);
        if (f.path === this.hub.get().path) this.hub.showNote(null);
      }),
    );
    this.registerEvent(this.app.vault.on('create', (f) => this.books.fileChanged(f.path)));
  }

  /**
   * data.json changed outside this Obsidian (Obsidian Sync). The book settings chosen on the other device are
   * kept in the settings, so a save here doesn't put the old ones back, and are used from the next start;
   * until then this device's books stay as they are.
   */
  async onExternalSettingsChange(): Promise<void> {
    const data: unknown = await this.loadData();
    const next = readBookSettings(data && typeof data === 'object' ? (data as Record<string, unknown>) : {});
    const s = this.settings;
    const dates = readSettings(data, s.translateTarget).showDates;
    if (dates !== s.showDates) {
      s.showDates = dates;
      this.datesChanged();
    }
    // Copying a box's picture as it is drawn, and where PDFs open, need no restart; nor do the book notes: a new
    // folder's notes were moved there on the other device, and come through the sync.
    s.copyBoxImageOnDraw = next.copyBoxImageOnDraw;
    s.bookNotesEnabled = next.bookNotesEnabled;
    s.bookNotesFolder = next.bookNotesFolder;
    s.boxImagesFolder = next.boxImagesFolder;
    if (next.openPdfsInMarknest !== s.openPdfsInMarknest) {
      s.openPdfsInMarknest = next.openPdfsInMarknest;
      this.reader.applyPdfClaim();
    }
    if (next.booksEnabled === s.booksEnabled && next.bookDataFolder === s.bookDataFolder) return;
    s.booksEnabled = next.booksEnabled;
    s.bookDataFolder = next.bookDataFolder;
    const now = this.books.booksDir ? `its books stay in ${this.books.booksDir}` : 'its books stay off';
    new Notice(
      `Marknest’s book settings were changed on another device (books ${next.booksEnabled ? 'on' : 'off'}, data in ${next.bookDataFolder}). Restart Obsidian to use them here; until then ${now}.`,
      0,
    );
  }

  /** Dates turned on or off: the notebook and the reading views show it now. */
  private datesChanged(): void {
    this.hub.touch();
    for (const s of this.sessions.values()) s.schedule();
  }

  // ---- the notebook ----

  /** The reading session showing this note: the one in focus, or any. */
  private sessionFor(path: string): ReadingSession | null {
    const active = this.app.workspace.getActiveViewOfType(MarkdownView);
    const mine = active ? this.sessions.get(active.leaf) : undefined;
    if (mine?.boundPath === path) return mine;
    for (const [leaf, s] of this.sessions) {
      if (s.boundPath === path && leaf.view instanceof MarkdownView && leaf.view.getMode() === 'preview') return s;
    }
    for (const s of this.sessions.values()) if (s.boundPath === path) return s;
    return null;
  }

  /** The notebook beside the note (opened if closed; on a phone, its drawer), at this entry if given. */
  private async openNotebook(path: string | null, focusId?: string): Promise<void> {
    if (path) this.hub.showNote(path);
    let leaf: WorkspaceLeaf | null = this.app.workspace.getLeavesOfType(NOTEBOOK_VIEW)[0] ?? null;
    if (!leaf) {
      leaf = this.app.workspace.getRightLeaf(false);
      if (!leaf) return;
      await leaf.setViewState({ type: NOTEBOOK_VIEW, active: false });
    }
    await this.app.workspace.revealLeaf(leaf);
    if (focusId) this.hub.focus(focusId);
  }

  private openThought(path: string, _id: string, draft: Draft): void {
    this.hub.opened(path, draft);
    void this.openNotebook(path);
  }

  /** A thought on the whole note, made from the notebook or a command (no reading view needed). */
  private addGeneralThought(path: string): void {
    const now = new Date().toISOString();
    const t: Thought = { id: newId(), type: 'thought', body: '', createdAt: now, updatedAt: now };
    void this.store.load(path).then(() => {
      this.store.put(path, t);
      this.openThought(path, t.id, { thoughtId: t.id });
    });
  }

  /** From the notebook to the text: the note's reading view, scrolled to the entry (it flashes once). */
  private navigate(path: string, id: string): void {
    const s = this.sessionFor(path);
    if (!s) return;
    if (Platform.isMobile) this.app.workspace.rightSplit.collapse();
    for (const [leaf, x] of this.sessions) if (x === s) this.app.workspace.setActiveLeaf(leaf, { focus: !Platform.isMobile });
    // After the drawer has closed (the text's size is final).
    window.setTimeout(() => s.reveal(id), Platform.isMobile ? 250 : 0);
  }

  /** Esc in the notebook: the keyboard back to the note. */
  private focusNote(path: string): void {
    for (const leaf of this.app.workspace.getLeavesOfType('markdown')) {
      if (leaf.view instanceof MarkdownView && leaf.view.file?.path === path) {
        this.app.workspace.setActiveLeaf(leaf, { focus: true });
        return;
      }
    }
  }

  onunload(): void {
    useVaultStorage(null);
    for (const s of this.sessions.values()) this.endSession(s);
    this.sessions.clear();
    for (const el of this.actions) el.remove();
    this.actions = [];
    this.bookTranslation.close();
    this.google.clear();
    void this.store.flushAll();
    // The reader's views write their last positions, then the books stop; the next instance waits for it.
    this.shelf.ending();
    void this.reader.unload();
  }

  /** data.json: the target language and the key's secret name, never the key; settings it doesn't know stay. */
  /** The book notes folder: the setting, or the default when it can't be used (data.json edited by hand). */
  private notesFolder(): string {
    const folder = this.settings.bookNotesFolder;
    if (!noteFolderError(folder, this.app.vault.configDir, this.settings.bookDataFolder)) return folder;
    if (!this.warnedNotesFolder) console.warn(`marknest: the book notes folder ${folder} can't be used; the notes go to ${BOOK_FOLDER.notes}`);
    this.warnedNotesFolder = true;
    return BOOK_FOLDER.notes;
  }
  private warnedNotesFolder = false;

  /** The box pictures' folder: the setting, or the notes folder's `Marknest images` when none is chosen or it can't be used. */
  private picturesFolder(): string {
    const folder = this.settings.boxImagesFolder;
    if (folder && !picturesFolderError(folder, this.app.vault.configDir, this.settings.bookDataFolder)) return folder;
    if (folder && !this.warnedPicturesFolder) console.warn(`marknest: the box images folder ${folder} can't be used; the pictures go to the book notes folder`);
    if (folder) this.warnedPicturesFolder = true;
    return defaultPicturesFolder(this.notesFolder());
  }
  private warnedPicturesFolder = false;

  private async saveSettings(): Promise<void> {
    await this.saveData(settingsData(this.settings, this.otherData));
  }

  /** Repairs every note whose block git left with conflict markers; `report`: says how many. */
  private async repairAll(report: boolean): Promise<void> {
    let repaired = 0;
    const files = this.app.vault.getMarkdownFiles();
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      try {
        if (mayNeedRepair(await this.app.vault.cachedRead(f)) && (await this.store.repair(f.path))) repaired++;
      } catch {
        // A note that can't be read is left as it is.
      }
      // Let the app breathe between batches (a phone with a large vault).
      if (i % 50 === 49) await new Promise((r) => window.setTimeout(r, 0));
    }
    if (report || repaired) new Notice(repaired ? `Marknest repaired ${repaired} note${repaired === 1 ? '' : 's'} left with git conflicts in their highlights.` : 'Marknest found no git conflicts in highlights.');
  }

  /** A session's count on its view's notebook button. */
  private showCount(view: MarkdownView, s: ReadingSession): void {
    const button = this.withAction.get(view);
    if (button) showNotebookCount(button, s.getUi().count);
  }

  private endSession(s: ReadingSession): void {
    this.counting.get(s)?.();
    this.counting.delete(s);
    s.destroy();
  }

  private isWatched(path: string): boolean {
    for (const s of this.sessions.values()) if (s.boundPath === path) return true;
    return false;
  }

  /** One session per Markdown leaf, bound to the note it shows; the notebook follows the note in focus. */
  private syncViews(): void {
    // The note in focus; with the notebook (or another side panel) in focus, the last note that was.
    const shown = this.app.workspace.getActiveViewOfType(MarkdownView)?.file ?? this.app.workspace.getActiveFile();
    if (shown?.extension === 'md') this.hub.showNote(shown.path);
    const live = new Set<WorkspaceLeaf>();
    for (const leaf of this.app.workspace.getLeavesOfType('markdown')) {
      const view = leaf.view;
      if (!(view instanceof MarkdownView)) continue;
      const readingEl = view.previewMode?.containerEl;
      if (!readingEl) continue;
      live.add(leaf);
      let s = this.sessions.get(leaf);
      if (s && (s.rootEl !== readingEl || !s.rootEl.isConnected)) {
        this.endSession(s);
        s = undefined;
      }
      if (!s) {
        s = new ReadingSession(
          this.store,
          {
            readingEl,
            uiParent: view.containerEl,
            sections: () => renderedSections(view)?.map((x) => x.el) ?? null,
            scrollToSection: (el) => {
              const line = renderedSections(view)?.find((x) => x.el === el)?.line;
              if (line !== undefined) view.previewMode.applyScroll(line);
            },
          },
          this.host,
        );
        this.sessions.set(leaf, s);
        if (this.host.phone) {
          const counted = s;
          this.counting.set(counted, counted.subscribeUi(() => this.showCount(view, counted)));
        }
      }
      if (!this.withAction.has(view)) {
        const button = view.addAction('notebook-pen', NOTEBOOK_BUTTON, () => void this.openNotebook(view.file?.path ?? null));
        this.withAction.set(view, button);
        this.actions.push(button);
      }
      const path = view.file?.extension === 'md' ? view.file.path : null;
      s.bind(path);
      s.schedule();
    }
    for (const [leaf, s] of this.sessions) {
      if (!live.has(leaf)) {
        this.endSession(s);
        this.sessions.delete(leaf);
      }
    }
    // A reading view opened or closed: the notebook knows (or no longer knows) where its entries are.
    this.hub.touch();
  }
}

/**
 * The note's rendered sections, also those Obsidian keeps out of the page in a long note. Not in Obsidian's
 * published API (MarkdownPreviewView.renderer.sections): when it is missing, the page's sections are used.
 */
function renderedSections(view: MarkdownView): { el: Element; line: number | undefined }[] | null {
  const sections = (view.previewMode as unknown as { renderer?: { sections?: { el?: unknown; start?: { line?: unknown } }[] } }).renderer?.sections;
  if (!Array.isArray(sections) || sections.length === 0) return null;
  // Duck-typed: a section of a note in a pop-out window is an Element of that window, not of this one.
  if (!sections.every((s) => typeof (s.el as Element | null)?.matches === 'function')) return null;
  return sections.map((s) => ({ el: s.el as Element, line: typeof s.start?.line === 'number' ? s.start.line : undefined }));
}
