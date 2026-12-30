// Marknest's own: a PDF highlight that runs on to the next page (PdfLocationValue.next), and a PDF quote's lines
// joined into paragraphs where the notebook shows it (displayQuote).
import { describe, expect, it, vi } from 'vitest';
import { parseLocation, pdfLocation, serializeLocation } from '../../src/books/model/location';
import type { Annotation, Book, Location, PdfNextPart } from '../../src/books/model/types';
import { applyHighlight, planHighlight } from '../../src/books/features/reader/highlightRules';
import { displayQuote, fullQuote } from '../../src/books/lib/quote';
import { listedQuote } from '../../src/books/lib/boxes';
import { generateNote } from '../../src/books/notes/generate';

const NEXT: PdfNextPart = { page: 3, start: 0, end: 30, quote: 'see which concepts come out.' };
const across = (start = 100, end = 140, next: PdfNextPart = NEXT): Location => pdfLocation({ page: 2, start, end, next });

let n = 0;
const ann = (location: Location, quote: string, extra: Partial<Annotation> = {}): Annotation => ({
  id: `a${++n}`,
  bookId: 'b1',
  location: serializeLocation(location),
  quote,
  color: 'yellow',
  note: null,
  unanchored: false,
  createdAt: `2026-12-30T00:00:0${n % 10}.000Z`,
  updatedAt: `2026-12-30T00:00:0${n % 10}.000Z`,
  ...extra,
});

describe('a PDF location with a part on the next page', () => {
  it('is labelled with both pages and round-trips through the stored JSON', () => {
    const loc = across();
    expect(loc.label).toBe('p. 2–3');
    expect(parseLocation(serializeLocation(loc))).toEqual(loc);
  });

  it('drops a next part that cannot be one, keeping the place on its own page', () => {
    for (const bad of [
      { ...NEXT, page: 2 }, // not a later page
      { ...NEXT, start: 30, end: 30 }, // no text
      { ...NEXT, start: -1 },
      { ...NEXT, quote: '  ' },
      { page: 3, start: 0, end: 30 }, // no quote
      'p. 3',
    ]) {
      const raw = JSON.stringify({ kind: 'pdf', value: { page: 2, start: 100, end: 140, next: bad }, label: 'p. 2–3' });
      expect(parseLocation(raw)).toEqual(pdfLocation({ page: 2, start: 100, end: 140 }));
    }
  });

  it('keeps a part this version does not use as written (older versions keep it too: they copy the value)', () => {
    const raw = JSON.stringify({ kind: 'pdf', value: { page: 2, start: 100, end: 140, next: { ...NEXT, extra: 1 } }, label: 'p. 2–3' });
    expect(parseLocation(raw)?.kind === 'pdf' && parseLocation(raw)?.value).toMatchObject({ next: { ...NEXT, extra: 1 } });
  });
});

describe('fullQuote', () => {
  it('joins the next page’s part after a line break', () => {
    const a = { quote: 'One way is to simulate and to ', location: serializeLocation(across()) };
    expect(fullQuote(a)).toBe('One way is to simulate and to\nsee which concepts come out.');
    expect(listedQuote(a)).toBe('One way is to simulate and to\nsee which concepts come out.');
  });

  it('is the quote itself without a next part, or without a location it can read', () => {
    expect(fullQuote({ quote: 'Alone.', location: serializeLocation(pdfLocation({ page: 2, start: 0, end: 6 })) })).toBe('Alone.');
    expect(fullQuote({ quote: 'Alone.', location: 'not json' })).toBe('Alone.');
    expect(fullQuote({ quote: 'Alone.', location: null })).toBe('Alone.');
  });
});

describe('planHighlight across a page end', () => {
  it('changes a highlight whose two parts hold the whole selection', () => {
    const a = ann(across(100, 140), 'first part');
    const plan = planHighlight([a], 'b1', across(110, 140, { ...NEXT, end: 20 }));
    expect(plan).toEqual({ kind: 'update', target: a });
  });

  it('merges a selection on one page into the highlight when it runs past its own part', () => {
    const a = ann(pdfLocation({ page: 2, start: 100, end: 140 }), 'first part');
    const plan = planHighlight([a], 'b1', across(120, 140));
    expect(plan.kind).toBe('merge');
    if (plan.kind !== 'merge') return;
    expect(plan.overlapped).toEqual([a]);
    expect(plan.location).toEqual(pdfLocation({ page: 2, start: 100, end: 140, next: NEXT }));
  });

  it('merges with a highlight on the next page that the next part overlaps', () => {
    const top = ann(pdfLocation({ page: 3, start: 10, end: 50 }), 'on page three');
    const plan = planHighlight([top], 'b1', across(100, 140));
    expect(plan.kind).toBe('merge');
    if (plan.kind !== 'merge') return;
    expect(plan.overlapped).toEqual([top]);
    expect(plan.location.kind === 'pdf' && plan.location.value.next).toMatchObject({ page: 3, start: 0, end: 50 });
  });

  it('leaves a highlight on the next page alone when the next part only touches it', () => {
    const later = ann(pdfLocation({ page: 3, start: 30, end: 50 }), 'later');
    expect(planHighlight([later], 'b1', across(100, 140))).toEqual({ kind: 'create' });
  });

  it('applyHighlight reads both parts again for the merged highlight', async () => {
    const top = ann(pdfLocation({ page: 3, start: 10, end: 50 }), 'on page three');
    const ops = {
      create: vi.fn(),
      update: vi.fn(async (id: string, patch: object) => ({ ...top, ...patch, id })),
      remove: vi.fn(),
      quoteAt: vi.fn(async (loc: Location) => (loc.kind === 'pdf' && loc.value.page === 3 ? 'see which concepts come out of them, and more.' : 'first part')),
      thoughts: [],
      updateThought: vi.fn(),
      patchesQuote: true,
    };
    await applyHighlight([top], 'b1', { location: across(100, 140), quote: 'first part' }, ops);
    expect(ops.update).toHaveBeenCalledWith(top.id, {
      location: pdfLocation({ page: 2, start: 100, end: 140, next: { page: 3, start: 0, end: 50, quote: 'see which concepts come out of them, and more.' } }),
      quote: 'first part',
      color: 'yellow',
    });
  });

  it('applyHighlight stops the union at its own page when the next part cannot be read', async () => {
    const a = ann(pdfLocation({ page: 2, start: 100, end: 140 }), 'first part');
    const ops = {
      create: vi.fn(),
      update: vi.fn(async (id: string, patch: object) => ({ ...a, ...patch, id })),
      remove: vi.fn(),
      quoteAt: vi.fn(async (loc: Location) => (loc.kind === 'pdf' && loc.value.page === 3 ? null : 'first part')),
      thoughts: [],
      updateThought: vi.fn(),
      patchesQuote: true,
    };
    await applyHighlight([a], 'b1', { location: across(120, 140), quote: 'part' }, ops);
    expect(ops.update).toHaveBeenCalledWith(a.id, { location: pdfLocation({ page: 2, start: 100, end: 140 }), quote: 'first part', color: 'yellow' });
  });
});

describe('the book note', () => {
  it('writes a highlight over two pages as one quote, joined into one paragraph', () => {
    const book: Book = {
      id: 'b1', contentHash: 'h', path: 'Books/Theory.pdf', format: 'pdf', title: 'Theory', author: null, lastLocation: null,
      addedAt: 't0', openedAt: null, zoom: null, progress: null,
    };
    const md = generateNote({
      book,
      outline: [],
      annotations: [ann(across(), 'One way is to simulate large systems of equations and to')],
      thoughts: [],
    });
    expect(md).toContain('[p. 2–3](');
    expect(md).toContain('> One way is to simulate large systems of equations and to see which concepts come out.\n');
  });
});

describe('displayQuote of a PDF quote', () => {
  it('joins the lines a page broke into one paragraph, as the book note does', () => {
    expect(displayQuote('to unify our\nunderstanding of how cells\nwork together.', 'pdf')).toBe('to unify our understanding of how cells work together.');
  });

  it('keeps a paragraph’s end, and a hyphen at a line’s end joins without a space', () => {
    const q = 'a line that fills the whole column here\nand its end.\nNext paragraph that runs on and on, well-\nknown.';
    expect(displayQuote(q, 'pdf')).toBe('a line that fills the whole column here and its end.\nNext paragraph that runs on and on, well-known.');
  });

  it('joins Japanese lines without a space', () => {
    expect(displayQuote('生物学の理論は\n難しい。', 'pdf')).toBe('生物学の理論は難しい。');
  });

  it('leaves a note’s own text and an EPUB quote as before', () => {
    expect(displayQuote('one\ntwo', 'text')).toBe('one\ntwo');
    expect(displayQuote('end.\n\t\tNext  para.', 'epub')).toBe('end.\nNext para.');
  });
});
