// The book settings: the books on or off, the vault folder of their data, whether PDFs open in Marknest, whether a box's
// picture is copied as it is drawn, the book notes on or off and their folder, and the folder of the boxes' pictures. normalizeFolder, the folder
// rules and the message after a move follow the Readside fork's obsidian/src/settings.ts at commit 51f9634
// (Readside: https://github.com/bilskyi/obsidian-readside).
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Unlike the fork's, neither folder is ever empty: Marknest keeps no books in its own folder, and no book notes at the vault's root.
import { BOOK_FOLDER, BOOK_SETTING } from '../names';

export interface BookSettings {
  /** Off: nothing of the books runs (no store, no folder read or written). */
  booksEnabled: boolean;
  /** The vault folder of the books' data; the book files are in its `books/` (booksDirOf). */
  bookDataFolder: string;
  /** "Open PDFs in Marknest": every PDF opens in the reader, unless another plugin (Readside) opens them. */
  openPdfsInMarknest: boolean;
  /** "Copy the image right after boxing": a PDF box just drawn goes to the clipboard as a picture. */
  copyBoxImageOnDraw: boolean;
  /** "Book notes": each book's highlights and thoughts are written to a Markdown note (books/notes). */
  bookNotesEnabled: boolean;
  /** The vault folder of the book notes. */
  bookNotesFolder: string;
  /** The vault folder of the PDF boxes' pictures (Marknest); '' for `Marknest images` in the book notes folder. */
  boxImagesFolder: string;
}

export const BOOK_DEFAULTS: Readonly<BookSettings> = {
  booksEnabled: false,
  bookDataFolder: BOOK_FOLDER.data,
  openPdfsInMarknest: false,
  copyBoxImageOnDraw: false,
  bookNotesEnabled: true,
  bookNotesFolder: BOOK_FOLDER.notes,
  boxImagesFolder: '',
};

/** The settings' names in data.json. */
export const BOOK_KEYS: readonly string[] = [
  BOOK_SETTING.enabled,
  BOOK_SETTING.dataFolder,
  BOOK_SETTING.openPdfs,
  BOOK_SETTING.copyBoxImage,
  BOOK_SETTING.notesEnabled,
  BOOK_SETTING.notesFolder,
  BOOK_SETTING.picturesFolder,
];

/** A folder as typed, made a vault path: `/` between parts, no empty, `.` or `..` part, no slash at either end. */
export const normalizeFolder = (folder: string): string =>
  folder
    .replace(/\\/g, '/')
    .split('/')
    .map((s) => s.trim())
    .filter((s) => s && s !== '.' && s !== '..')
    .join('/');

const folderOr = (raw: unknown, fallback: string) => (typeof raw === 'string' && normalizeFolder(raw) ? normalizeFolder(raw) : fallback);

/**
 * The book settings from data.json, each one checked. A folder is only normalised here: the books' start checks the
 * data folder, the book notes theirs (noteFolderError).
 */
export function readBookSettings(raw: Record<string, unknown>): BookSettings {
  return {
    booksEnabled: raw[BOOK_SETTING.enabled] === true,
    bookDataFolder: folderOr(raw[BOOK_SETTING.dataFolder], BOOK_DEFAULTS.bookDataFolder),
    openPdfsInMarknest: raw[BOOK_SETTING.openPdfs] === true,
    copyBoxImageOnDraw: raw[BOOK_SETTING.copyBoxImage] === true,
    bookNotesEnabled: raw[BOOK_SETTING.notesEnabled] !== false,
    bookNotesFolder: folderOr(raw[BOOK_SETTING.notesFolder], BOOK_DEFAULTS.bookNotesFolder),
    boxImagesFolder: typeof raw[BOOK_SETTING.picturesFolder] === 'string' ? normalizeFolder(raw[BOOK_SETTING.picturesFolder] as string) : '',
  };
}

const inside = (path: string, folder: string) => path === folder || path.startsWith(`${folder}/`);

/**
 * Why a (normalised) data folder can't be used, or null. Obsidian Sync skips the config folder and every dot
 * folder; the book notes folder (normalised; '': none to keep apart from) holds notes, not data.
 */
export function bookFolderError(folder: string, configDir: string, notesFolder: string = BOOK_FOLDER.notes): string | null {
  if (!folder) return 'Choose a folder for the book data.';
  const config = normalizeFolder(configDir);
  if (config && inside(folder, config)) return `The book data folder can’t be inside Obsidian’s config folder (${config}).`;
  if (folder.split('/').some((s) => s.startsWith('.'))) return 'The book data folder can’t be in a folder whose name starts with a dot: Obsidian Sync skips it.';
  const notes = normalizeFolder(notesFolder);
  if (notes && (inside(folder, notes) || inside(notes, folder))) {
    return `The book data folder and the book notes folder (${notes}) can’t be one inside the other.`;
  }
  return null;
}

/**
 * Why a (normalised) book notes folder can't be used, or null: the data folder's rules, the other way round.
 * `dataFolder`: the book data folder (normalised).
 */
export function noteFolderError(folder: string, configDir: string, dataFolder: string): string | null {
  if (!folder) return 'Choose a folder for the book notes.';
  const config = normalizeFolder(configDir);
  if (config && inside(folder, config)) return `The book notes folder can’t be inside Obsidian’s config folder (${config}).`;
  if (folder.split('/').some((s) => s.startsWith('.'))) return 'The book notes folder can’t be in a folder whose name starts with a dot: Obsidian Sync skips it.';
  if (dataFolder && (inside(folder, dataFolder) || inside(dataFolder, folder))) {
    return `The book notes folder and the book data folder (${dataFolder}) can’t be one inside the other.`;
  }
  return null;
}

/** The pictures folder of the book notes folder `notesFolder` when none is chosen: its `Marknest images`. */
export const defaultPicturesFolder = (notesFolder: string): string => [notesFolder, BOOK_FOLDER.pictures].filter(Boolean).join('/');

/**
 * Why a (normalised) folder for the boxes' pictures can't be used, or null; '' (the default, in the book notes
 * folder) always can. Sync must carry it, and the book data folder holds data only.
 */
export function picturesFolderError(folder: string, configDir: string, dataFolder: string): string | null {
  if (!folder) return null;
  const config = normalizeFolder(configDir);
  if (config && inside(folder, config)) return `The box images folder can’t be inside Obsidian’s config folder (${config}).`;
  if (folder.split('/').some((s) => s.startsWith('.'))) return 'The box images folder can’t be in a folder whose name starts with a dot: Obsidian Sync skips it.';
  if (dataFolder && (inside(folder, dataFolder) || inside(dataFolder, folder))) {
    return `The box images folder and the book data folder (${dataFolder}) can’t be one inside the other.`;
  }
  return null;
}

/** The Notice after a move. */
export function movedMessage(m: { books: number; annotations: number; thoughts: number; from: string; to: string; setAside: string | null }): string {
  const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;
  return (
    `Marknest moved ${n(m.books, 'book', 'books')} (${n(m.annotations, 'highlight', 'highlights')}, ${n(m.thoughts, 'thought', 'thoughts')}) to ${m.to}, ` +
    `and checked every copy. The originals stay in ${m.from}.` +
    (m.setAside ? ` What was already in ${m.to} is kept as ${m.setAside}.` : '')
  );
}
