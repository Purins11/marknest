import type { Highlight, Part } from '../store/types';
import type { BlockText, Spot } from './text';

/** How much text before and after a highlight is kept to tell its place from another with the same words. */
export const CONTEXT = 32;

/** The part (quote and context) for a spot of a block. */
export function partAt(b: BlockText, start: number, end: number): Part {
  return {
    quote: b.text.slice(start, end),
    before: b.text.slice(Math.max(0, start - CONTEXT), start),
    after: b.text.slice(end, end + CONTEXT),
  };
}

function commonSuffix(a: string, b: string): number {
  let n = 0;
  while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++;
  return n;
}

function commonPrefix(a: string, b: string): number {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n++;
  return n;
}

/**
 * The part for a spot, as it is stored: its quote and context, and, when the same words with the same
 * context are in the note more than once (a repeated paragraph), which of those places it is.
 */
export function partIn(blocks: readonly BlockText[], s: Spot): Part {
  const part = partAt(blocks[s.block], s.start, s.end);
  const same = places(part, blocks).filter((p) => p.exact);
  if (same.length > 1) {
    const n = same.findIndex((p) => p.block === s.block && p.start === s.start);
    if (n >= 0) part.n = n;
  }
  return part;
}

export interface Found extends Spot {
  /** The text around it is the same as when it was made. */
  exact: boolean;
}

/**
 * Where a part is in these blocks: every place its quote appears is scored by how much of the text before
 * and after still matches; the best one wins (the first, on a tie). A place is taken when its context
 * matches in full, or well enough (8 characters), or when the quote appears only once and is long enough
 * not to be a chance match. Otherwise the part has no place (its text was edited away).
 */
export function findPart(part: Part, blocks: readonly BlockText[]): Found | null {
  const all = places(part, blocks);
  if (all.length === 0) return null;
  // A repeated paragraph: the same place among the identical ones, while there are still that many.
  const same = all.filter((p) => p.exact);
  const pick = part.n !== undefined && same.length > part.n ? same[part.n] : all.reduce((a, p) => (p.score > a.score ? p : a));
  const want = part.before.length + part.after.length;
  if (pick.exact || pick.score >= Math.min(8, want) || (all.length === 1 && part.quote.length >= 12)) {
    return { block: pick.block, start: pick.start, end: pick.end, exact: pick.exact };
  }
  return null;
}

/** Every place the part's quote appears, in reading order, with how much of its context still matches. */
function places(part: Part, blocks: readonly BlockText[]): (Found & { score: number })[] {
  const out: (Found & { score: number })[] = [];
  const want = part.before.length + part.after.length;
  blocks.forEach((b, block) => {
    for (let i = b.text.indexOf(part.quote); i >= 0; i = b.text.indexOf(part.quote, i + 1)) {
      const end = i + part.quote.length;
      const score =
        commonSuffix(part.before, b.text.slice(Math.max(0, i - CONTEXT), i)) + commonPrefix(part.after, b.text.slice(end, end + CONTEXT));
      out.push({ block, start: i, end, exact: score === want, score });
    }
  });
  return out;
}

/** Where a highlight's parts are now (the ones still found). */
export function findHighlight(h: Highlight, blocks: readonly BlockText[]): Found[] {
  const out: Found[] = [];
  for (const p of h.parts) {
    const f = findPart(p, blocks);
    if (f) out.push(f);
  }
  return out;
}

export type Plan = { kind: 'create' } | { kind: 'update'; target: Highlight } | { kind: 'merge'; keep: Highlight; drop: Highlight[]; spots: Spot[] };

const overlaps = (a: Spot, b: Spot) => a.block === b.block && a.start < b.end && b.start < a.end;
const inside = (a: Spot, b: Spot) => a.block === b.block && b.start <= a.start && a.end <= b.end;

const byAge = (a: Highlight, b: Highlight) =>
  a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

/** Spots joined where they overlap or touch, per block, in reading order. */
export function unionSpots(spots: readonly Spot[]): Spot[] {
  const sorted = [...spots].sort((a, b) => a.block - b.block || a.start - b.start);
  const out: Spot[] = [];
  for (const s of sorted) {
    const last = out[out.length - 1];
    if (last && last.block === s.block && s.start <= last.end) last.end = Math.max(last.end, s.end);
    else out.push({ ...s });
  }
  return out;
}

/**
 * As in Readside, a highlight over a highlight never stacks (one Delete removes what the reader sees):
 * - a selection inside one highlight changes that highlight;
 * - a selection that overlaps or covers highlights merges them into one over the union (the oldest stays);
 * - otherwise it is a new highlight.
 * Ranges that only touch at an end don't overlap.
 */
export function planHighlight(selection: readonly Spot[], painted: ReadonlyMap<string, { h: Highlight; spots: Spot[] }>): Plan {
  const hits = [...painted.values()].filter(({ spots }) => spots.some((s) => selection.some((sel) => overlaps(s, sel))));
  if (hits.length === 0) return { kind: 'create' };
  if (hits.length === 1 && selection.every((sel) => hits[0].spots.some((s) => inside(sel, s)))) return { kind: 'update', target: hits[0].h };
  const ordered = hits.map((x) => x.h).sort(byAge);
  const spots = unionSpots([...selection, ...hits.flatMap((x) => x.spots)]);
  return { kind: 'merge', keep: ordered[0], drop: ordered.slice(1), spots };
}
