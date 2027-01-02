// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: obsidian/src/boxImages/boxImages.ts.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: import paths, Marknest's folder name and log names. For two devices: a picture is found by its
// name wherever it is under the pictures folder, so one another device made (and a sync brought) is used, never drawn
// again; the width a note shows it at comes from its pixels, the same on every device; only this device's own pictures
// are on record, in this vault's storage on this device (never synced), and only those are ever tidied; a box whose
// picture is not here yet can be left undrawn (draw: false), for the device that made the box; and tidying says when it
// should look again; type assertions TypeScript does not need are gone; the pictures folder can be one of its own (a setting).
import { TFile, type App, type Vault } from 'obsidian';
import { BOOK_FOLDER, STORAGE } from '../../names';
import { boxShownAs } from '../lib/boxes';
import { boxOf, parseLocation } from '../model/location';
import type { Annotation } from '../model/types';
import type { RecoveryEvent } from '../store/bookStore';
import { sha256Hex } from '../store/hash';
import type { BookFile } from '../store/types';
import { pictureWidth, type BoxCrop, type BoxPicture } from './render';

/**
 * How long a picture must have been without its box (deleted, or switched to text) before it may go: Undo,
 * switching back, or a sync that is still arriving all bring the box back well within it.
 */
export const BOX_IMAGE_GRACE_MS = 10 * 60 * 1000;

/** A picture this device made for one box. */
export interface BoxImageRecord {
  bookId: string;
  /** Its vault path. */
  path: string;
  /** SHA-256 of its bytes when made: a file that no longer matches was changed by someone (or another device), and is kept. */
  hash: string;
  /** When it was made (ISO). Book data older than this may not know the box yet (a sync on its way). */
  createdAt: string;
  /** When it was first seen without its box (ISO); cleared when the box is back. */
  orphanedAt?: string;
}

export interface BoxImage {
  path: string;
  /** How wide the note shows it (CSS px); null for a file at its name that is not a PNG. */
  width: number | null;
}

/** This device's record, read and written whole. */
export interface BoxImageStorage {
  load(): unknown;
  save(value: string): void;
}

export interface BoxImagesDeps {
  app: App;
  /** The book notes folder in use: the pictures are in its `Marknest images`, unless picturesFolder says otherwise. */
  folder: () => string;
  /** The pictures folder in use, when it is not the notes folder's `Marknest images` (Marknest). */
  picturesFolder?: () => string;
  /** The book file as it is on disk now, or null when there is none. */
  readBookFile: (bookId: string) => Promise<string | null>;
  /** The book file's modification time on disk (ms), or null. */
  bookFileTime: (bookId: string) => Promise<number | null>;
  readPdf: (path: string) => Promise<ArrayBuffer>;
  render: (pdf: ArrayBuffer, crops: readonly BoxCrop[]) => Promise<Map<string, BoxPicture>>;
  /** Default: Obsidian's storage for this vault on this device (App.loadLocalStorage), never synced. */
  storage?: BoxImageStorage;
  now?: () => Date;
  graceMs?: number;
  /** True once the books are going: nothing more is written or removed. */
  isClosed?: () => boolean;
}

const join = (...parts: string[]) => parts.filter(Boolean).join('/');
const parentOf = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');
const stemOf = (name: string) => name.replace(/\.[^.]+$/, '');

/** `p2-e54e5642.png`: the page and the start of the box's id. */
export const boxImageName = (page: number, id: string): string => `p${page}-${id.slice(0, 8)}.png`;

/** Each folder of `dir` that is not there yet, from the top. */
export async function ensureFolders(vault: Vault, dir: string): Promise<void> {
  let path = '';
  for (const part of dir.split('/').filter(Boolean)) {
    path = join(path, part);
    if (!vault.getAbstractFileByPath(path)) await vault.createFolder(path);
  }
}

/** The folder of the pictures in the book notes folder `folder`. */
export const boxImagesFolder = (folder: string): string => join(folder, BOOK_FOLDER.pictures);

/** The boxes of a book that go into notes as pictures, with where each is. */
function imageBoxes(annotations: readonly Annotation[]): BoxCrop[] {
  const out: BoxCrop[] = [];
  for (const a of annotations) {
    const crop = cropOf(a);
    if (crop) out.push(crop);
  }
  return out;
}

function cropOf(a: Pick<Annotation, 'id' | 'location'> & { boxAs?: unknown }): BoxCrop | null {
  if (boxShownAs(a) !== 'image') return null;
  const loc = parseLocation(a.location);
  const box = boxOf(loc);
  return loc?.kind === 'pdf' && box ? { id: a.id, page: loc.value.page, box } : null;
}

/**
 * The pictures of PDF boxes: made in the vault for the book notes, and tidied away only when Marknest is sure
 * nobody needs them. A box's picture is the file of its name (boxImageName) under the pictures folder (`Marknest images`, unless one is chosen), in the
 * note's own folder there if it has one, made by this device or another. A picture goes only when all of these
 * hold: this device made it (its record); its bytes are unchanged; its box has been gone (or switched to text)
 * for BOX_IMAGE_GRACE_MS, seen so twice, both in the book as Marknest has it and in the book file on disk, which
 * is newer than the picture; the book loaded without any repair this session; and no note or canvas but the
 * book's own note mentions the file. It goes to the trash (the system's, else the vault's), never deleted
 * outright. Anything else is kept: when in doubt, it stays.
 */
export class BoxImages {
  private records: Record<string, BoxImageRecord> | null = null;
  /** The record could not be read: nothing is recorded or removed this session (it is left as it is). */
  private unreadable = false;
  private queue: Promise<unknown> = Promise.resolve();
  /** Books repaired on load this session (restored from a backup, kept aside, swept back): never tidied. */
  private doubtful = new Set<string>();
  /** The index was rebuilt this session: no book is tidied. */
  private allDoubtful = false;
  private listeners = new Set<() => void>();
  /** The pictures under the pictures folder, by file name (paths sorted); read again after a change there. */
  private index: { root: string; byName: Map<string, string[]> } | null = null;
  /** Each picture's note width, as long as the file is unchanged. */
  private widths = new Map<string, { mtime: number; size: number; width: number | null }>();
  /** Pictures whose width is being read for the reader's list. */
  private measuring = new Set<string>();
  private readonly storage: BoxImageStorage;
  /** How long a picture must have been without its box before it may go (BOX_IMAGE_GRACE_MS; tests shorten it). */
  graceMs: number;

  constructor(private readonly deps: BoxImagesDeps) {
    this.graceMs = deps.graceMs ?? BOX_IMAGE_GRACE_MS;
    this.storage = deps.storage ?? {
      load: () => deps.app.loadLocalStorage(STORAGE.boxPictures),
      save: (value) => deps.app.saveLocalStorage(STORAGE.boxPictures, value),
    };
  }

  private now(): Date {
    return this.deps.now?.() ?? new Date();
  }
  private closed(): boolean {
    return this.deps.isClosed?.() ?? false;
  }
  private root(): string {
    return this.deps.picturesFolder?.() ?? boxImagesFolder(this.deps.folder());
  }

  /** What the store repaired on load: those books (all of them, for a rebuilt index) are never tidied this session. */
  noteRecovery(e: RecoveryEvent): void {
    if (e.kind === 'index-rebuilt') this.allDoubtful = true;
    else if (e.kind === 'orphans-swept') for (const b of e.books) this.doubtful.add(b.bookId);
    else this.doubtful.add(e.bookId);
  }

  onChange(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  }
  private changed(): void {
    for (const l of this.listeners) {
      try {
        l();
      } catch (e) {
        console.error('marknest: box picture listener failed', e);
      }
    }
  }

  /**
   * A file or folder was made, moved or deleted (vault events): when it is in the pictures folder (or holds it),
   * the pictures are looked for again, and the reader's list shows them again.
   */
  vaultChanged(path: string, oldPath?: string): void {
    const root = this.root();
    const touches = (p: string | undefined) => !!p && (p === root || p.startsWith(`${root}/`) || root.startsWith(`${p}/`));
    if (!touches(path) && !touches(oldPath)) return;
    this.index = null;
    this.changed();
  }

  /** One operation at a time: making, tidying and saving never interleave. */
  private serial<T>(op: () => Promise<T>): Promise<T> {
    const run = this.queue.then(op);
    this.queue = run.catch(() => {});
    return run;
  }

  private load(): Record<string, BoxImageRecord> {
    if (this.records) return this.records;
    let records: Record<string, BoxImageRecord> = {};
    try {
      const raw = this.storage.load();
      if (raw !== null && raw !== undefined) {
        const v = (typeof raw === 'string' ? JSON.parse(raw) : raw) as { version?: number; images?: Record<string, BoxImageRecord> };
        if (v?.version !== 1 || typeof v.images !== 'object' || v.images === null) throw new Error('not a version 1 record');
        records = v.images;
      }
    } catch (e) {
      console.warn('marknest: the record of box pictures could not be read; pictures are made but none is tidied this session', e);
      this.unreadable = true;
    }
    this.records = records;
    return records;
  }

  private save(): void {
    if (this.unreadable || !this.records || this.closed()) return;
    try {
      this.storage.save(JSON.stringify({ version: 1, images: this.records }));
    } catch (e) {
      console.warn('marknest: could not keep the record of box pictures', e);
    }
  }

  /** Books with pictures this device made. */
  async bookIds(): Promise<string[]> {
    return [...new Set(Object.values(this.load()).map((r) => r.bookId))];
  }

  private byName(): Map<string, string[]> {
    const root = this.root();
    if (this.index?.root !== root) {
      const byName = new Map<string, string[]>();
      const prefix = `${root}/`;
      for (const f of this.deps.app.vault.getFiles()) {
        if (!f.path.startsWith(prefix)) continue;
        const list = byName.get(f.name);
        if (list) list.push(f.path);
        else byName.set(f.name, [f.path]);
      }
      for (const list of byName.values()) list.sort();
      this.index = { root, byName };
    }
    return this.index.byName;
  }

  /** The box's picture: the file of its name in `dir` (the note's folder there) if there is one, else the first by path. */
  private find(crop: BoxCrop, dir: string | null): TFile | null {
    const name = boxImageName(crop.page, crop.id);
    const paths = this.byName().get(name) ?? [];
    const path = dir && paths.includes(join(dir, name)) ? join(dir, name) : paths[0];
    return path ? this.deps.app.vault.getFileByPath(path) : null;
  }

  /** How wide a note shows the picture (pictureWidth), read once while the file stays the same. */
  private async widthOf(file: TFile, bytes?: ArrayBuffer): Promise<number | null> {
    const memo = this.widths.get(file.path);
    if (memo && memo.mtime === file.stat.mtime && memo.size === file.stat.size) return memo.width;
    const data = bytes ?? (await this.deps.app.vault.readBinary(file).catch(() => null));
    const width = data ? pictureWidth(data) : null;
    this.widths.set(file.path, { mtime: file.stat.mtime, size: file.stat.size, width });
    return width;
  }

  /**
   * The picture of an image box for the reader's list: a URL the page can load and its note width; null while
   * there is none (its width is read first, and the list told when it is).
   */
  image(a: Pick<Annotation, 'id' | 'location'> & { boxAs?: unknown }): { url: string; width: number } | null {
    const crop = cropOf(a);
    const file = crop ? this.find(crop, null) : null;
    if (!file) return null;
    const memo = this.widths.get(file.path);
    if (!memo || memo.mtime !== file.stat.mtime || memo.size !== file.stat.size) {
      if (!this.measuring.has(file.path)) {
        this.measuring.add(file.path);
        void this.widthOf(file)
          .catch(() => null)
          .finally(() => {
            this.measuring.delete(file.path);
            this.changed();
          });
      }
      return null;
    }
    return memo.width === null ? null : { url: this.deps.app.vault.getResourcePath(file), width: memo.width };
  }

  /**
   * Every image box's picture, by box id, for the note `noteName`: the ones already in the vault, and (with
   * `draw`) the missing ones drawn from the PDF, saved in `<pictures folder>/<note name>/` and
   * recorded as this device's. `missing`: how many image boxes are left without one (not drawn, or the PDF
   * unreadable: tried again next time).
   */
  ensure(f: BookFile, noteName: string, opts: { draw: boolean } = { draw: true }): Promise<{ images: Map<string, BoxImage>; missing: number }> {
    return this.serial(async () => {
      const records = this.load();
      const dir = join(this.root(), noteName);
      const images = new Map<string, BoxImage>();
      const missing: BoxCrop[] = [];
      let dirty = false;
      for (const crop of imageBoxes(f.annotations)) {
        const file = this.find(crop, dir);
        if (!file) {
          missing.push(crop);
          continue;
        }
        const rec = records[crop.id];
        if (rec?.orphanedAt) {
          delete rec.orphanedAt;
          dirty = true;
        }
        images.set(crop.id, { path: file.path, width: await this.widthOf(file) });
      }
      let made = 0;
      if (missing.length && opts.draw && !this.closed()) {
        let pictures = new Map<string, BoxPicture>();
        try {
          pictures = await this.deps.render(await this.deps.readPdf(f.book.path), missing);
        } catch (e) {
          console.warn(`marknest: could not draw the boxes of ${f.book.path}`, e);
        }
        for (const crop of missing) {
          const pic = pictures.get(crop.id);
          if (!pic || this.closed()) continue;
          const placed = await this.place(join(dir, boxImageName(crop.page, crop.id)), pic.bytes);
          if (!placed) continue;
          if (placed.made) {
            records[crop.id] = { bookId: f.book.id, path: placed.file.path, hash: await sha256Hex(pic.bytes), createdAt: this.now().toISOString() };
            dirty = true;
          }
          images.set(crop.id, { path: placed.file.path, width: await this.widthOf(placed.file, placed.made ? pic.bytes : undefined) });
          made++;
        }
      }
      if (dirty) this.save();
      if (made) this.changed();
      return { images, missing: missing.length - made };
    });
  }

  /**
   * A new picture at `path`. A file that is already there (a sync brought it just now) is the picture as it is,
   * never overwritten. Null when it couldn't be written.
   */
  private async place(path: string, bytes: ArrayBuffer): Promise<{ file: TFile; made: boolean } | null> {
    const { vault } = this.deps.app;
    const existing = vault.getAbstractFileByPath(path);
    if (existing) return existing instanceof TFile ? { file: existing, made: false } : null;
    try {
      // Each folder on the way: the notes folder, Marknest images, the note's own.
      await ensureFolders(vault, parentOf(path));
      const file = await vault.createBinary(path, bytes);
      // Found from now on, without waiting for the vault's event.
      this.index = null;
      return { file, made: true };
    } catch (e) {
      console.warn(`marknest: could not save the box picture ${path}`, e);
      return null;
    }
  }

  /**
   * The pictures folder moved (with the book notes, or to a folder of its own), from `from` to `to` (pictures
   * folders): this device's record follows it.
   */
  moved(from: string, to: string): void {
    const records = this.load();
    const old = `${from}/`;
    let dirty = false;
    for (const rec of Object.values(records)) {
      if (!rec.path.startsWith(old)) continue;
      rec.path = `${to}/${rec.path.slice(old.length)}`;
      dirty = true;
    }
    this.index = null;
    if (dirty) this.save();
  }

  /**
   * Tidies this device's pictures of one book's boxes that are gone or switched to text, under the rules above.
   * `f` is the book as Marknest has it; `notePath` its book note, which may mention the picture only as its own
   * content says (the metadata cache may be behind a note just written). Resolves to when to look again (ms),
   * for a picture still in its grace period or one the book file on disk does not agree on yet, or null.
   */
  sweep(bookId: string, f: BookFile, notePath: string | null): Promise<number | null> {
    return this.serial(async () => {
      const records = this.load();
      if (this.unreadable || this.allDoubtful || this.doubtful.has(bookId) || this.closed()) return null;
      const mine = Object.entries(records).filter(([, r]) => r.bookId === bookId && r.bookId === f.book.id);
      if (!mine.length) return null;
      const live = new Map(f.annotations.map((a) => [a.id, a]));
      const wanted = (a: Annotation | undefined) => !!a && boxShownAs(a) === 'image';
      let dirty = false;
      let next: number | null = null;
      const orphans: [string, BoxImageRecord][] = [];
      for (const [id, rec] of mine) {
        if (wanted(live.get(id))) {
          if (rec.orphanedAt) {
            delete rec.orphanedAt;
            dirty = true;
          }
        } else orphans.push([id, rec]);
      }
      if (orphans.length) {
        // The book on disk must agree, and must be newer than the picture: otherwise it may not know the box yet.
        const disk = await this.diskAnnotations(bookId);
        const time = await this.deps.bookFileTime(bookId).catch(() => null);
        const now = this.now().getTime();
        const grace = this.graceMs;
        for (const [id, rec] of orphans) {
          // Not yet agreed by the file on disk (a write not landed, a sync arriving): looked at again later.
          if (!disk || wanted(disk.get(id)) || time === null || !(time >= Date.parse(rec.createdAt))) {
            next = next === null ? now + grace : Math.min(next, now + grace);
            continue;
          }
          const since = rec.orphanedAt ? Date.parse(rec.orphanedAt) : NaN;
          // Seen gone for the first time (or a time that can't be read): only noted, and looked at again after the grace.
          if (Number.isNaN(since)) {
            rec.orphanedAt = new Date(now).toISOString();
            dirty = true;
            next = next === null ? now + grace : Math.min(next, now + grace);
            continue;
          }
          if (!(now >= since + grace)) {
            next = next === null ? since + grace : Math.min(next, since + grace);
            continue;
          }
          const outcome = await this.tidy(rec, notePath);
          if (outcome !== 'kept') {
            delete records[id];
            dirty = true;
          }
        }
      }
      if (dirty) {
        this.save();
        this.changed();
      }
      return next;
    });
  }

  /** The book file on disk, by annotation id; null when it is missing or does not parse. */
  private async diskAnnotations(bookId: string): Promise<Map<string, Annotation> | null> {
    try {
      const text = await this.deps.readBookFile(bookId);
      if (text === null) return null;
      const v = JSON.parse(text) as Partial<BookFile>;
      if (v.version !== 1 || !v.book || v.book.id !== bookId || !Array.isArray(v.annotations)) return null;
      return new Map(v.annotations.map((a) => [a.id, a]));
    } catch {
      return null;
    }
  }

  /**
   * One orphaned picture: `trashed`; `released` (already gone, or changed by someone: the file is left and the
   * record dropped); or `kept` (something still mentions it: tried again later).
   */
  private async tidy(rec: BoxImageRecord, notePath: string | null): Promise<'trashed' | 'released' | 'kept'> {
    const { vault } = this.deps.app;
    const file = vault.getFileByPath(rec.path);
    if (!file) return 'released';
    const hash = await sha256Hex(await vault.readBinary(file)).catch(() => null);
    if (hash === null) return 'kept';
    if (hash !== rec.hash) return 'released';
    if (await this.mentioned(file, notePath)) return 'kept';
    if (this.closed()) return 'kept';
    try {
      // The tidy runs on its own, with no one asked: the picture goes to the system trash, never deleted outright
      // (FileManager.trashFile would follow a setting that deletes for good).
      await vault.trash(file, true);
      this.index = null;
      return 'trashed';
    } catch (e) {
      console.warn(`marknest: could not move ${rec.path} to the trash`, e);
      return 'kept';
    }
  }

  /**
   * True when any note or canvas mentions the file: a resolved link or embed (the metadata cache), an
   * unresolved one with its name, or its name anywhere in the text (a canvas card, a link the cache has not
   * seen yet). The book's own note counts only by what it says now.
   */
  private async mentioned(file: TFile, notePath: string | null): Promise<boolean> {
    const { vault, metadataCache } = this.deps.app;
    const stem = stemOf(file.name);
    for (const [src, dests] of Object.entries(metadataCache.resolvedLinks ?? {})) {
      if (src !== notePath && dests?.[file.path]) return true;
    }
    for (const [src, dests] of Object.entries(metadataCache.unresolvedLinks ?? {})) {
      if (src !== notePath && Object.keys(dests ?? {}).some((k) => k.includes(stem))) return true;
    }
    for (const f of vault.getFiles()) {
      if (f.extension !== 'md' && f.extension !== 'canvas') continue;
      const text = await (f.path === notePath ? vault.read(f) : vault.cachedRead(f)).catch(() => null);
      // Unreadable: it might mention it.
      if (text === null || text.includes(stem)) return true;
    }
    return false;
  }
}
