// Marknest's own: a PDF page's running head and foot, and a selection that keeps out of them (pageMargins.ts).
import { describe, expect, it } from 'vitest';
import { lineKey, marginLines, runningLines, withoutRunning, type MarginLine, type PlacedItem } from '../../src/books/renderers/pdf/pageMargins';
import { joinTextItems } from '../../src/books/renderers/pdf/textOffsets';

/** A page: a running head, body lines, and a foot with the page's number ("1 / 19"). */
function page(n: number, body: string[], opts: { head?: string | null; foot?: string | null; footY?: number } = {}): PlacedItem[] {
  const items: PlacedItem[] = [];
  const head = opts.head === undefined ? 'What’s A Good Theory Of Biology?' : opts.head;
  if (head) items.push({ str: head, hasEOL: true, y: 0.05 });
  body.forEach((line, i) => items.push({ str: line, hasEOL: true, y: 0.15 + i * 0.03 }));
  const foot = opts.foot === undefined ? `Asimov Press · https://press.asimov.com/articles/biology` : opts.foot;
  if (foot) {
    items.push({ str: foot, y: opts.footY ?? 0.96 });
    items.push({ str: ' ', y: opts.footY ?? 0.96 });
    items.push({ str: `${n} / 19`, hasEOL: true, y: opts.footY ?? 0.96 });
  }
  return items;
}

const known = (pages: Record<number, PlacedItem[]>) => new Map(Object.entries(pages).map(([n, items]) => [Number(n), marginLines(items)]));

describe('a page’s lines near its edges', () => {
  it('items at the same height near an edge are one line; offsets are the text layer’s', () => {
    const items = page(3, ['The body starts here and', 'goes on to the end of the page.']);
    const text = joinTextItems(items);
    const lines = marginLines(items);
    expect(lines.map((l) => text.slice(l.start, l.end))).toEqual(['What’s A Good Theory Of Biology?', 'Asimov Press · https://press.asimov.com/articles/biology 3 / 19']);
    expect(lines[1].key).toBe('asimov press · https://press.asimov.com/articles/biology # / #');
  });

  it('body text is never a margin line, even the same on every page', () => {
    const lines = marginLines(page(1, ['Same line', 'Same line'], { head: null, foot: null }));
    expect(lines).toEqual([]);
  });

  it('a line’s key: numbers as #, spaces as one, case folded, full-width as narrow', () => {
    expect(lineKey('  Page 12  of  ３０ ')).toBe('page # of #');
  });
});

describe('which lines run from page to page', () => {
  const pages = { 1: page(1, ['a']), 2: page(2, ['b']), 3: page(3, ['c']), 4: page(4, ['d']), 5: page(5, ['e']) };

  it('the head and the foot (its page number apart) that the pages near it show at the same height', () => {
    const running = runningLines(3, known(pages));
    expect(running.map((l) => l.key)).toEqual([lineKey('What’s A Good Theory Of Biology?'), lineKey('Asimov Press · https://press.asimov.com/articles/biology 3 / 19')]);
  });

  it('not sure, nothing runs: one page near it known, or the line elsewhere on the other pages', () => {
    expect(runningLines(3, known({ 3: pages[3], 4: pages[4] }))).toEqual([]);
    const moved = { 2: page(2, ['b'], { footY: 0.9 }), 3: page(3, ['c']), 4: page(4, ['d'], { footY: 0.91 }) };
    expect(runningLines(3, known(moved)).map((l) => l.key)).toEqual([lineKey('What’s A Good Theory Of Biology?')]);
  });

  it('a line near the bottom that only this page has (a last line of body, a footnote) is not a running one', () => {
    const own = { ...pages, 3: [...page(3, ['c'], { foot: null }), { str: 'A footnote only here.', hasEOL: true, y: 0.95 }] };
    expect(runningLines(3, known(own)).map((l) => l.key)).toEqual([lineKey('What’s A Good Theory Of Biology?')]);
  });
});

describe('a selection keeps out of the running lines at its ends', () => {
  const items = page(3, ['Lines of the body that', 'end with a sentence that goes']);
  const text = joinTextItems(items);
  const lines = marginLines(items);
  const running: MarginLine[] = lines;
  const at = (s: string) => text.indexOf(s);

  it('a selection from the body to the page’s end (onto the next page) stops before the foot', () => {
    const start = at('end with');
    const got = withoutRunning({ start, end: text.length }, text, running);
    expect(text.slice(got.start, got.end)).toBe('end with a sentence that goes');
  });

  it('one that ends inside the foot stops before it too; one from the head starts after it', () => {
    const intoFoot = withoutRunning({ start: at('end with'), end: at('press.asimov') }, text, running);
    expect(text.slice(intoFoot.start, intoFoot.end)).toBe('end with a sentence that goes');
    const fromHead = withoutRunning({ start: 0, end: at(' that\n') }, text, running);
    expect(text.slice(fromHead.start, fromHead.end)).toBe('Lines of the body');
  });

  it('the head or the foot chosen on its own stays chosen', () => {
    const foot = lines[1];
    expect(withoutRunning({ start: foot.start, end: foot.end }, text, running)).toEqual({ start: foot.start, end: foot.end });
    expect(withoutRunning({ start: foot.start + 3, end: text.length }, text, running)).toEqual({ start: foot.start + 3, end: text.length });
  });

  it('nothing to keep out of, or a running line in the middle: the selection is as it was', () => {
    const sel = { start: at('Lines'), end: at('goes') + 4 };
    expect(withoutRunning(sel, text, [])).toBe(sel);
    const middle: MarginLine = { y: 0.5, key: 'x', start: at('body'), end: at('body') + 4 };
    expect(withoutRunning(sel, text, [middle])).toEqual(sel);
  });
});
