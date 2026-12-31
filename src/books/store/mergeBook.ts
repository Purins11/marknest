// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: obsidian/src/store/mergeBook.ts.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: covers (`masks`) are joined by id as highlights are, and compared.
import { masksOf } from '../lib/covers';
import type { BookFile, Tombstone } from './types';

/**
 * Fork: two copies of one book file merged, for Obsidian Sync (which keeps only the copy that arrives last).
 * Highlights and thoughts are joined by id; for an id in both, the newer `updatedAt` wins. A deletion is kept
 * as a tombstone (`deleted`), so an item deleted on one device stays deleted, even when the other device
 * changed it meanwhile; an Undo marks its tombstone restored. The book record (reading position, zoom, path)
 * is this device's. The result depends only on the two copies' content, never on which device merges, so
 * two devices that merged the same changes agree and nothing is written back and forth.
 */

/** JSON with object keys sorted: equal content gives equal text whatever the key order. */
export function stableJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableJson(o[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v) ?? 'null';
}

const isTombstone = (v: unknown): v is Tombstone => {
  const t = v as Tombstone | null;
  return !!t && typeof t === 'object' && typeof t.id === 'string' && typeof t.at === 'string' && (t.restoredAt === undefined || typeof t.restoredAt === 'string');
};

/** The book's tombstones (a malformed list, or malformed entries, count as none). */
export function tombstonesOf(f: { deleted?: unknown }): Tombstone[] {
  return Array.isArray(f.deleted) ? f.deleted.filter(isTombstone) : [];
}

/** An item deleted now: its tombstone says so (a restored one is deleted again). */
export function tombstone(f: BookFile, id: string, at: string): void {
  const list = tombstonesOf(f).filter((t) => t.id !== id);
  list.push({ id, at });
  f.deleted = list;
}

/** A deleted item back (Undo, same id): its tombstone is marked restored, so an older one elsewhere loses. */
export function untombstone(f: BookFile, id: string, at: string): void {
  const list = tombstonesOf(f);
  const t = list.find((x) => x.id === id);
  if (!t) return;
  t.restoredAt = at;
  f.deleted = list;
}

const eventTime = (t: Tombstone) => (t.restoredAt !== undefined && t.restoredAt > t.at ? t.restoredAt : t.at);

/**
 * Of two versions of one record, the one to keep: the larger `time`; on a tie the one with more in it (an
 * automatic label set, say), then the larger text. Symmetric, so both devices pick the same.
 */
function pick<T>(a: T, b: T, time: (x: T) => string): T {
  const ta = time(a);
  const tb = time(b);
  if (ta !== tb) return ta > tb ? a : b;
  const ja = stableJson(a);
  const jb = stableJson(b);
  if (ja === jb) return a;
  if (ja.length !== jb.length) return ja.length > jb.length ? a : b;
  return ja > jb ? a : b;
}

/** Joins two lists by id: `mine`'s order, then what only `theirs` has, in its order. */
function join<T extends { id: string }>(mine: readonly T[], theirs: readonly T[], time: (x: T) => string): T[] {
  const other = new Map(theirs.map((x) => [x.id, x]));
  const seen = new Set<string>();
  const out: T[] = [];
  for (const x of mine) {
    if (seen.has(x.id)) continue;
    seen.add(x.id);
    const y = other.get(x.id);
    out.push(y === undefined ? x : pick(x, y, time));
  }
  for (const y of theirs) {
    if (seen.has(y.id)) continue;
    seen.add(y.id);
    out.push(y);
  }
  return out;
}

const updated = (x: { updatedAt: string }) => (typeof x.updatedAt === 'string' ? x.updatedAt : '');

/** `mine` and `theirs` merged into a new book file (neither is changed). */
export function mergeBooks(mine: BookFile, theirs: BookFile): BookFile {
  const deleted = join(tombstonesOf(mine), tombstonesOf(theirs), eventTime);
  const gone = new Set(deleted.filter((t) => t.restoredAt === undefined).map((t) => t.id));
  const allAnnotations = join(mine.annotations, theirs.annotations, updated);
  const annotations = allAnnotations.filter((a) => !gone.has(a.id));
  const kept = new Set(annotations.map((a) => a.id));
  const placeOf = new Map(allAnnotations.map((a) => [a.id, a.location]));
  const thoughts = join(mine.thoughts, theirs.thoughts, updated)
    .filter((t) => !gone.has(t.id))
    .map((t) => {
      // Its highlight was deleted on the other device: it keeps the highlight's place, as a delete does here.
      if (t.anchorId === null || kept.has(t.anchorId) || !gone.has(t.anchorId)) return t;
      return { ...t, anchorId: null, location: placeOf.get(t.anchorId) ?? t.location };
    });
  // Marknest: covers as highlights: by id, the newer `updatedAt`, a deleted one stays deleted.
  const masks = join(masksOf(mine), masksOf(theirs), updated).filter((m) => !gone.has(m.id));
  const out: BookFile = { ...theirs, ...mine, book: mine.book, annotations, thoughts };
  if (deleted.length) out.deleted = deleted;
  else delete out.deleted;
  if (masks.length) out.masks = masks;
  else delete out.masks;
  return JSON.parse(JSON.stringify(out)) as BookFile;
}

/** Same highlights, thoughts, covers and tombstones (order and key order aside); the book record is not compared. */
export function sameContent(a: BookFile, b: BookFile): boolean {
  const sorted = (xs: readonly unknown[]) => xs.map(stableJson).sort();
  const key = (f: BookFile) => stableJson([sorted(f.annotations), sorted(f.thoughts), sorted(tombstonesOf(f)), sorted(masksOf(f))]);
  return key(a) === key(b);
}
