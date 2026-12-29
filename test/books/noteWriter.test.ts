// The book notes' writer (books/notes/writer.ts) on its own: the mark that tells, on every device, which book a note is
// and whether it was edited; notes it never takes over; the move of the folder.
import type { App } from 'obsidian';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Book } from '../../src/books/model/types';
import { markLine, marksIn, noteHash, notePath, NoteWriter, stableText, withMark } from '../../src/books/notes/writer';
import { makeApp } from './helpers';

const book = (title: string, path = `Books/${title}.pdf`): Book => ({
  id: 'b1', contentHash: 'h', path, format: 'pdf', title, author: null, lastLocation: null,
  addedAt: 't0', openedAt: null, zoom: null, progress: 0.25,
});
const note = (title: string, body: string, progress = 0.25) =>
  `---\nmarknest-book: "[[Books/${title}.pdf]]"\nmarknest-progress: ${progress}\ncssclasses: [marknest]\n---\n# ${title}\n\n${body}\n`;

let app: App;
let writer: NoteWriter;
const notices: string[] = [];
const local = { create: true, synced: false };
const synced = { create: true, synced: true };
const read = (path: string) => app.vault.read(app.vault.getFileByPath(path)!);
const mdPaths = () => app.vault.getMarkdownFiles().map((f) => f.path).sort();

beforeEach(() => {
  app = makeApp();
  notices.length = 0;
  writer = new NoteWriter({ app, notice: (m) => notices.push(m), now: () => new Date(2026, 11, 29, 9, 5) });
});

describe('the mark', () => {
  it('ends the note: the book id and a fingerprint of the rest, which leaves out progress, marks and trailing space', async () => {
    const g = note('Walden', '> Q');
    const md = withMark(g, 'b1', await noteHash(g));
    expect(md.endsWith(`\n\n${markLine('b1', await noteHash(g))}\n`)).toBe(true);
    expect(marksIn(md)).toEqual([{ bookId: 'b1', hash: await noteHash(g) }]);
    expect(await noteHash(md)).toBe(await noteHash(g));
    expect(await noteHash(note('Walden', '> Q', 0.9))).toBe(await noteHash(g));
    expect(await noteHash(note('Walden', '> Q2'))).not.toBe(await noteHash(g));
    expect(stableText(`${md}\n\n`)).toBe(stableText(g));
    // A mark-like line inside a callout is the reader's text, not a mark.
    expect(marksIn('> %% Marknest book note b2 0123456789abcdef %%')).toEqual([]);
  });

  it('a progress line outside the front matter is part of the note', async () => {
    expect(await noteHash('# T\nmarknest-progress: 1\n')).not.toBe(await noteHash('# T\n'));
  });
});

describe('NoteWriter', () => {
  it('makes the note with its mark, in a folder it makes; without create, makes none', async () => {
    expect(await writer.write('b1', 'Marknest', book('Walden'), note('Walden', '> Q'), { create: false, synced: false })).toBeNull();
    expect(mdPaths()).toEqual([]);
    expect(await writer.write('b1', 'Marknest', book('Walden'), note('Walden', '> Q'), local)).toBe('Marknest/Walden.md');
    expect(marksIn(await read('Marknest/Walden.md'))).toEqual([{ bookId: 'b1', hash: await noteHash(note('Walden', '> Q')) }]);
    // Once there, a write without create still writes it.
    expect(await writer.write('b1', 'Marknest', book('Walden'), note('Walden', '> Q2'), { create: false, synced: false })).toBe('Marknest/Walden.md');
    expect(await read('Marknest/Walden.md')).toContain('> Q2');
  });

  it('another device (a writer of its own) finds the note by its mark, under any name in the folder', async () => {
    await writer.write('b1', 'Marknest', book('Walden'), note('Walden', '> Q'), local);
    await app.fileManager.renameFile(app.vault.getFileByPath('Marknest/Walden.md')!, 'Marknest/My Walden.md');
    const other = new NoteWriter({ app, notice: () => {}, now: () => new Date(2026, 11, 29, 9, 5) });
    expect(await other.noteOf('b1', 'Marknest')).toBe('Marknest/My Walden.md');
    // Its next write takes it back to the book's name.
    await other.write('b1', 'Marknest', book('Walden'), note('Walden', '> Q2'), local);
    expect(mdPaths()).toEqual(['Marknest/Walden.md']);
    expect(notices).toEqual([]);
  });

  it('an untouched note is replaced without a copy; nothing new leaves it as it is, edited or not', async () => {
    await writer.write('b1', 'Marknest', book('Walden'), note('Walden', '> Q'), local);
    await writer.write('b1', 'Marknest', book('Walden'), note('Walden', '> Q2'), local);
    expect(mdPaths()).toEqual(['Marknest/Walden.md']);
    const edited = `${await read('Marknest/Walden.md')}typed here\n`;
    await app.vault.modify(app.vault.getFileByPath('Marknest/Walden.md')!, edited);
    // The same note again (a reading-position save), and the same with another progress.
    await writer.write('b1', 'Marknest', book('Walden'), note('Walden', '> Q2'), local);
    await writer.write('b1', 'Marknest', book('Walden'), note('Walden', '> Q2', 0.8), local);
    expect(await read('Marknest/Walden.md')).toBe(edited);
    expect(notices).toEqual([]);
  });

  it('an edited note is kept in a copy, without the mark, then rewritten; a synced change leaves it as it is', async () => {
    await writer.write('b1', 'Marknest', book('Walden'), note('Walden', '> Q'), local);
    const edited = (await read('Marknest/Walden.md')).replace('> Q', '> Q, and my words');
    await app.vault.modify(app.vault.getFileByPath('Marknest/Walden.md')!, edited);
    await writer.write('b1', 'Marknest', book('Walden'), note('Walden', '> Q\n> R'), synced);
    expect(await read('Marknest/Walden.md')).toBe(edited);
    expect(mdPaths()).toEqual(['Marknest/Walden.md']);
    await writer.write('b1', 'Marknest', book('Walden'), note('Walden', '> Q\n> R'), local);
    expect(mdPaths()).toEqual(['Marknest/Walden (edited 2026-12-29 0905).md', 'Marknest/Walden.md']);
    const kept = await read('Marknest/Walden (edited 2026-12-29 0905).md');
    expect(kept).toContain('> Q, and my words');
    expect(marksIn(kept)).toEqual([]);
    expect(await read('Marknest/Walden.md')).toContain('> R');
    expect(notices).toEqual(['Marknest kept your edits to “Walden” in “Walden (edited 2026-12-29 0905)”. The book note is written by Marknest from the book.']);
    // The copy is never taken for the note.
    expect(await new NoteWriter({ app, notice: () => {}, now: () => new Date(2026, 11, 29, 9, 5) }).noteOf('b1', 'Marknest')).toBe('Marknest/Walden.md');
  });

  it('a note whose mark was taken out by hand is still the book’s: by its front matter, or where this writer wrote it', async () => {
    await writer.write('b1', 'Marknest', book('Walden'), note('Walden', '> Q'), local);
    const unmarked = (await read('Marknest/Walden.md')).replace(/%% Marknest book note .* %%\n/, '');
    await app.vault.modify(app.vault.getFileByPath('Marknest/Walden.md')!, unmarked);
    // Another device: the front matter names the book.
    const other = new NoteWriter({ app, notice: () => {}, now: () => new Date(2026, 11, 29, 9, 5) });
    await other.write('b1', 'Marknest', book('Walden'), note('Walden', '> Q2'), local);
    expect(mdPaths()).toEqual(['Marknest/Walden (edited 2026-12-29 0905).md', 'Marknest/Walden.md']);
    expect(marksIn(await read('Marknest/Walden.md'))).toHaveLength(1);
    // This writer: where it wrote, even with nothing left of the note.
    await app.vault.modify(app.vault.getFileByPath('Marknest/Walden.md')!, 'just my words');
    await other.write('b1', 'Marknest', book('Walden'), note('Walden', '> Q3'), local);
    expect(await read('Marknest/Walden.md')).toContain('> Q3');
    expect(mdPaths().filter((p) => p.includes('(edited'))).toHaveLength(2);
  });

  it('never takes over a note of the user’s or of another book: the next free “(2)”, found again later', async () => {
    await app.vault.createFolder('Marknest');
    await app.vault.create('Marknest/Walden.md', 'My own page');
    await writer.write('b1', 'Marknest', book('Walden'), note('Walden', '> Q'), local);
    await writer.write('b2', 'Marknest', book('Walden', 'Books/Walden copy.pdf'), note('Walden', '> other book'), local);
    expect(mdPaths()).toEqual(['Marknest/Walden (2).md', 'Marknest/Walden (3).md', 'Marknest/Walden.md']);
    expect(await read('Marknest/Walden.md')).toBe('My own page');
    expect(marksIn(await read('Marknest/Walden (2).md'))[0].bookId).toBe('b1');
    expect(marksIn(await read('Marknest/Walden (3).md'))[0].bookId).toBe('b2');
    const other = new NoteWriter({ app, notice: () => {}, now: () => new Date(2026, 11, 29, 9, 5) });
    await other.write('b2', 'Marknest', book('Walden', 'Books/Walden copy.pdf'), note('Walden', '> other book, more'), local);
    expect(await read('Marknest/Walden (3).md')).toContain('more');
    expect(mdPaths()).toHaveLength(3);
  });

  it('a new title moves the note, unless that name is taken; the move of the folder moves only book notes', async () => {
    await writer.write('b1', 'Marknest', book('Walden'), note('Walden', '> Q'), local);
    await writer.write('b1', 'Marknest', book('Walden; or, Life'), note('Walden; or, Life', '> Q'), local);
    expect(mdPaths()).toEqual(['Marknest/Walden; or, Life.md']);
    await app.vault.create('Marknest/Mine.md', 'not a book note');
    await app.vault.createFolder('Reading');
    await app.vault.create('Reading/Walden; or, Life.md', 'taken');
    await writer.write('b2', 'Marknest', book('Other'), note('Other', '> O'), local);
    expect(await writer.move('Marknest', 'Reading')).toEqual({ moved: 1, stayed: 1 });
    expect(mdPaths()).toEqual(['Marknest/Mine.md', 'Marknest/Walden; or, Life.md', 'Reading/Other.md', 'Reading/Walden; or, Life.md']);
    expect(await writer.noteOf('b2', 'Reading')).toBe('Reading/Other.md');
  });

  it('a file name Obsidian or Windows can’t have is made one', () => {
    expect(notePath('Marknest', book('a/b: c?'))).toBe('Marknest/a b c.md');
    expect(notePath('Marknest', book('CON'))).toBe('Marknest/_CON.md');
    expect(notePath('Marknest', book('...'))).toBe('Marknest/Untitled.md');
  });
});
