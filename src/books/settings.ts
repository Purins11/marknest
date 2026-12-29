// The book settings: the books on or off, the vault folder of their data, whether PDFs open in Marknest, and whether a box's
// picture is copied as it is drawn. normalizeFolder, the folder
// rules and the message after a move follow the Readside fork's obsidian/src/settings.ts at commit 51f9634
// (Readside: https://github.com/bilskyi/obsidian-readside).
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Unlike the fork's, the folder is never empty: Marknest keeps no books in its own folder.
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
}

export const BOOK_DEFAULTS: Readonly<BookSettings> = { booksEnabled: false, bookDataFolder: BOOK_FOLDER.data, openPdfsInMarknest: false, copyBoxImageOnDraw: false };

/** The settings' names in data.json. */
export const BOOK_KEYS: readonly string[] = [BOOK_SETTING.enabled, BOOK_SETTING.dataFolder, BOOK_SETTING.openPdfs, BOOK_SETTING.copyBoxImage];

/** A folder as typed, made a vault path: `/` between parts, no empty, `.` or `..` part, no slash at either end. */
export const normalizeFolder = (folder: string): string =>
  folder
    .replace(/\\/g, '/')
    .split('/')
    .map((s) => s.trim())
    .filter((s) => s && s !== '.' && s !== '..')
    .join('/');

/** The book settings from data.json, each one checked. A folder is only normalised here: startBooks checks it. */
export function readBookSettings(raw: Record<string, unknown>): BookSettings {
  const folder = raw[BOOK_SETTING.dataFolder];
  return {
    booksEnabled: raw[BOOK_SETTING.enabled] === true,
    bookDataFolder: typeof folder === 'string' && normalizeFolder(folder) ? normalizeFolder(folder) : BOOK_DEFAULTS.bookDataFolder,
    openPdfsInMarknest: raw[BOOK_SETTING.openPdfs] === true,
    copyBoxImageOnDraw: raw[BOOK_SETTING.copyBoxImage] === true,
  };
}

const inside = (path: string, folder: string) => path === folder || path.startsWith(`${folder}/`);

/**
 * Why a (normalised) data folder can't be used, or null. Obsidian Sync skips the config folder and every dot
 * folder; the book notes folder (BOOK_FOLDER.notes until it has a setting) holds notes, not data.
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

/** The Notice after a move. */
export function movedMessage(m: { books: number; annotations: number; thoughts: number; from: string; to: string; setAside: string | null }): string {
  const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;
  return (
    `Marknest moved ${n(m.books, 'book', 'books')} (${n(m.annotations, 'highlight', 'highlights')}, ${n(m.thoughts, 'thought', 'thoughts')}) to ${m.to}, ` +
    `and checked every copy. The originals stay in ${m.from}.` +
    (m.setAside ? ` What was already in ${m.to} is kept as ${m.setAside}.` : '')
  );
}
