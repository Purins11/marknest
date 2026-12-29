// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: obsidian/test/pdfBox.test.ts.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: import paths.
import { describe, expect, it, vi } from 'vitest';
import { boxOf, isBlankBox, pageLocation, parseLocation, pdfLocation, serializeLocation, spotOf, withoutBox, withSpot } from '../../src/books/model/location';
import type { Annotation, Location, PdfBox } from '../../src/books/model/types';
import { applyHighlight, collapseDuplicates, distinctBoxLocation, planHighlight } from '../../src/books/features/reader/highlightRules';
import { anchorFor } from '../../src/books/renderers/pdf/anchors';
import { BOXED_AREA_QUOTE, boxText, dragBox, MIN_BOX_PX, nearestOffset, tooSmallBox, type CharBox } from '../../src/books/renderers/pdf/boxText';
import { quoteMatches } from '../../src/books/renderers/pdf/findQuote';
import { BOX_EDGE_PX, pickHit, type HitRect } from '../../src/books/renderers/pdf/highlightStyle';
import { pluginAdapter, ROOT } from './helpers';
import { VaultBackend } from '../../src/books/backend/vaultBackend';
import { BookStore } from '../../src/books/store/bookStore';

const BOX: PdfBox = { x: 0.1, y: 0.2, w: 0.3, h: 0.15 };
const boxed = (start: number, end: number, box: PdfBox = BOX, page = 2): Location =>
  pdfLocation({ page, start, end, box });

let n = 0;
const ann = (location: Location, quote: string, extra: Partial<Annotation> = {}): Annotation => ({
  id: `a${++n}`,
  bookId: 'b1',
  location: serializeLocation(location),
  quote,
  color: 'yellow',
  note: null,
  unanchored: false,
  createdAt: `2026-12-24T00:00:0${n % 10}.000Z`,
  updatedAt: `2026-12-24T00:00:0${n % 10}.000Z`,
  ...extra,
});

describe('a box in a pdf location', () => {
  it('round-trips through the stored JSON, and an invalid box is dropped but the text place kept', () => {
    const loc = boxed(5, 40);
    expect(parseLocation(serializeLocation(loc))).toEqual(loc);
    for (const bad of [
      { x: 0.5, y: 0.2, w: 0.6, h: 0.1 }, // past the right edge
      { x: 0.1, y: 0.2, w: 0, h: 0.1 }, // no width
      { x: -0.1, y: 0.2, w: 0.3, h: 0.1 },
      { x: 0.1, y: Number.NaN, w: 0.3, h: 0.1 },
      { x: '0.1', y: 0.2, w: 0.3, h: 0.1 },
      'box',
      null,
    ]) {
      const raw = JSON.stringify({ kind: 'pdf', value: { page: 2, start: 5, end: 40, box: bad }, label: 'p. 2' });
      const got = parseLocation(raw);
      expect(got).toEqual(pdfLocation({ page: 2, start: 5, end: 40 }));
      expect(boxOf(got)).toBeNull();
    }
  });

  it('withSpot keeps the box (a re-anchor or merge moves only its text); page and plain places drop it', () => {
    const moved = withSpot(boxed(5, 40), { page: 2, start: 7, end: 44 });
    expect(boxOf(moved)).toEqual(BOX);
    expect(spotOf(moved)).toEqual({ page: 2, start: 7, end: 44 });
    expect(pageLocation(boxed(5, 40))).toEqual(pdfLocation({ page: 2, start: 0, end: 0 }));
    expect(withoutBox(boxed(5, 40))).toEqual(pdfLocation({ page: 2, start: 5, end: 40 }));
    expect(boxOf(pdfLocation({ page: 2, start: 5, end: 40 }))).toBeNull();
  });

  it('is never merged with highlights, either way, nor recoloured as one', () => {
    const box = ann(boxed(10, 60), 'inside');
    const hl = ann(pdfLocation({ page: 2, start: 20, end: 30 }), 'over');
    // A selection over the text inside a box: a new highlight, the box untouched.
    expect(planHighlight([box], 'b1', pdfLocation({ page: 2, start: 20, end: 30 }))).toEqual({ kind: 'create' });
    expect(planHighlight([box], 'b1', pdfLocation({ page: 2, start: 10, end: 60 }))).toEqual({ kind: 'create' });
    // A box drawn over a highlight: a new box, the highlight untouched.
    expect(planHighlight([hl], 'b1', boxed(10, 60))).toEqual({ kind: 'create' });
    // Two highlights still merge across a box between them.
    const a = ann(pdfLocation({ page: 2, start: 0, end: 15 }), 'a');
    const plan = planHighlight([a, box], 'b1', pdfLocation({ page: 2, start: 12, end: 25 }));
    expect(plan.kind).toBe('merge');
    expect(plan.kind === 'merge' && plan.overlapped.map((x) => x.id)).toEqual([a.id]);
  });

  it('a drawn box is created as is, with nothing updated or removed', async () => {
    const hl = ann(pdfLocation({ page: 2, start: 20, end: 30 }), 'over');
    const ops = {
      create: vi.fn(async (input: { location: Location; quote: string }) => ann(input.location, input.quote)),
      update: vi.fn(),
      remove: vi.fn(),
      updateThought: vi.fn(),
      thoughts: [],
      quoteAt: vi.fn(async () => null),
      patchesQuote: true,
    };
    const out = await applyHighlight([hl], 'b1', { location: boxed(10, 60), quote: 'inside' }, ops);
    expect(out.kind).toBe('created');
    expect(ops.create).toHaveBeenCalledWith({ location: boxed(10, 60), quote: 'inside', color: 'yellow' });
    expect(ops.update).not.toHaveBeenCalled();
    expect(ops.remove).not.toHaveBeenCalled();
    expect(ops.quoteAt).not.toHaveBeenCalled();
  });

  it('collapseDuplicates leaves boxes alone, even over the very same text as a highlight', async () => {
    const hl = ann(pdfLocation({ page: 2, start: 10, end: 60 }), 'same text');
    const box = ann(boxed(10, 60), 'same text');
    const box2 = ann(boxed(10, 60), 'same text');
    const ops = { listThoughts: vi.fn(async () => []), update: vi.fn(), updateThought: vi.fn(), remove: vi.fn() };
    const out = await collapseDuplicates([hl, box, box2], ops);
    expect(out.changed).toBe(false);
    expect(out.items.map((a) => a.id)).toEqual([hl.id, box.id, box2.id]);
    expect(ops.remove).not.toHaveBeenCalled();
  });

  it('a new box gets its top as y, moved a hair when another highlight has the same place and quote', () => {
    const figure = (y: number) => pdfLocation({ page: 2, start: 30, end: 30, y, box: { x: 0.1, y: 0.5, w: 0.3, h: 0.2 } });
    const plain = pdfLocation({ page: 2, start: 30, end: 30, box: { x: 0.1, y: 0.5, w: 0.3, h: 0.2 } });
    // Nothing alike: y is the box's top.
    expect(distinctBoxLocation([], 'b1', plain, BOXED_AREA_QUOTE)).toEqual(figure(0.5));
    // A second figure box near the same text, drawn from the same pixel row: 0.5001, then 0.4999.
    const one = ann(figure(0.5), BOXED_AREA_QUOTE);
    expect(distinctBoxLocation([one], 'b1', plain, BOXED_AREA_QUOTE)).toEqual(figure(0.5001));
    const two = ann(figure(0.5001), BOXED_AREA_QUOTE);
    expect(distinctBoxLocation([one, two], 'b1', plain, BOXED_AREA_QUOTE)).toEqual(figure(0.4999));
    // Another book, another quote, an unanchored twin: the same rule (only another book doesn't count).
    expect(distinctBoxLocation([{ ...one, bookId: 'b2' }], 'b1', plain, BOXED_AREA_QUOTE)).toEqual(figure(0.5));
    expect(distinctBoxLocation([{ ...one, unanchored: true }], 'b1', plain, BOXED_AREA_QUOTE)).toEqual(figure(0.5001));
    // At the page's bottom edge it moves up.
    const bottom = pdfLocation({ page: 2, start: 30, end: 30, box: { x: 0, y: 1 - 0.2, w: 0.3, h: 0.2 } });
    const at = (y: number) => pdfLocation({ page: 2, start: 30, end: 30, y, box: { x: 0, y: 1 - 0.2, w: 0.3, h: 0.2 } });
    expect(distinctBoxLocation([ann(pdfLocation({ page: 2, start: 30, end: 30, y: 1 }), BOXED_AREA_QUOTE)], 'b1', pdfLocation({ page: 2, start: 30, end: 30, y: 1, box: { x: 0, y: 0.8, w: 0.3, h: 0.2 } }), BOXED_AREA_QUOTE)).toEqual(
      pdfLocation({ page: 2, start: 30, end: 30, y: 0.9999, box: { x: 0, y: 0.8, w: 0.3, h: 0.2 } }),
    );
    expect(distinctBoxLocation([], 'b1', bottom, BOXED_AREA_QUOTE)).toEqual(at(0.8));
    // A box over exactly a highlight's text: the highlight has no y, so the box's top already sets it apart.
    const hl = ann(pdfLocation({ page: 2, start: 10, end: 60 }), 'same text');
    expect(distinctBoxLocation([hl], 'b1', boxed(10, 60), 'same text')).toEqual(pdfLocation({ page: 2, start: 10, end: 60, y: 0.2, box: BOX }));
    // Not a box: as is.
    const sel = pdfLocation({ page: 2, start: 10, end: 60 });
    expect(distinctBoxLocation([hl], 'b1', sel, 'same text')).toBe(sel);
  });

  it('places a thought on it at its top right edge, rendered or not', () => {
    const page = { top: 1000, left: 50, width: 600, height: 800 };
    const v = { page: 2, start: 10, end: 60, box: BOX };
    const want = { top: 1000 + 0.2 * 800, x: 50 + 0.4 * 600, measured: true };
    expect(anchorFor(page, v, null)).toEqual(want);
    expect(anchorFor(page, v, { highlight: { top: 3, right: 4 }, lineTop: null })).toEqual(want);
  });
});

/** Lays text out as 10px-wide characters: each piece is a stretch of `text` starting at (x, y), 10px high. */
function lay(text: string, pieces: { from: string; x: number; y: number }[]): CharBox[] {
  const out: CharBox[] = [];
  let cursor = 0;
  for (const p of pieces) {
    const at = text.indexOf(p.from, cursor);
    if (at < 0) throw new Error(`no "${p.from}" after ${cursor}`);
    for (let i = 0; i < p.from.length; i++) {
      out.push({ offset: at + i, left: p.x + i * 10, right: p.x + i * 10 + 10, top: p.y, bottom: p.y + 10 });
    }
    cursor = at + p.from.length;
  }
  return out;
}

describe('the text inside a box', () => {
  // A two-column page whose text runs across both columns, line by line (as pdf.js often gives it).
  const text = 'Left one Right one\nLeft two Right two\n';
  const chars = lay(text, [
    { from: 'Left one', x: 0, y: 0 },
    { from: 'Right one', x: 200, y: 0 },
    { from: 'Left two', x: 0, y: 20 },
    { from: 'Right two', x: 200, y: 20 },
  ]);
  const leftColumn = { left: -5, top: -5, right: 105, bottom: 35 };

  it('keeps only the characters inside: the other column never comes into the quote', () => {
    const got = boxText(text, chars, leftColumn)!;
    expect(got.quote).toBe('Left one\nLeft two');
    expect(got.runs).toBe(2);
    expect(got.start).toBe(0);
    expect(text.slice(got.start, got.end)).toBe('Left one Right one\nLeft two');
    expect(got.quote).not.toContain('Right');
    // The stored quote isn't the page text between start and end: the official quote check would fail.
    expect(quoteMatches(text, got.start, got.end, got.quote)).toBe(false);
  });

  it('one stretch of text (a box inside one column) is exactly the text between start and end', () => {
    const got = boxText(text, chars, { left: -5, top: -5, right: 85, bottom: 12 })!;
    expect(got).toEqual({ start: 0, end: 8, quote: 'Left one', runs: 1 });
    expect(quoteMatches(text, got.start, got.end, got.quote)).toBe(true);
  });

  it('a character the box only grazes (its centre outside) stays out', () => {
    // The last "e" is at 70–80 (centre 75): a right edge at 76 takes it, one at 74 leaves it out.
    expect(boxText(text, chars, { left: -5, top: -5, right: 76, bottom: 12 })!.quote).toBe('Left one');
    expect(boxText(text, chars, { left: -5, top: -5, right: 74, bottom: 12 })!.quote).toBe('Left on');
    // A box over the line gap catches neither line.
    expect(boxText(text, chars, { left: -5, top: 12, right: 300, bottom: 18 })).toBeNull();
  });

  it('a box over a figure (no characters) has no text; it sits by the nearest text', () => {
    const figure = { left: 0, top: 100, right: 300, bottom: 300 };
    expect(boxText(text, chars, figure)).toBeNull();
    const at = nearestOffset(chars, figure);
    expect(text[at]).toBe('L'); // "Left two", the closest to the figure's top left corner
    expect(at).toBe(text.indexOf('Left two'));
    expect(nearestOffset([], figure)).toBe(0);
    expect(BOXED_AREA_QUOTE.trim()).not.toBe('');
  });

  it('a math letter outside the basic plane stays whole', () => {
    const t = 'a 𝑥 b';
    const cs: CharBox[] = [
      { offset: 0, left: 0, right: 10, top: 0, bottom: 10 },
      { offset: 2, left: 20, right: 30, top: 0, bottom: 10 },
      { offset: 3, left: 20, right: 30, top: 0, bottom: 10 },
      { offset: 5, left: 40, right: 50, top: 0, bottom: 10 },
    ];
    expect(boxText(t, cs, { left: 15, top: 0, right: 35, bottom: 10 })).toEqual({ start: 2, end: 4, quote: '𝑥', runs: 1 });
  });
});

describe('a box saved in the vault', () => {
  it('is stored with its box, reads back the same after a reload, and keeps it through edits', async () => {
    const adapter = pluginAdapter();
    let clock = 0;
    let ids = 0;
    const deps = { now: () => new Date(Date.UTC(2026, 11, 24, 12, 0, 0, clock++)), uuid: () => `id-${++ids}`, coalesceMs: 0 };
    const store = new BookStore(adapter, ROOT, deps);
    await store.load();
    const bookId = (await store.openPath('Books/a.pdf', '3:aaa', 'a')).book.id;
    const backend = new VaultBackend(store, { readBytes: vi.fn(async () => new ArrayBuffer(4)), confirm: vi.fn(async () => true) });
    const loc = boxed(12, 80);
    const made = await backend.createAnnotation({ bookId, location: loc, quote: 'E = mc^2', color: 'yellow' });
    await backend.updateAnnotation(made.id, { color: 'blue', note: 'the famous one' });
    const figure = await backend.createAnnotation({
      bookId,
      location: boxed(30, 30, { x: 0.05, y: 0.5, w: 0.9, h: 0.3 }),
      quote: BOXED_AREA_QUOTE,
      color: 'green',
    });
    await store.flush?.();

    const again = new BookStore(adapter, ROOT, deps);
    await again.load();
    const list = await new VaultBackend(again, { readBytes: vi.fn(), confirm: vi.fn() }).listAnnotations(bookId);
    const got = list.find((a) => a.id === made.id)!;
    expect(parseLocation(got.location)).toEqual(loc);
    expect(got).toMatchObject({ color: 'blue', note: 'the famous one', quote: 'E = mc^2', unanchored: false });
    const fig = list.find((a) => a.id === figure.id)!;
    expect(boxOf(parseLocation(fig.location))).toEqual({ x: 0.05, y: 0.5, w: 0.9, h: 0.3 });
    expect(fig.quote).toBe(BOXED_AREA_QUOTE);
  });
});

describe('drawing a box', () => {
  const page = { left: 100, top: 50, width: 600, height: 800 };
  const at = (fx: number, fy: number) => ({ clientX: page.left + fx * page.width, clientY: page.top + fy * page.height });

  it('spans the drag either way, in page fractions', () => {
    expect(dragBox({ fx: 0.2, fy: 0.3 }, at(0.5, 0.4), page)).toEqual({ x: 0.2, y: 0.3, w: 0.3, h: 0.1 });
    expect(dragBox({ fx: 0.5, fy: 0.4 }, at(0.2, 0.3), page)).toEqual({ x: 0.2, y: 0.3, w: 0.3, h: 0.1 });
  });

  it('stays inside the page when the pointer goes past any edge (onto the next page, out of the window)', () => {
    expect(dragBox({ fx: 0.8, fy: 0.9 }, at(1.4, 1.3), page)).toEqual({ x: 0.8, y: 0.9, w: 0.2, h: 0.1 });
    expect(dragBox({ fx: 0.3, fy: 0.2 }, { clientX: -500, clientY: -9000 }, page)).toEqual({ x: 0, y: 0, w: 0.3, h: 0.2 });
    // The page scrolled under the pointer mid-drag: measured against where the page is now.
    const scrolled = { ...page, top: page.top - 400 };
    expect(dragBox({ fx: 0.1, fy: 0.1 }, at(0.4, 0.2), scrolled)).toEqual({ x: 0.1, y: 0.1, w: 0.3, h: 0.6 });
    for (const p of [at(2, 2), at(-1, -1), at(0.5, 5)]) {
      const b = dragBox({ fx: 0.5, fy: 0.5 }, p, page);
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.y).toBeGreaterThanOrEqual(0);
      expect(b.x + b.w).toBeLessThanOrEqual(1);
      expect(b.y + b.h).toBeLessThanOrEqual(1);
    }
  });

  it('rounds to 4 places, and what it draws parses back as a box', () => {
    const b = dragBox({ fx: 0.123456, fy: 0.654321 }, at(0.7777777, 0.9), page);
    expect(b).toEqual({ x: 0.1235, y: 0.6543, w: 0.6543, h: 0.2457 });
    const loc = pdfLocation({ page: 1, start: 0, end: 4, y: b.y, box: b });
    expect(boxOf(parseLocation(serializeLocation(loc)))).toEqual(b);
  });

  it('a click or a tiny drag is too small to keep', () => {
    const click = dragBox({ fx: 0.3, fy: 0.6 }, at(0.3, 0.6), page);
    expect(click.w).toBe(0);
    expect(tooSmallBox(click, page)).toBe(true);
    const px = (n: number) => n / page.width;
    expect(tooSmallBox({ x: 0.3, y: 0.6, w: px(MIN_BOX_PX - 1), h: 0.2 }, page)).toBe(true);
    expect(tooSmallBox({ x: 0.3, y: 0.6, w: 0.2, h: (MIN_BOX_PX - 1) / page.height }, page)).toBe(true);
    expect(tooSmallBox({ x: 0.3, y: 0.6, w: px(MIN_BOX_PX), h: MIN_BOX_PX / page.height }, page)).toBe(false);
    // A thin box across the page (a line of an equation) is kept.
    expect(tooSmallBox({ x: 0, y: 0.5, w: 1, h: 10 / page.height }, page)).toBe(false);
  });
});

describe('clicking where a box and highlights overlap', () => {
  // A highlighted line (two line rects) inside a box, and a small box inside the big one.
  const line1: HitRect = { id: 'hl', left: 102, top: 200, right: 400, bottom: 215 };
  const line2: HitRect = { id: 'hl', left: 102, top: 218, right: 300, bottom: 233 };
  const small: HitRect = { id: 'small', left: 320, top: 216, right: 380, bottom: 240, box: true };
  const big: HitRect = { id: 'big', left: 100, top: 150, right: 500, bottom: 400, box: true };
  // paintPage's order: text rects, then boxes from the smallest.
  const rects = [line1, line2, small, big];
  const pick = (x: number, y: number) => rects[pickHit(rects, x, y)]?.id ?? null;

  it('the highlighted text inside a box picks the highlight; the rest of the box picks the box', () => {
    expect(pick(200, 208)).toBe('hl');
    expect(pick(200, 225)).toBe('hl');
    expect(pick(200, 300)).toBe('big');
    expect(pick(450, 208)).toBe('big');
  });

  it('a box’s outline (within a few px, inside or out) picks the box, even over highlighted text', () => {
    // The big box's left edge runs past the highlight's start: near the edge, the box.
    expect(pick(100 + BOX_EDGE_PX - 1, 208)).toBe('big');
    expect(pick(100 - BOX_EDGE_PX + 1, 208)).toBe('big');
    expect(pick(100 + BOX_EDGE_PX + 2, 208)).toBe('hl');
    expect(pick(100 - BOX_EDGE_PX - 1, 208)).toBeNull();
  });

  it('a box tight around one highlighted line stays clickable at its edges, the line in its middle', () => {
    const hl: HitRect = { id: 'hl', left: 50, top: 50, right: 250, bottom: 65 };
    const tight: HitRect = { id: 'tight', left: 47, top: 47, right: 253, bottom: 68, box: true };
    const both = [hl, tight];
    expect(both[pickHit(both, 150, 57)].id).toBe('hl');
    expect(both[pickHit(both, 150, 48)].id).toBe('tight');
    expect(both[pickHit(both, 49, 57)].id).toBe('tight');
    expect(both[pickHit(both, 252, 57)].id).toBe('tight');
  });

  it('nested boxes: the inner one inside it, the outer one elsewhere and on its outline', () => {
    expect(pick(350, 236)).toBe('small');
    expect(pick(350, 260)).toBe('big');
    expect(pick(498, 300)).toBe('big');
    expect(pick(600, 600)).toBeNull();
  });
});

describe('undoing a deleted box', () => {
  it('the vault puts it back exactly: same id, shape, quote, colour, note and creation date; not twice', async () => {
    const adapter = pluginAdapter();
    let clock = 0;
    let ids = 0;
    const deps = { now: () => new Date(Date.UTC(2026, 11, 24, 12, 0, 0, clock++)), uuid: () => `id-${++ids}`, coalesceMs: 0 };
    const store = new BookStore(adapter, ROOT, deps);
    await store.load();
    const bookId = (await store.openPath('Books/a.pdf', '3:aaa', 'a')).book.id;
    const b = new VaultBackend(store, { readBytes: vi.fn(async () => new ArrayBuffer(4)), confirm: vi.fn(async () => true) });
    const made = await b.createAnnotation({ bookId, location: boxed(12, 80), quote: 'E = mc^2', color: 'purple', note: 'keep me' });
    const t = await b.createThought({ bookId, anchorId: made.id });
    const before = await b.getAnnotation(made.id);
    await b.deleteAnnotation(made.id);
    expect(await b.listAnnotations(bookId)).toEqual([]);
    // The thought kept the box's place (with its box) when it was unlinked.
    const unlinked = (await b.listThoughts(bookId)).find((x) => x.id === t.id)!;
    expect(unlinked.anchorId).toBeNull();
    expect(boxOf(parseLocation(unlinked.location!))).toEqual(BOX);

    const back = await b.restoreAnnotation(before);
    expect(back).toMatchObject({
      id: made.id,
      location: before.location,
      quote: 'E = mc^2',
      color: 'purple',
      note: 'keep me',
      createdAt: before.createdAt,
      unanchored: false,
    });
    expect(boxOf(parseLocation(back.location))).toEqual(BOX);
    // The id is known again: edits reach it.
    await b.updateAnnotation(made.id, { color: 'green' });
    await expect(b.restoreAnnotation(before)).rejects.toThrow(/already exists/);
    await expect(b.restoreAnnotation({ ...before, id: 'other', quote: ' ' })).rejects.toThrow(/quote/);
    await expect(b.restoreAnnotation({ ...before, id: 'other', location: '{"kind":"pdf"}' })).rejects.toThrow(/location/);
  });

  it('a box around no text is told apart from one with text', () => {
    expect(isBlankBox(ann(boxed(30, 30), BOXED_AREA_QUOTE))).toBe(true);
    expect(isBlankBox(ann(boxed(30, 60), 'text'))).toBe(false);
    expect(isBlankBox(ann(pdfLocation({ page: 2, start: 30, end: 30 }), 'x'))).toBe(false);
  });
});
