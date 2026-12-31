/**
 * The page text under covers in practice mode (Marknest): it can't be selected or copied, and search neither finds
 * it nor shows it beside another hit. A rendered page's text runs that reach a covered area are marked (no
 * selection over them); for search, which reads pages that aren't rendered too, the characters under a cover are
 * found from the PDF's own text positions and replaced before the page's text is searched.
 */
import type { PdfBox } from '../../model/types';
import type { SearchBatch } from '../types';

/** The covered areas of each page (page fractions); pages without any are absent. */
export type HiddenAreas = ReadonlyMap<number, readonly PdfBox[]>;

/** The class of a text-layer run under a covered area. */
export const HIDDEN_CLASS = 'is-hidden-text';

/** What a covered character becomes in the text search reads: a private-use character no query types. */
export const HIDDEN_CHAR = '\uE000';

/** What a run of covered characters shows as in a search result. */
export const HIDDEN_SNIPPET = '■■■';

interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const overlaps = (r: Rect, b: PdfBox) => r.left < b.x + b.w && r.right > b.x && r.top < b.y + b.h && r.bottom > b.y;

/**
 * Marks the runs of a rendered page's text layer that reach a covered area (HIDDEN_CLASS), and unmarks the rest.
 * `page` is the page's box on screen; `boxes` its covered areas (none: every run unmarked).
 */
export function markHiddenSpans(textLayer: HTMLElement, page: DOMRect, boxes: readonly PdfBox[] | undefined): void {
  const spans = textLayer.querySelectorAll<HTMLElement>('span:not(.markedContent)');
  for (const span of Array.from(spans)) {
    let hidden = false;
    if (boxes?.length && page.width > 0 && page.height > 0) {
      const r = span.getBoundingClientRect();
      if (r.width > 0 || r.height > 0) {
        const f: Rect = {
          left: (r.left - page.left) / page.width,
          top: (r.top - page.top) / page.height,
          right: (r.right - page.left) / page.width,
          bottom: (r.bottom - page.top) / page.height,
        };
        hidden = boxes.some((b) => overlaps(f, b));
      }
    }
    span.classList.toggle(HIDDEN_CLASS, hidden);
  }
}

/** The selection reaches a marked run inside `root`. */
export function rangeTouchesHidden(range: Range, root: HTMLElement): boolean {
  for (const el of Array.from(root.querySelectorAll(`.${HIDDEN_CLASS}`))) {
    if (range.intersectsNode(el)) return true;
  }
  return false;
}

/** The selection's text without its marked runs (a text layer's line breaks kept). */
export function textWithoutHidden(range: Range): string {
  const frag = range.cloneContents();
  for (const el of Array.from(frag.querySelectorAll(`.${HIDDEN_CLASS}`))) el.remove();
  let out = '';
  const walk = (n: Node) => {
    if (n.nodeType === Node.TEXT_NODE) out += (n as Text).data;
    else if (n.nodeName === 'BR') out += '\n';
    else n.childNodes.forEach(walk);
  };
  frag.childNodes.forEach(walk);
  return out;
}

/** A text item as pdf.js gives it (getTextContent), with what its place needs. */
export interface PositionedItem {
  str: string;
  hasEOL?: boolean;
  /** The item's text matrix. */
  transform?: number[];
  /** Its advance along the line, in page units. */
  width?: number;
  /** Its font size, in page units. */
  height?: number;
}

/** A page's viewport at scale 1: its transform (PDF units to screen pixels) and size. */
export interface PageViewport {
  transform: number[];
  width: number;
  height: number;
}

const mul = (m: number[], n: number[]): number[] => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
];

/** Of a character's width, how much at each side may touch a cover and still count as outside it. */
const EDGE = 0.1;

/**
 * Offsets, in the page's text as joinTextItems builds it, of the characters under `boxes`: [start, end) ranges.
 * A level line's characters are placed by an even share of its width (each counts if it reaches a box); a line
 * that is turned or vertical counts whole if its box reaches one. Every item is taken a little taller than its
 * font (descenders), so a character at a cover's edge is rather hidden than shown.
 */
export function hiddenRanges(items: readonly (PositionedItem | { type: string })[], viewport: PageViewport, boxes: readonly PdfBox[]): [number, number][] {
  const out: [number, number][] = [];
  const push = (start: number, end: number) => {
    const last = out[out.length - 1];
    if (last && last[1] >= start) last[1] = Math.max(last[1], end);
    else out.push([start, end]);
  };
  const vw = viewport.width;
  const vh = viewport.height;
  let offset = 0;
  for (const it of items) {
    if (!('str' in it) || typeof it.str !== 'string') continue;
    const n = it.str.length;
    const start = offset;
    offset += n + (it.hasEOL ? 1 : 0);
    if (!n || !it.transform || it.transform.length < 6 || vw <= 0 || vh <= 0) continue;
    const tx = mul(viewport.transform, it.transform);
    const fontHeight = Math.hypot(tx[2], tx[3]);
    const scaleX = Math.hypot(viewport.transform[0], viewport.transform[1]) || 1;
    const advance = (it.width ?? 0) * scaleX;
    const level = Math.abs(tx[1]) <= 1e-3 * Math.abs(tx[0]) && tx[0] > 0;
    if (level && advance > 0 && fontHeight > 0) {
      const top = (tx[5] - fontHeight * 0.85) / vh;
      const bottom = (tx[5] + fontHeight * 0.25) / vh;
      const each = advance / n;
      for (let i = 0; i < n; i++) {
        const left = (tx[4] + each * (i + EDGE)) / vw;
        const right = (tx[4] + each * (i + 1 - EDGE)) / vw;
        if (boxes.some((b) => overlaps({ left, top, right, bottom }, b))) push(start + i, start + i + 1);
      }
      continue;
    }
    // Turned or vertical: the box of the item's corners, the whole item.
    const size = Math.max(fontHeight, 1);
    const len = Math.max(advance, size);
    const ux = tx[0] / (Math.hypot(tx[0], tx[1]) || 1);
    const uy = tx[1] / (Math.hypot(tx[0], tx[1]) || 1);
    const xs = [tx[4], tx[4] + ux * len, tx[4] - uy * size, tx[4] + ux * len - uy * size];
    const ys = [tx[5], tx[5] + uy * len, tx[5] - ux * size, tx[5] + uy * len - ux * size];
    const r = { left: Math.min(...xs) / vw, right: Math.max(...xs) / vw, top: Math.min(...ys) / vh, bottom: Math.max(...ys) / vh };
    if (boxes.some((b) => overlaps(r, b))) push(start, start + n);
  }
  return out;
}

/** `text` with the characters of `ranges` replaced by HIDDEN_CHAR: the same length, so offsets still hold. */
export function maskText(text: string, ranges: readonly [number, number][]): string {
  if (!ranges.length) return text;
  let out = '';
  let at = 0;
  for (const [s, e] of ranges) {
    const start = Math.max(at, Math.min(s, text.length));
    const end = Math.max(start, Math.min(e, text.length));
    out += text.slice(at, start) + HIDDEN_CHAR.repeat(end - start);
    at = end;
  }
  return out + text.slice(at);
}

const hide = (s: string) => (s.includes(HIDDEN_CHAR) ? s.replace(/\uE000+/g, HIDDEN_SNIPPET) : s);

/** Search batches whose snippets show a run of covered characters as HIDDEN_SNIPPET. */
export async function* hiddenSnippets(batches: AsyncIterable<SearchBatch>): AsyncGenerator<SearchBatch> {
  for await (const b of batches) {
    yield {
      ...b,
      hits: b.hits.map((h) => ({ ...h, snippet: { before: hide(h.snippet.before), match: hide(h.snippet.match), after: hide(h.snippet.after) } })),
    };
  }
}
