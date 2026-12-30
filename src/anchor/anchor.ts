import type { TextPart } from '../books/lib/textBoxes';
import type { Highlight, Part, PartMath } from '../store/types';
import type { BlockText, Spot } from './text';

/** How much text before and after a highlight is kept to tell its place from another with the same words. */
export const CONTEXT = 32;

/**
 * The part (quote and context) for a spot of a block, and the formulas it takes in, each by where it sits in
 * the quote. The quote and context are counted as ever, without formulas.
 */
export function partAt(b: BlockText, start: number, end: number, math?: readonly number[]): Part {
  const part: Part = {
    quote: b.text.slice(start, end),
    before: b.text.slice(Math.max(0, start - CONTEXT), start),
    after: b.text.slice(end, end + CONTEXT),
  };
  const fs = (math ?? []).map((i) => b.maths[i]).filter((f) => f !== undefined);
  if (fs.length) {
    part.math = fs.map((f): PartMath => {
      const m: PartMath = { at: f.at - start, tex: f.tex };
      if (f.display) m.display = true;
      const space = f.space.before && f.space.after ? 'both' : f.space.before ? 'before' : f.space.after ? 'after' : null;
      if (space) m.space = space;
      return m;
    });
  }
  return part;
}

/** The text before and after a block (the nearest ones with words): a block without words' context. */
function around(blocks: readonly BlockText[], block: number): { before: string; after: string } {
  let before = '';
  let after = '';
  for (let i = block - 1; i >= 0 && !before; i--) before = blocks[i].text.slice(-CONTEXT);
  for (let i = block + 1; i < blocks.length && !after; i++) after = blocks[i].text.slice(0, CONTEXT);
  return { before, after };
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
  const part = partAt(blocks[s.block], s.start, s.end, s.math);
  // A formula on a line of its own has no words around it: the paragraphs before and after it are its context.
  if (part.quote === '' && blocks[s.block].text === '') Object.assign(part, around(blocks, s.block));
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
    const found: Found = { block: pick.block, start: pick.start, end: pick.end, exact: pick.exact };
    if (pick.math) found.math = pick.math;
    return found;
  }
  return null;
}

/**
 * Every place the part's quote appears, in reading order, with how much of its context still matches, and
 * the formulas it takes in there: every one inside it, and at its start and end as many as the part kept
 * there. A part of formulas alone (no quote) is at each place those formulas stand together.
 */
function places(part: Part, blocks: readonly BlockText[]): (Found & { score: number })[] {
  const out: (Found & { score: number })[] = [];
  const want = part.before.length + part.after.length;
  const kept = part.math ?? [];
  const push = (b: BlockText, block: number, i: number, end: number, math: number[]) => {
    const ctx = part.quote === '' && b.text === '' ? around(blocks, block) : { before: b.text.slice(Math.max(0, i - CONTEXT), i), after: b.text.slice(end, end + CONTEXT) };
    const score = commonSuffix(part.before, ctx.before) + commonPrefix(part.after, ctx.after);
    const f: Found & { score: number } = { block, start: i, end, exact: score === want, score };
    if (math.length) f.math = math;
    out.push(f);
  };
  blocks.forEach((b, block) => {
    if (part.quote === '') {
      if (kept.length === 0) return;
      for (let i = 0; i + kept.length <= b.maths.length; i++) {
        const run = b.maths.slice(i, i + kept.length);
        const at = run[0].at;
        if (run.every((f, j) => f.at === at && (kept[j].tex === '' || f.tex === '' || f.tex === kept[j].tex))) {
          push(b, block, at, at, run.map((_, j) => i + j));
        }
      }
      return;
    }
    const atStart = kept.filter((m) => m.at === 0).length;
    const atEnd = kept.filter((m) => m.at === part.quote.length).length;
    for (let i = b.text.indexOf(part.quote); i >= 0; i = b.text.indexOf(part.quote, i + 1)) {
      const end = i + part.quote.length;
      const math: number[] = [];
      const first = b.maths.flatMap((f, k) => (f.at === i ? [k] : []));
      const last = b.maths.flatMap((f, k) => (f.at === end ? [k] : []));
      math.push(...first.slice(first.length - atStart));
      b.maths.forEach((f, k) => {
        if (f.at > i && f.at < end) math.push(k);
      });
      math.push(...last.slice(0, atEnd));
      push(b, block, i, end, [...new Set(math)].sort((x, y) => x - y));
    }
  });
  return out;
}

/** A part's words and formulas, in reading order (a formula whose source is unknown is left out). */
export function partPieces(p: Part): TextPart[] {
  const out: TextPart[] = [];
  const text = (t: string) => {
    if (!t) return;
    const last = out[out.length - 1];
    if (last?.kind === 'text') last.text += t;
    else out.push({ kind: 'text', text: t });
  };
  const math = [...(p.math ?? [])].filter((m) => m.tex).sort((a, b) => a.at - b.at);
  // The text keeps one space for the spaces typed around a formula: they go back where words meet it.
  const endsWord = () => {
    const last = out[out.length - 1];
    return last !== undefined && !(last.kind === 'text' && last.text.endsWith(' '));
  };
  let i = 0;
  for (const m of math) {
    const at = Math.max(i, Math.min(m.at, p.quote.length));
    text(p.quote.slice(i, at));
    if ((m.space === 'before' || m.space === 'both') && endsWord()) text(' ');
    const display = m.display === true;
    out.push({ kind: 'math', source: m.tex, display, raw: display ? `$$${m.tex}$$` : `$${m.tex}$` });
    const next = p.quote[at];
    if ((m.space === 'after' || m.space === 'both') && next !== undefined && next !== ' ') text(' ');
    i = at;
  }
  text(p.quote.slice(i));
  return out;
}

/** A part as text, its formulas as typed (`$…$`, `$$…$$`): what is copied, translated and listed. */
export const partText = (p: Part): string => partPieces(p).map((x) => (x.kind === 'text' ? x.text : x.raw)).join('');

/** A highlight's parts as pieces, joined by `sep`. */
export function quotePieces(parts: readonly Part[], sep: string): TextPart[] {
  const out: TextPart[] = [];
  for (const x of parts.flatMap((p, i) => (i === 0 ? partPieces(p) : [{ kind: 'text' as const, text: sep }, ...partPieces(p)]))) {
    const last = out[out.length - 1];
    if (x.kind === 'text' && last?.kind === 'text') last.text += x.text;
    else out.push(x.kind === 'text' ? { ...x } : x);
  }
  return out;
}

/** Where a thought on this highlight keeps its place: its first part with words (none: it keeps none). */
export const placeOf = (h: Highlight): Part | undefined => h.parts.find((p) => p.quote !== '');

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

/** Spots overlap when their text does, or they take in the same formula. */
const overlaps = (a: Spot, b: Spot) =>
  a.block === b.block && ((a.start < b.end && b.start < a.end) || (a.math ?? []).some((i) => (b.math ?? []).includes(i)));
const inside = (a: Spot, b: Spot) =>
  a.block === b.block && b.start <= a.start && a.end <= b.end && (a.math ?? []).every((i) => (b.math ?? []).includes(i));

const byAge = (a: Highlight, b: Highlight) =>
  a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

/** Spots joined where they overlap or touch, per block, in reading order. */
export function unionSpots(spots: readonly Spot[]): Spot[] {
  const sorted = [...spots].sort((a, b) => a.block - b.block || a.start - b.start);
  const out: Spot[] = [];
  for (const s of sorted) {
    const last = out[out.length - 1];
    if (last && last.block === s.block && s.start <= last.end) {
      last.end = Math.max(last.end, s.end);
      if (s.math?.length) last.math = [...new Set([...(last.math ?? []), ...s.math])].sort((x, y) => x - y);
    } else out.push(s.math ? { ...s, math: [...s.math] } : { ...s });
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
