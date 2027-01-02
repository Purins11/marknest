// Settings → Marknest. The Google key setting follows the Readside fork's obsidian/src/settings.ts (Readside:
// https://github.com/bilskyi/obsidian-readside). Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
import { Notice, PluginSettingTab, SecretComponent, Setting, type App, type Plugin } from 'obsidian';
import type { FolderMoved } from './books/feature';
import { BOOK_KEYS, bookFolderError, defaultPicturesFolder, movedMessage, normalizeFolder, noteFolderError, picturesFolderError, readBookSettings, type BookSettings } from './books/settings';
import { isLanguage, languages } from './translate/languages';

export interface MarknestSettings extends BookSettings {
  /** The language Translate translates into (Google's code). */
  translateTarget: string;
  /**
   * The name of the Obsidian secret (SecretStorage) holding the Google API key; '' = none. The key itself is
   * never in the settings, so never in data.json.
   */
  googleApiKeySecret: string;
  /** Notes: the day each highlight and thought was made, in the notebook, the popover and the margin's marks. */
  showDates: boolean;
}

/** SecretStorage ids: lowercase letters, digits and dashes. */
const SECRET_ID = /^[a-z0-9-]*$/;

/** The settings this version reads and writes; anything else in data.json is another version's. */
const KNOWN: readonly string[] = ['translateTarget', 'googleApiKeySecret', 'showDates', ...BOOK_KEYS];
/** A name that may hold a key, a token or a password: never kept from data.json, whichever version wrote it. */
const SECRET_LIKE = /key|token|secret|passw|credential/i;

/**
 * The settings from data.json that this version reads, each one checked; `target`: the default. The rest
 * is otherSettings.
 */
export function readSettings(raw: unknown, target: string): MarknestSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    translateTarget: isLanguage(r.translateTarget) ? r.translateTarget : target,
    googleApiKeySecret: typeof r.googleApiKeySecret === 'string' && SECRET_ID.test(r.googleApiKeySecret) ? r.googleApiKeySecret : '',
    showDates: typeof r.showDates === 'boolean' ? r.showDates : true,
    ...readBookSettings(r),
  };
}

/**
 * What else data.json holds: settings this version doesn't know (a later version's, or another feature's),
 * written back as they were so that saving here never loses them. A name that may hold a key, a token or a
 * password is dropped, so no key is ever kept in data.json.
 */
export function otherSettings(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  return Object.fromEntries(Object.entries(raw).filter(([k]) => !KNOWN.includes(k) && !SECRET_LIKE.test(k)));
}

/** What is written to data.json: the other settings as they were, and this version's own. */
export function settingsData(s: MarknestSettings, other: Record<string, unknown>): Record<string, unknown> {
  return {
    ...other,
    translateTarget: s.translateTarget,
    googleApiKeySecret: s.googleApiKeySecret,
    showDates: s.showDates,
    booksEnabled: s.booksEnabled,
    bookDataFolder: s.bookDataFolder,
    openPdfsInMarknest: s.openPdfsInMarknest,
    copyBoxImageOnDraw: s.copyBoxImageOnDraw,
    bookNotesEnabled: s.bookNotesEnabled,
    bookNotesFolder: s.bookNotesFolder,
    boxImagesFolder: s.boxImagesFolder,
  };
}

export const SENT_TO_GOOGLE =
  'The text you translate, in notes and in books (up to 5,000 characters at a time), is sent to Google over the internet, ' +
  'and counts toward your Google Cloud project’s quota and billing. Nothing is sent until you press Translate.';
export const GOOGLE_KEY_DESC =
  'Choose or create a secret holding your Cloud Translation API key. Obsidian keeps the key; Marknest saves only the secret’s name.';

/** What the settings tab does to the books (main.ts). */
export interface BooksSettingHost {
  /** Turns the books on or off and saves it; returns why they can't go on (the folder), or null. */
  setEnabled(on: boolean): Promise<string | null>;
  /** Moves the book data to `folder` (normalised) and saves it there; throws when it can't. */
  move(folder: string): Promise<FolderMoved>;
  /** The books folder in use, or null when the books are off. */
  inUse(): string | null;
  /** Imports Readside's books, once the user says yes; what happened is told in a Notice. */
  importReadside(): Promise<void>;
  /** "Open PDFs in Marknest" on or off, saved; PDFs go to Marknest (or back) at once. */
  setOpenPdfs(on: boolean): Promise<void>;
  /** "Copy the image right after boxing" on or off, saved; the next box drawn follows it. */
  setCopyBoxImage(on: boolean): Promise<void>;
  /** "Book notes" on or off, saved; turned on, the notes there are (and the open books') are written again shortly. */
  setNotesEnabled(on: boolean): Promise<void>;
  /** The book notes folder is `folder` (normalised) from now on, saved; the notes move there now. Throws when it can't be used. */
  moveNotes(folder: string): Promise<{ moved: number; stayed: number }>;
  /**
   * The box pictures' folder is `folder` (normalised; '' for the book notes folder's) from now on, saved; the pictures
   * move there now, unless that folder is there already. Throws when it can't be used.
   */
  movePictures(folder: string): Promise<{ from: string; to: string; moved: boolean }>;
}

export const BOOKS_DESC =
  'PDF and EPUB books, in beta: highlights, thoughts and the notebook in a reader of their own, a shelf, and a note for each book. ' +
  'Open a PDF with “Open in Marknest” in its file menu. An EPUB opens in Marknest by itself, unless another ' +
  'plugin (Readside, say) opens EPUBs. Off, nothing of the books runs.';
export const OPEN_PDFS_DESC =
  'Every PDF opens in Marknest instead of Obsidian’s viewer. While another plugin opens PDFs (Readside, say), ' +
  'it keeps them: open one in Marknest with “Open in Marknest”.';
export const COPY_BOX_DESC =
  'When you draw a box on a PDF page, its picture goes to the clipboard at once: the same picture notes get. ' +
  'If the copy fails, the box is still made.';
export const BOOK_FOLDER_DESC =
  'The vault folder of the book data, one file a book in its books folder, so Obsidian Sync carries it. ' +
  'Move copies the files there, checks every copy, then switches; the folder they were in stays as it was.';
export const NOTES_DESC =
  'Each book’s highlights and thoughts, written to a Markdown note of its own a moment after they change, each linked ' +
  'to its page. The note is Marknest’s: edits made in it are kept in a copy when Marknest writes it again. ' +
  'Off, no book note is written or changed.';
export const NOTES_FOLDER_DESC =
  'The vault folder of the book notes. Move takes the notes there now; a note whose name is taken there stays where it is.';

export const PICTURES_FOLDER_DESC =
  'The vault folder of the pictures of PDF boxes in the book notes. Empty: Marknest images in the book notes folder. ' +
  'Move takes the pictures there now, unless that folder is there already; links to them follow.';

/** The Notice after the box pictures' folder changed. */
export function picturesMovedMessage(m: { from: string; to: string; moved: boolean }, hadPictures: boolean): string {
  if (m.moved) return `Marknest keeps the box images in ${m.to} now, and moved them there.`;
  if (!hadPictures || m.from === m.to) return `Marknest keeps the box images in ${m.to} now.`;
  return `Marknest keeps the box images in ${m.to} now. The images already made stay in ${m.from}: ${m.to} is there already.`;
}

/** The Notice after the book notes moved. */
export function notesMovedMessage(m: { moved: number; stayed: number }, from: string, to: string): string {
  const n = (k: number) => `${k} book ${k === 1 ? 'note' : 'notes'}`;
  return (
    `Marknest writes the book notes in ${to} now${m.moved ? ` and moved ${n(m.moved)} there` : ''}.` +
    (m.stayed ? ` ${n(m.stayed)} stayed in ${from}: a note of the same name is in ${to} already.` : '')
  );
}
export const IMPORT_DESC =
  'Copies the books, highlights and thoughts Readside has into Marknest, after showing what it will do. ' +
  'Readside’s files are only read. Run it again at any time: only what changed is added.';

export class MarknestSettingTab extends PluginSettingTab {
  constructor(
    app: App,
    plugin: Plugin,
    private readonly settings: () => MarknestSettings,
    private readonly save: () => Promise<void>,
    private readonly books: BooksSettingHost,
    /** Dates on or off: the open notebook and reading views show it at once. */
    private readonly datesChanged: () => void = () => {},
  ) {
    super(app, plugin);
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    const s = this.settings();
    new Setting(containerEl).setName('Translation').setHeading();
    new Setting(containerEl)
      .setName('Translate to')
      .setDesc('The language Translate puts text into. A card can change it for one translation, or make another the default.')
      .addDropdown((d) => {
        for (const l of languages()) d.addOption(l.code, l.name);
        d.setValue(s.translateTarget).onChange(async (v) => {
          if (!isLanguage(v)) return;
          s.translateTarget = v;
          await this.save();
        });
      });
    new Setting(containerEl).setName('Sent to Google').setDesc(SENT_TO_GOOGLE);
    new Setting(containerEl)
      .setName('Google Cloud key')
      .setDesc(GOOGLE_KEY_DESC)
      .addComponent((el) =>
        new SecretComponent(this.app, el).setValue(s.googleApiKeySecret).onChange(async (id) => {
          if (!SECRET_ID.test(id)) return;
          s.googleApiKeySecret = id;
          await this.save();
        }),
      );
    new Setting(containerEl).setName('Notes').setHeading();
    new Setting(containerEl)
      .setName('Show dates')
      .setDesc('The day each highlight and thought was made, in the notebook, on a highlight’s note and on the marks beside the text. Books are not changed.')
      .addToggle((t) =>
        t.setValue(s.showDates).onChange(async (on) => {
          s.showDates = on;
          await this.save();
          this.datesChanged();
        }),
      );
    this.displayBooks(containerEl, s);
  }

  private displayBooks(containerEl: HTMLElement, s: MarknestSettings): void {
    new Setting(containerEl).setName('Books').setHeading();
    new Setting(containerEl)
      .setName('Books (beta)')
      .setDesc(BOOKS_DESC)
      .addToggle((t) =>
        t.setValue(s.booksEnabled).onChange(async (on) => {
          const error = await this.books.setEnabled(on);
          if (error) new Notice(`Marknest can’t turn the books on: ${error}`, 0);
          this.display();
        }),
      );
    const inUse = this.books.inUse();
    let typed = s.bookDataFolder;
    new Setting(containerEl)
      .setName('Book data folder')
      .setDesc(inUse ? `${BOOK_FOLDER_DESC} In use: ${inUse}.` : BOOK_FOLDER_DESC)
      .addText((t) =>
        t
          .setPlaceholder(s.bookDataFolder)
          .setValue(s.bookDataFolder)
          .onChange((v) => {
            typed = v;
          }),
      )
      .addButton((b) =>
        b.setButtonText('Move').onClick(async () => {
          const to = normalizeFolder(typed);
          if (to === s.bookDataFolder) return;
          const error = bookFolderError(to, this.app.vault.configDir, s.bookNotesFolder);
          if (error) {
            new Notice(error, 0);
            return;
          }
          const from = s.bookDataFolder;
          b.setDisabled(true);
          try {
            const moved = await this.books.move(to);
            new Notice(moved ? movedMessage(moved) : `Marknest keeps the book data in ${to} now.`, 0);
          } catch (e) {
            new Notice(`Marknest couldn’t move the book data to ${to}: ${String(e)} It stays in ${from}.`, 0);
          }
          this.display();
        }),
      );
    if (!inUse) return;
    new Setting(containerEl)
      .setName('Open PDFs in Marknest')
      .setDesc(OPEN_PDFS_DESC)
      .addToggle((t) =>
        t.setValue(s.openPdfsInMarknest).onChange(async (on) => {
          await this.books.setOpenPdfs(on);
        }),
      );
    new Setting(containerEl)
      .setName('Copy the image right after boxing')
      .setDesc(COPY_BOX_DESC)
      .addToggle((t) =>
        t.setValue(s.copyBoxImageOnDraw).onChange(async (on) => {
          await this.books.setCopyBoxImage(on);
        }),
      );
    new Setting(containerEl)
      .setName('Book notes')
      .setDesc(NOTES_DESC)
      .addToggle((t) =>
        t.setValue(s.bookNotesEnabled).onChange(async (on) => {
          await this.books.setNotesEnabled(on);
        }),
      );
    let typedNotes = s.bookNotesFolder;
    new Setting(containerEl)
      .setName('Book notes folder')
      .setDesc(NOTES_FOLDER_DESC)
      .addText((t) =>
        t
          .setPlaceholder(s.bookNotesFolder)
          .setValue(s.bookNotesFolder)
          .onChange((v) => {
            typedNotes = v;
          }),
      )
      .addButton((b) =>
        b.setButtonText('Move').onClick(async () => {
          const to = normalizeFolder(typedNotes);
          if (to === s.bookNotesFolder) return;
          const error = noteFolderError(to, this.app.vault.configDir, s.bookDataFolder);
          if (error) {
            new Notice(error, 0);
            return;
          }
          const from = s.bookNotesFolder;
          b.setDisabled(true);
          try {
            new Notice(notesMovedMessage(await this.books.moveNotes(to), from, to), 0);
          } catch (e) {
            new Notice(`Marknest couldn’t move every book note to ${to}: ${String(e)} What didn’t move stays in ${from}.`, 0);
          }
          this.display();
        }),
      );
    let typedPictures = s.boxImagesFolder;
    new Setting(containerEl)
      .setName('Box images folder')
      .setDesc(PICTURES_FOLDER_DESC)
      .addText((t) =>
        t
          .setPlaceholder(defaultPicturesFolder(s.bookNotesFolder))
          .setValue(s.boxImagesFolder)
          .onChange((v) => {
            typedPictures = v;
          }),
      )
      .addButton((b) =>
        b.setButtonText('Move').onClick(async () => {
          const to = normalizeFolder(typedPictures);
          if (to === s.boxImagesFolder) return;
          const error = picturesFolderError(to, this.app.vault.configDir, s.bookDataFolder);
          if (error) {
            new Notice(error, 0);
            return;
          }
          const before = s.boxImagesFolder || defaultPicturesFolder(s.bookNotesFolder);
          const hadPictures = !!this.app.vault.getFolderByPath(before);
          b.setDisabled(true);
          try {
            new Notice(picturesMovedMessage(await this.books.movePictures(to), hadPictures), 0);
          } catch (e) {
            new Notice(`Marknest couldn’t move the box images to ${to || defaultPicturesFolder(s.bookNotesFolder)}: ${String(e)} They stay in ${before}.`, 0);
          }
          this.display();
        }),
      );
    new Setting(containerEl)
      .setName('Import from Readside')
      .setDesc(IMPORT_DESC)
      .addButton((b) =>
        b.setButtonText('Import').onClick(async () => {
          b.setDisabled(true);
          try {
            await this.books.importReadside();
          } finally {
            b.setDisabled(false);
          }
        }),
      );
  }
}
