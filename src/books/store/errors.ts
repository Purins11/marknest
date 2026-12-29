// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: obsidian/src/store/errors.ts.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: nothing.
/**
 * A rejection the shared reader can show and match: `String(e)` is the bare message, like the string a
 * Tauri command rejects with (bodySaves and ReaderView test `String(e).startsWith('not found')`).
 */
export class MarginError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MarginError';
  }
  toString(): string {
    return this.message;
  }
}

export const notFound = (kind: string, id: string) => new MarginError(`not found: ${kind} ${id}`);
export const invalid = (message: string) => new MarginError(message);

/**
 * Fork: the index has a book for this vault file but its book file isn't there (Obsidian Sync may still be
 * bringing it). The book is not started over unless the user asks (OpenOptions.startOver).
 */
export class BookFileMissing extends MarginError {
  constructor(
    readonly path: string,
    readonly bookFile: string,
  ) {
    super(`The highlights of ${path} are kept in ${bookFile}, and that file isn’t there. If Obsidian Sync is still bringing it, wait and open the book again.`);
    this.name = 'BookFileMissing';
  }
}
