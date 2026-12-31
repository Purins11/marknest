/**
 * Covers (Marknest): areas of a PDF page drawn to be hidden in practice mode. Their names (no text of the page is
 * ever in them), what a stored one must look like, and the book file's list of them.
 */
import type { Mask, PdfBox } from '../model/types';

/** What a cover is called, by its number in practice mode's reading order (lib/practice.ts answerNumbers). */
export const coverName = (n: number): string => `Cover ${n}`;

/** Smallest side a cover keeps, as a fraction of the page (a slip of the pointer draws none). */
export const MIN_COVER_SIDE = 0.005;

const isFraction = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;

/** A box that fits on its page, with both sides long enough to be seen. */
export function isCoverBox(b: unknown): b is PdfBox {
  const x = b as PdfBox | null;
  return (
    !!x &&
    typeof x === 'object' &&
    isFraction(x.x) &&
    isFraction(x.y) &&
    isFraction(x.w) &&
    isFraction(x.h) &&
    x.w >= MIN_COVER_SIDE &&
    x.h >= MIN_COVER_SIDE &&
    x.x + x.w <= 1 + 1e-9 &&
    x.y + x.h <= 1 + 1e-9
  );
}

/** A stored cover as this version reads it; anything else in the list is left out (and kept as it was on disk until a change). */
export function isMask(v: unknown): v is Mask {
  const m = v as Mask | null;
  return (
    !!m &&
    typeof m === 'object' &&
    typeof m.id === 'string' &&
    m.id !== '' &&
    Number.isInteger(m.page) &&
    m.page >= 1 &&
    isCoverBox(m.box) &&
    typeof m.createdAt === 'string' &&
    typeof m.updatedAt === 'string'
  );
}

/** The covers of a book file (a missing or malformed list, or malformed entries, count as none). */
export function masksOf(f: { masks?: unknown }): Mask[] {
  return Array.isArray(f.masks) ? f.masks.filter(isMask) : [];
}

/** Reading order: by page, then top to bottom, then left to right (then id, so equal places keep one order). */
export function byPlace(a: Mask, b: Mask): number {
  return a.page - b.page || a.box.y - b.box.y || a.box.x - b.box.x || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/** The smallest side a cover keeps when it is resized (page fractions): small enough for one short word. */
export const MIN_RESIZED_COVER = 0.01;

const round4 = (v: number) => Math.round(v * 1e4) / 1e4;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** The cover with its bottom right corner moved by `dw`, `dh`: its top left stays; MIN_RESIZED_COVER at least, on the page. */
export function resizedCover(box: PdfBox, dw: number, dh: number): PdfBox {
  const w = clamp(box.w + dw, Math.min(MIN_RESIZED_COVER, 1 - box.x), 1 - box.x);
  const h = clamp(box.h + dh, Math.min(MIN_RESIZED_COVER, 1 - box.y), 1 - box.y);
  return { x: box.x, y: box.y, w: round4(w), h: round4(h) };
}
