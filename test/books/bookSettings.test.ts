// The book settings and the rules for the data folder and the book notes folder. The folder rules' cases follow the Readside fork's
// obsidian/test/dataFolder.test.ts at commit 51f9634 (dataFolderError and overlapError); Readside:
// https://github.com/bilskyi/obsidian-readside. Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
import { describe, expect, it } from 'vitest';
import { recoveryMessage } from '../../src/books/recoveryNotice';
import { BOOK_DEFAULTS, bookFolderError, defaultPicturesFolder, movedMessage, normalizeFolder, noteFolderError, picturesFolderError, readBookSettings } from '../../src/books/settings';
import { BOOK_FOLDER } from '../../src/names';

describe('the book settings', () => {
  it('start off, with the data in Marknest data, PDFs opening in Obsidian’s viewer, no picture copied as a box is drawn, and book notes in Marknest', () => {
    expect(BOOK_DEFAULTS).toEqual({
      booksEnabled: false,
      bookDataFolder: 'Marknest data',
      openPdfsInMarknest: false,
      copyBoxImageOnDraw: false,
      bookNotesEnabled: true,
      bookNotesFolder: 'Marknest',
      boxImagesFolder: '',
    });
    expect(readBookSettings({})).toEqual(BOOK_DEFAULTS);
  });

  it('are on only when data.json says true; a folder is normalised, and none that is nothing', () => {
    expect(
      readBookSettings({
        booksEnabled: true,
        bookDataFolder: ' 99 system//Books data/ ',
        openPdfsInMarknest: true,
        copyBoxImageOnDraw: true,
        bookNotesEnabled: false,
        bookNotesFolder: '03 notebook//Books/',
        boxImagesFolder: ' 05 assets//box images/ ',
      }),
    ).toEqual({
      booksEnabled: true, bookDataFolder: '99 system/Books data', openPdfsInMarknest: true, copyBoxImageOnDraw: true,
      bookNotesEnabled: false, bookNotesFolder: '03 notebook/Books', boxImagesFolder: '05 assets/box images',
    });
    // No box images folder of their own: the book notes folder's.
    for (const folder of ['', '/', 7, null]) expect(readBookSettings({ boxImagesFolder: folder }).boxImagesFolder).toBe('');
    // Book notes are off only when data.json says false.
    expect(readBookSettings({ bookNotesEnabled: 'no' }).bookNotesEnabled).toBe(true);
    for (const folder of ['', '/', 7]) expect(readBookSettings({ bookNotesFolder: folder }).bookNotesFolder).toBe(BOOK_FOLDER.notes);
    expect(readBookSettings({ copyBoxImageOnDraw: 1 }).copyBoxImageOnDraw).toBe(false);
    expect(readBookSettings({ booksEnabled: 'true', bookDataFolder: '' }).booksEnabled).toBe(false);
    expect(readBookSettings({ openPdfsInMarknest: 'yes' }).openPdfsInMarknest).toBe(false);
    for (const folder of ['', '/', ' . ', 7, null]) expect(readBookSettings({ bookDataFolder: folder }).bookDataFolder).toBe(BOOK_FOLDER.data);
  });

  it('normalizeFolder makes a vault path of what was typed', () => {
    expect(normalizeFolder('a\\b\\ c ')).toBe('a/b/c');
    expect(normalizeFolder('./a/../b/')).toBe('a/b');
  });
});

describe('bookFolderError', () => {
  it('accepts ordinary vault folders', () => {
    expect(bookFolderError('Marknest data', '.obsidian')).toBeNull();
    expect(bookFolderError('99 system/Marknest data', '.obsidian')).toBeNull();
    expect(bookFolderError('Marknest notes', '.obsidian')).toBeNull();
  });

  it('refuses no folder, the config folder, dot folders, and the book notes folder either way round', () => {
    expect(bookFolderError('', '.obsidian')).toMatch('Choose a folder');
    expect(bookFolderError('.obsidian', '.obsidian')).toMatch('config folder');
    expect(bookFolderError('.obsidian/x', '.obsidian')).toMatch('config folder');
    expect(bookFolderError('my config/x', 'my config')).toMatch('config folder');
    expect(bookFolderError('a/.hidden', '.obsidian')).toMatch('starts with a dot');
    expect(bookFolderError('Marknest', '.obsidian')).toMatch('one inside the other');
    expect(bookFolderError('Marknest/data', '.obsidian')).toMatch('one inside the other');
    expect(bookFolderError('03 notebook', '.obsidian', '03 notebook/Marknest')).toMatch('one inside the other');
  });
});

describe('picturesFolderError', () => {
  it('accepts none (the book notes folder’s) and ordinary vault folders, the book notes folder’s own included', () => {
    expect(defaultPicturesFolder('Marknest')).toBe('Marknest/Marknest images');
    expect(picturesFolderError('', '.obsidian', 'Marknest data')).toBeNull();
    expect(picturesFolderError('05 assets/box images', '.obsidian', 'Marknest data')).toBeNull();
    expect(picturesFolderError('Marknest/Marknest images', '.obsidian', 'Marknest data')).toBeNull();
  });

  it('refuses the config folder, dot folders, and the data folder either way round', () => {
    expect(picturesFolderError('.obsidian/images', '.obsidian', 'Marknest data')).toMatch('config folder');
    expect(picturesFolderError('assets/.images', '.obsidian', 'Marknest data')).toMatch('starts with a dot');
    expect(picturesFolderError('Marknest data/images', '.obsidian', 'Marknest data')).toMatch('one inside the other');
    expect(picturesFolderError('99 system', '.obsidian', '99 system/Marknest data')).toMatch('one inside the other');
  });
});

describe('noteFolderError', () => {
  it('accepts ordinary vault folders', () => {
    expect(noteFolderError('Marknest', '.obsidian', 'Marknest data')).toBeNull();
    expect(noteFolderError('03 notebook/Books', '.obsidian', '99 system/Marknest data')).toBeNull();
  });

  it('refuses no folder, the config folder, dot folders, and the data folder either way round', () => {
    expect(noteFolderError('', '.obsidian', 'Marknest data')).toMatch('Choose a folder');
    expect(noteFolderError('.obsidian/notes', '.obsidian', 'Marknest data')).toMatch('config folder');
    expect(noteFolderError('Books/.notes', '.obsidian', 'Marknest data')).toMatch('starts with a dot');
    expect(noteFolderError('Marknest data/notes', '.obsidian', 'Marknest data')).toMatch('one inside the other');
    expect(noteFolderError('99 system', '.obsidian', '99 system/Marknest data')).toMatch('one inside the other');
  });
});

describe('messages', () => {
  it('the Notice after a move says what moved and where the originals are', () => {
    expect(movedMessage({ books: 1, annotations: 2, thoughts: 1, from: 'A/books', to: 'B/books', setAside: null })).toBe(
      'Marknest moved 1 book (2 highlights, 1 thought) to B/books, and checked every copy. The originals stay in A/books.',
    );
    expect(movedMessage({ books: 2, annotations: 1, thoughts: 0, from: 'A/books', to: 'B/books', setAside: 'B/books.before-x' })).toMatch(
      /^Marknest moved 2 books \(1 highlight, 0 thoughts\).* What was already in B\/books is kept as B\/books\.before-x\.$/,
    );
  });

  it('a repair on load is named, as Marknest', () => {
    expect(recoveryMessage({ kind: 'book-kept-aside', bookId: 'b', name: 'A book', keptAs: 'x.corrupt' })).toMatch(/^Marknest: the saved highlights .*“A book”/);
    expect(recoveryMessage({ kind: 'index-rebuilt', keptAs: 'i.corrupt', books: [{ bookId: 'b', name: 'A' }] })).toMatch(/^Marknest’s index .* when its PDF or EPUB is opened in Marknest\.$/);
    expect(recoveryMessage({ kind: 'orphans-swept', books: [{ bookId: 'b', name: 'A' }] })).toMatch(/^Marknest found 1 book not linked to a PDF or EPUB in this vault: /);
    for (const kind of ['book-kept-aside', 'backup-restored', 'index-rebuilt', 'orphans-swept'] as const) {
      const e = { kind, bookId: 'b', name: 'A', keptAs: 'k', backup: 'bk', books: [] };
      expect(recoveryMessage(e as never)).not.toMatch(/Readside|Margin/);
    }
  });
});
