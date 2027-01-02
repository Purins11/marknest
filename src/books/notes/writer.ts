// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: obsidian/src/mirror/writer.ts.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: no record per device (mirrors.json). Each note carries its book's id and the fingerprint of what
// Marknest wrote, in a hidden mark at its end, so every device (Obsidian Sync) tells the book's note, and whether it was
// edited, from the note itself. A note without the book's mark is never taken over; a change synced from another device
// never copies an edited note away (that device does). Notes move with their folder; Marknest's names and messages. A
// note untouched since Marknest wrote it stays Marknest's when a move of its pictures rewrites its links (linksMoving).
import type { App, TFile } from 'obsidian';
import type { Book } from '../model/types';
import { PROPERTY } from '../../names';
import { normalizeFolder } from '../settings';
import { sha256Hex } from '../store/hash';
import { bookLine, bookTitle } from './generate';

/** The hidden mark at a book note's end: the book's id, then the fingerprint of the note Marknest wrote (noteHash). */
const MARK = /^%% Marknest book note (\S+) ([0-9a-f]{16}) %%$/;
export const markLine = (bookId: string, hash: string): string => `%% Marknest book note ${bookId} ${hash} %%`;

/** The marks in `content`, in order (a sync that merged two devices' copies may leave two). */
export function marksIn(content: string): { bookId: string; hash: string }[] {
  const out: { bookId: string; hash: string }[] = [];
  for (const line of content.split('\n')) {
    const m = MARK.exec(line.trimEnd());
    if (m) out.push({ bookId: m[1], hash: m[2] });
  }
  return out;
}

/**
 * What a note's fingerprint is taken of: the note without its marks, without its `marknest-progress:` line
 * (only inside the leading front matter) and without trailing blank space. Progress moves with every new
 * furthest page; on its own it is no reason to rewrite the note.
 */
export function stableText(content: string): string {
  let text = content.replace(/\r\n?/g, '\n');
  if (text.startsWith('---\n')) {
    const end = text.indexOf('\n---\n', 3);
    if (end >= 0) {
      const front = text
        .slice(4, end)
        .split('\n')
        .filter((line) => !line.startsWith(`${PROPERTY.progress}:`))
        .join('\n');
      text = `---\n${front}${text.slice(end)}`;
    }
  }
  return text
    .split('\n')
    .filter((line) => !MARK.test(line.trimEnd()))
    .join('\n')
    .replace(/\s+$/, '');
}

/** `content` with its last mark made the book's with `hash` (Marknest). */
function remarked(content: string, bookId: string, hash: string): string {
  const lines = content.split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!MARK.test(lines[i].trimEnd())) continue;
    lines[i] = markLine(bookId, hash) + (lines[i].endsWith('\r') ? '\r' : '');
    break;
  }
  return lines.join('\n');
}

/** The fingerprint of a note (stableText), as its mark carries it. */
export const noteHash = async (content: string): Promise<string> => (await sha256Hex(stableText(content))).slice(0, 16);

/** The generated note with its mark (`hash`: noteHash of `generated`). */
export const withMark = (generated: string, bookId: string, hash: string): string => `${generated.replace(/\s+$/, '')}\n\n${markLine(bookId, hash)}\n`;

const UNSAFE = /[\\/:*?"<>|#^[\]]/g;
const parentOf = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');
const join = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);
const pad = (n: number) => String(n).padStart(2, '0');
const stamp = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}${pad(d.getMinutes())}`;

/** The most UTF-8 bytes a note's name may take (before " (2)" and ".md"); file systems allow 255. */
export const MAX_NAME_BYTES = 150;
/** Windows device names, including the console pair and COM/LPT with a superscript digit (¹ ² ³). */
const WINDOWS_RESERVED = /^(con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³])$/i;

/** `name` cut to at most `max` UTF-8 bytes, whole code points only (a surrogate pair is never split). */
function cutToBytes(name: string, max: number): string {
  const enc = new TextEncoder();
  if (enc.encode(name).length <= max) return name;
  let out = '';
  let bytes = 0;
  for (const ch of name) {
    const n = enc.encode(ch).length;
    if (bytes + n > max) break;
    out += ch;
    bytes += n;
  }
  return out;
}

/**
 * `<folder>/<book title or file name>.md`, with characters Obsidian can't use in a file name replaced, at
 * most MAX_NAME_BYTES long, without trailing dots or spaces (Windows drops them) and never a Windows
 * device name (`CON`, `LPT1`…: prefixed with `_`).
 */
export function notePath(folder: string, book: Book): string {
  // A leading dot would hide the note from Obsidian.
  const clean = bookTitle(book).replace(UNSAFE, ' ').replace(/\s+/g, ' ').trim().replace(/^[.\s]+/, '').trim();
  let name = cutToBytes(clean, MAX_NAME_BYTES).replace(/[.\s]+$/, '') || 'Untitled';
  // `CON` or `CON.backup` alike: Windows reads the part before the first dot.
  if (WINDOWS_RESERVED.test(name.split('.')[0].trim())) name = `_${name}`;
  return join(normalizeFolder(folder), `${name}.md`);
}

export interface NoteWriterDeps {
  app: App;
  notice: (message: string) => void;
  now?: () => Date;
}

export interface WriteOptions {
  /** No note yet: make one (the book has highlights or thoughts, or the user asked for its note). */
  create: boolean;
  /** The change came from another device: an edited note is left as it is (that device keeps the edits in a copy). */
  synced: boolean;
}

/** How many times a note edited during Marknest's own rewrite is re-read before the write gives up. */
const MAX_RACES = 5;

/**
 * Writes the book notes (spec §6). It never loses what the user typed: when the note isn't what Marknest last
 * wrote there (its mark says), it is copied to "<name> (edited <date time>).md" first. Writes and moves run
 * one at a time.
 */
export class NoteWriter {
  private readonly deps: NoteWriterDeps;
  private queue: Promise<unknown> = Promise.resolve();
  /** Book id → the path its note was last found or written at (checked against the note's mark before use). */
  private readonly found = new Map<string, string>();
  /** A note may have come or gone in a way `found` doesn't know (a sync, a move): the folder is read again. */
  private stale = true;

  constructor(deps: NoteWriterDeps) {
    this.deps = deps;
  }

  /** Writes `generated` as the book's note in `folder`. Resolves to the note's path, or null when there is none. */
  write(bookId: string, folder: string, book: Book, generated: string, opts: WriteOptions): Promise<string | null> {
    return this.queued(() => this.doWrite(bookId, normalizeFolder(folder), book, generated, opts));
  }

  /** The book's note in `folder`, or null. */
  noteOf(bookId: string, folder: string): Promise<string | null> {
    return this.queued(async () => (await this.find(bookId, normalizeFolder(folder)))?.path ?? null);
  }

  /** The books whose notes are in `folder`. */
  booksIn(folder: string): Promise<string[]> {
    return this.queued(async () => {
      await this.scan(normalizeFolder(folder));
      return [...this.found.keys()];
    });
  }

  /**
   * Moves every book note (a note with a mark) from `from` to `to`, keeping its name. A note whose name is taken
   * there stays where it is. Resolves to how many moved and how many stayed.
   */
  move(from: string, to: string): Promise<{ moved: number; stayed: number }> {
    return this.queued(async () => {
      const { vault, fileManager } = this.deps.app;
      let moved = 0;
      let stayed = 0;
      for (const file of this.notesIn(normalizeFolder(from))) {
        if (marksIn(await vault.cachedRead(file)).length === 0) continue;
        const target = join(normalizeFolder(to), file.name);
        if (vault.getAbstractFileByPath(target)) {
          stayed++;
          continue;
        }
        await this.ensureFolder(target);
        await fileManager.renameFile(file, target);
        moved++;
      }
      this.found.clear();
      this.stale = true;
      return { moved, stayed };
    });
  }

  /**
   * Runs `move` (of files the notes in `folder` link to: their box pictures), one at a time with the writes. Obsidian
   * rewrites the links in the notes it moves; a note untouched since Marknest wrote it gets its mark taken again from
   * what it is now, so it stays Marknest's and its next write keeps no "(edited …)" copy. An edited note is left as it is.
   */
  linksMoving<T>(folder: string, move: () => Promise<T>): Promise<T> {
    return this.queued(async () => {
      const { vault } = this.deps.app;
      const untouched: { file: TFile; bookId: string }[] = [];
      for (const file of this.notesIn(normalizeFolder(folder))) {
        const disk = await vault.read(file);
        const mark = marksIn(disk).at(-1);
        if (mark && mark.hash === (await noteHash(disk))) untouched.push({ file, bookId: mark.bookId });
      }
      const result = await move();
      for (const { file, bookId } of untouched) {
        try {
          const disk = await vault.read(file);
          const hash = await noteHash(disk);
          if (marksIn(disk).at(-1)?.hash === hash) continue;
          await vault.process(file, (now) => (now === disk ? remarked(now, bookId, hash) : now));
        } catch (e) {
          console.warn(`marknest: could not keep ${file.path} as Marknest's after its pictures moved`, e);
        }
      }
      return result;
    });
  }

  /** A Markdown file was made, moved or deleted (vault events): the next look for a note reads the folder again. */
  changed(): void {
    this.stale = true;
  }

  private queued<T>(op: () => Promise<T>): Promise<T> {
    const run = this.queue.then(op);
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** The Markdown files right in `folder`. */
  private notesIn(folder: string): TFile[] {
    return this.deps.app.vault.getMarkdownFiles().filter((f) => parentOf(f.path) === folder);
  }

  /**
   * Whether the note at `file` is this book's: it carries the book's mark, or (its mark taken out by hand) no mark
   * at all and the front-matter line naming this book.
   */
  private async isBooks(file: TFile, bookId: string, book: Book): Promise<boolean> {
    const text = await this.deps.app.vault.cachedRead(file);
    const marks = marksIn(text);
    if (marks.length) return marks.at(-1)?.bookId === bookId;
    const front = text.startsWith('---\n') ? text.slice(4, text.indexOf('\n---', 3)) : '';
    return front.split('\n').some((line) => line.trimEnd() === bookLine(book.path));
  }

  /** The book id of the last mark in `file`, or null. */
  private async markOf(file: TFile): Promise<string | null> {
    return marksIn(await this.deps.app.vault.cachedRead(file)).at(-1)?.bookId ?? null;
  }

  /**
   * Reads the marks of every note right in `folder` into `found`. A book remembered at a note that has no mark
   * now (find) stays remembered.
   */
  private async scan(folder: string): Promise<void> {
    const before = new Map(this.found);
    const unmarked = new Set<string>();
    this.found.clear();
    this.stale = false;
    for (const file of this.notesIn(folder)) {
      const id = await this.markOf(file);
      if (!id) unmarked.add(file.path);
      else if (!this.found.has(id)) this.found.set(id, file.path);
    }
    for (const [id, path] of before) if (!this.found.has(id) && unmarked.has(path)) this.found.set(id, path);
  }

  /**
   * The note in `folder` that carries the book's mark, or null. Where this writer last wrote or found the book's
   * note, a note with no mark at all (taken out by an edit) is still the book's.
   */
  private async find(bookId: string, folder: string): Promise<TFile | null> {
    const { vault } = this.deps.app;
    const remembered = this.found.get(bookId);
    const file = remembered ? vault.getFileByPath(remembered) : null;
    if (file && parentOf(file.path) === folder) {
      const marks = marksIn(await vault.cachedRead(file));
      if (marks.length === 0 || marks.at(-1)?.bookId === bookId) return file;
    }
    if (!this.stale && !remembered) return null;
    await this.scan(folder);
    const found = this.found.get(bookId);
    return found ? vault.getFileByPath(found) : null;
  }

  /**
   * `desired`, or `desired` with " (2)", " (3)"…: the first path that is the book's note already, holds nothing,
   * or holds this book's note (isBooks). A note of the user's, or another book's, is never taken over.
   */
  private async claim(bookId: string, book: Book, desired: string, current: TFile | null): Promise<string> {
    const { vault } = this.deps.app;
    const base = desired.replace(/\.md$/, '');
    for (let n = 1; ; n++) {
      const p = n === 1 ? desired : `${base} (${n}).md`;
      if (current?.path === p) return p;
      const there = vault.getAbstractFileByPath(p);
      if (!there) return p;
      const file = vault.getFileByPath(p);
      if (file && (await this.isBooks(file, bookId, book))) return p;
    }
  }

  private async doWrite(bookId: string, folder: string, book: Book, generated: string, opts: WriteOptions): Promise<string | null> {
    const { vault, fileManager } = this.deps.app;
    const hash = await noteHash(generated);
    const content = withMark(generated, bookId, hash);
    const current = await this.find(bookId, folder);
    if (!current && !opts.create) return null;
    const target = await this.claim(bookId, book, notePath(folder, book), current);
    let file = current;
    if (current && current.path !== target) {
      // The book's title changed: the note moves, so links to it follow. A note with its mark there already is used.
      const there = vault.getFileByPath(target);
      if (there) file = there;
      else {
        await this.ensureFolder(target);
        await fileManager.renameFile(current, target);
      }
    }
    file ??= vault.getFileByPath(target);
    if (!file) {
      await this.ensureFolder(target);
      await vault.create(target, content);
      this.found.set(bookId, target);
      return target;
    }
    this.found.set(bookId, file.path);
    await this.replace(file, bookId, hash, content, opts.synced);
    return file.path;
  }

  /**
   * Compare-and-replace inside vault.process, so an edit made between Marknest's read and its write is never
   * overwritten: on a mismatch the note is left as it is and read again (copy first, then write).
   */
  private async replace(file: TFile, bookId: string, hash: string, content: string, synced: boolean): Promise<void> {
    const { vault } = this.deps.app;
    let trusted = true;
    for (let race = 0; race < MAX_RACES; race++) {
      const disk = await vault.read(file);
      const written = marksIn(disk)
        .filter((m) => m.bookId === bookId)
        .at(-1)?.hash;
      // Marknest has nothing new since it wrote this note (a reading-position save, a new furthest page, or
      // another device wrote the same): it is left as it is, so an edit being made in it now is neither copied
      // away nor reverted, and an open note doesn't flicker page by page.
      if (trusted && written === hash) return;
      if (stableText(disk) === stableText(content)) return;
      const untouched = trusted && written !== undefined && written === (await noteHash(disk));
      if (!untouched) {
        if (synced) return;
        await this.keepCopy(file, disk);
      }
      let raced = false;
      await vault.process(file, (now) => {
        if (now === disk) return content;
        raced = true;
        return now;
      });
      if (!raced) return;
      // The note changed under us: what is there now is the user's; the next pass keeps it in a copy.
      trusted = false;
    }
    throw new Error(`${file.path} kept changing while Marknest rewrote it; it was left as it is`);
  }

  /** The note as it is, without its mark (the copy is the user's, not a book note), next to it. */
  private async keepCopy(file: TFile, disk: string): Promise<void> {
    const { vault } = this.deps.app;
    const dir = parentOf(file.path);
    const name = `${file.basename} (edited ${stamp(this.deps.now?.() ?? new Date())})`;
    let target = join(dir, `${name}.md`);
    for (let n = 2; vault.getAbstractFileByPath(target); n++) target = join(dir, `${name} ${n}.md`);
    const kept = disk
      .split('\n')
      .filter((line) => !MARK.test(line.trimEnd()))
      .join('\n');
    await vault.create(target, kept);
    this.deps.notice(
      `Marknest kept your edits to “${file.basename}” in “${target.slice(target.lastIndexOf('/') + 1, -3)}”. The book note is written by Marknest from the book.`,
    );
  }

  private async ensureFolder(path: string): Promise<void> {
    const dir = parentOf(path);
    if (dir && !this.deps.app.vault.getAbstractFileByPath(dir)) await this.deps.app.vault.createFolder(dir);
  }
}
