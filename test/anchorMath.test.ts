import { describe, expect, it } from 'vitest';
import { findHighlight, findPart, partIn, partText, planHighlight, placeOf, quotePieces } from '../src/anchor/anchor';
import { rangeSpots, spotRects, type BlockText } from '../src/anchor/text';
import { noteBlocks } from '../src/reader/session';
import { asHighlight, type Highlight, type Part } from '../src/store/types';

/** A formula as Obsidian draws it: MathJax keeps the source on its drawing (`data-latex`). */
const inline = (tex: string, glyphs = 'x') =>
  `<span class="math math-inline is-loaded"><mjx-container class="MathJax" jax="CHTML"><mjx-math data-latex="${tex}"><mjx-c>${glyphs}</mjx-c></mjx-math></mjx-container></span>`;

function sizer(...blocks: string[]): HTMLElement {
  const el = document.createElement('div');
  el.className = 'markdown-preview-sizer markdown-preview-section';
  el.innerHTML = `<div class="mod-header"></div>${blocks.map((b) => `<div class="el-p">${b}</div>`).join('')}<div class="mod-footer"></div>`;
  document.body.replaceChildren(el);
  return el;
}

/** A range from `from` (a text node and offset) to `to`. */
function range(from: [Node, number], to: [Node, number]): Range {
  const r = document.createRange();
  r.setStart(...from);
  r.setEnd(...to);
  return r;
}

const glyph = (s: HTMLElement, i = 0) => s.querySelectorAll('mjx-c')[i].firstChild!;
const textNode = (s: HTMLElement, has: string) => {
  const w = document.createTreeWalker(s, 4);
  for (let n = w.nextNode(); n; n = w.nextNode()) if ((n as Text).data.includes(has)) return n as Text;
  throw new Error(has);
};
const hl = (parts: Part[]): Highlight => ({ id: 'h', type: 'highlight', color: 'yellow', parts, note: null, createdAt: 'a', updatedAt: 'a' });

describe('formulas in a paragraph', () => {
  it('the text is read as before (no formula in it); each formula is kept apart, with its place and source', () => {
    const s = sizer(`<p>Each ${inline('N_j')} term counts, and ${inline('\\sum_i x_i')}.</p>`);
    const [b] = noteBlocks(s);
    expect(b.text).toBe('Each term counts, and .');
    expect(b.maths.map((f) => ({ at: f.at, tex: f.tex, display: f.display, space: f.space }))).toEqual([
      { at: 5, tex: 'N_j', display: false, space: { before: true, after: true } },
      { at: 22, tex: '\\sum_i x_i', display: false, space: { before: true, after: false } },
    ]);
  });

  it('a highlight made before stays where it was, and now runs through the formula inside it', () => {
    const s = sizer(`<p>Each ${inline('N_j')} term counts.</p>`);
    const blocks = noteBlocks(s);
    const old: Part = { quote: 'Each term counts', before: '', after: '.' };
    expect(findPart(old, blocks)).toEqual({ block: 0, start: 0, end: 16, exact: true, math: [0] });
    // Its stored part is untouched; only what is painted takes in the formula.
    expect(old).toEqual({ quote: 'Each term counts', before: '', after: '.' });
  });

  it('a selection over a formula: one part, the quote counted as ever, the formula kept by place and source', () => {
    const s = sizer(`<p>Since each ${inline('N_j')} term is positive.</p>`);
    const blocks = noteBlocks(s);
    const r = range([textNode(s, 'Since'), 6], [textNode(s, 'term'), ' term'.length]);
    const spots = rangeSpots(r, blocks);
    expect(spots).toEqual([{ block: 0, start: 6, end: 15, math: [0] }]);
    const part = partIn(blocks, spots[0]);
    expect(part).toEqual({ quote: 'each term', before: 'Since ', after: ' is positive.', math: [{ at: 5, tex: 'N_j', space: 'both' }] });
    expect(partText(part)).toBe('each $N_j$ term');
  });

  it('a selection that starts in a formula takes it in whole', () => {
    const s = sizer(`<p>Since each ${inline('N_j')} term is positive.</p>`);
    const blocks = noteBlocks(s);
    const spots = rangeSpots(range([glyph(s), 0], [textNode(s, 'term'), ' term'.length]), blocks);
    const part = partIn(blocks, spots[0]);
    expect(part).toMatchObject({ quote: 'term', math: [{ at: 0, tex: 'N_j' }] });
    expect(partText(part)).toBe('$N_j$ term');
    // Found again with the formula at its start.
    expect(findPart(part, blocks)).toMatchObject({ start: 11, end: 15, math: [0] });
  });

  it('a selection that ends in a formula takes it in whole', () => {
    const s = sizer(`<p>Since each ${inline('N_j')} term is positive.</p>`);
    const blocks = noteBlocks(s);
    const part = partIn(blocks, rangeSpots(range([textNode(s, 'Since'), 0], [glyph(s), 1]), blocks)[0]);
    expect(part).toMatchObject({ quote: 'Since each ', math: [{ at: 11, tex: 'N_j' }] });
    expect(partText(part)).toBe('Since each $N_j$');
  });

  it('a highlight ending before a formula does not take it in; one ending in it does', () => {
    const s = sizer(`<p>Since each ${inline('N_j')} term is positive.</p>`);
    const blocks = noteBlocks(s);
    expect(findPart({ quote: 'Since each', before: '', after: ' term is positive.' }, blocks)).toEqual({ block: 0, start: 0, end: 10, exact: true });
    expect(findPart({ quote: 'Since each ', before: '', after: 'term is positive.', math: [{ at: 11, tex: 'N_j' }] }, blocks)).toMatchObject({ math: [0] });
  });

  it('a formula alone (no words): a part with an empty quote, found by its source and the text around it', () => {
    const s = sizer(`<p>Take ${inline('a')} or ${inline('b')}, then ${inline('a')} again.</p>`);
    const blocks = noteBlocks(s);
    const spots = rangeSpots(range([glyph(s, 2), 0], [glyph(s, 2), 1]), blocks);
    expect(spots).toEqual([{ block: 0, start: 15, end: 15, math: [2] }]);
    const part = partIn(blocks, spots[0]);
    expect(part).toMatchObject({ quote: '', before: 'Take or , then ', after: 'again.', math: [{ at: 0, tex: 'a' }] });
    expect(partText(part)).toBe('$a$');
    expect(findPart(part, blocks)).toMatchObject({ start: 15, end: 15, math: [2] });
    // Stored and read back as a highlight; a thought on it keeps no place of words.
    const h = asHighlight(hl([part]) as never);
    expect(h).not.toBeNull();
    expect(placeOf(h!)).toBeUndefined();
  });

  it('the same formula twice in the same words: which one is kept', () => {
    const s = sizer(`<p>Use ${inline('k')}.</p>`, `<p>Use ${inline('k')}.</p>`);
    const blocks = noteBlocks(s);
    const second = partIn(blocks, { block: 1, start: 4, end: 4, math: [0] });
    expect(second.n).toBe(1);
    expect(findPart(second, blocks)).toMatchObject({ block: 1, math: [0] });
  });

  it('a selection over a formula and a highlight inside the same sentence merges them', () => {
    const s = sizer(`<p>Each ${inline('N_j')} term counts.</p>`);
    const blocks = noteBlocks(s);
    const old = hl([{ quote: 'term counts', before: 'Each ', after: '.' }]);
    const painted = new Map([['h', { h: old, spots: findHighlight(old, blocks) }]]);
    const sel = rangeSpots(range([textNode(s, 'Each'), 0], [glyph(s), 1]), blocks);
    // Touching at the formula's place is no overlap; taking in the same formula is.
    expect(planHighlight(sel, painted).kind).toBe('create');
    const both = rangeSpots(range([glyph(s), 0], [textNode(s, 'term'), 3]), blocks);
    expect(planHighlight(both, painted).kind).toBe('merge');
  });
});

describe('a highlight’s words with its formulas, as listed and copied', () => {
  it('parts joined, formulas as typed; `$$…$$` for one on its own line', () => {
    const parts: Part[] = [
      { quote: 'each term', before: '', after: '', math: [{ at: 5, tex: 'N_j', space: 'both' }] },
      { quote: '', before: '', after: '', math: [{ at: 0, tex: '\\int f', display: true }] },
    ];
    expect(parts.map(partText)).toEqual(['each $N_j$ term', '$$\\int f$$']);
    expect(quotePieces(parts, ' … ')).toEqual([
      { kind: 'text', text: 'each ' },
      { kind: 'math', source: 'N_j', display: false, raw: '$N_j$' },
      { kind: 'text', text: ' term … ' },
      { kind: 'math', source: '\\int f', display: true, raw: '$$\\int f$$' },
    ]);
  });

  it('a part without formulas reads as its quote, as ever', () => {
    expect(partText({ quote: 'The river', before: '', after: '' })).toBe('The river');
  });
});

describe('what an older Marknest reads', () => {
  it('a part with formulas is a valid part to it (math is an extra it keeps); a formula alone is not shown by it', () => {
    // 1.0.0's check, word for word: a quote with words, before and after strings, n a whole number.
    const old = (p: Part) => typeof p.quote === 'string' && p.quote.length > 0 && typeof p.before === 'string' && typeof p.after === 'string';
    expect(old({ quote: 'each term', before: '', after: '', math: [{ at: 5, tex: 'N_j' }] })).toBe(true);
    expect(old({ quote: '', before: '', after: '', math: [{ at: 0, tex: 'a' }] })).toBe(false);
  });

  it('malformed formula entries make the record unreadable here (as any malformed part)', () => {
    expect(asHighlight(hl([{ quote: 'ab', before: '', after: '', math: [{ at: 3, tex: 'x' }] }]) as never)).toBeNull();
    expect(asHighlight(hl([{ quote: '', before: '', after: '', math: [] }]) as never)).toBeNull();
  });
});

describe('painting through a formula', () => {
  it('the formula’s box is as high as the text of its line, so the band and its line stay level', () => {
    const s = sizer(`<p>Each ${inline('\\frac{a}{b}')} term.</p>`);
    const [b] = noteBlocks(s) as BlockText[];
    const container = s.querySelector('mjx-container')!;
    // A tall formula: 40px high, centred on a 20px line.
    container.getBoundingClientRect = () => new DOMRect(50, 90, 30, 40);
    const orig = Range.prototype.getClientRects;
    Range.prototype.getClientRects = function (this: Range) {
      const n = this.startContainer as Text;
      const x = n.data.startsWith('Each') ? 10 + this.startOffset * 8 : 80 + this.startOffset * 8;
      return [new DOMRect(x, 100, (this.endOffset - this.startOffset) * 8, 20)] as unknown as DOMRectList;
    };
    try {
      const rects = spotRects(b, { block: 0, start: 0, end: b.text.length - 1, math: [0] });
      expect(rects).toHaveLength(1);
      expect(rects[0].top).toBe(100);
      expect(rects[0].height).toBe(20);
    } finally {
      Range.prototype.getClientRects = orig;
    }
  });
});

describe('a formula on a line of its own ($$…$$)', () => {
  const block = (tex: string) =>
    `<div class="math math-block is-loaded"><mjx-container class="MathJax" jax="CHTML" display="true"><mjx-math data-latex="${tex}"><mjx-c>x</mjx-c></mjx-math></mjx-container></div>`;
  const page = (...items: string[]) => {
    const el = document.createElement('div');
    el.className = 'markdown-preview-sizer markdown-preview-section';
    el.innerHTML = `<div class="mod-header"></div>${items.map((x) => (x.startsWith('<') ? `<div class="el-div">${x}</div>` : `<div class="el-p"><p>${x}</p></div>`)).join('')}<div class="mod-footer"></div>`;
    document.body.replaceChildren(el);
    return el;
  };

  it('is a block without words; its part is the formula, its context the paragraphs before and after it', () => {
    const s = page('First we have', block('\\int f'), 'and so on.');
    const blocks = noteBlocks(s);
    expect(blocks[1]).toMatchObject({ text: '', maths: [{ at: 0, tex: '\\int f', display: true }] });
    const part = partIn(blocks, { block: 1, start: 0, end: 0, math: [0] });
    expect(part).toEqual({ quote: '', before: 'First we have', after: 'and so on.', math: [{ at: 0, tex: '\\int f', display: true }] });
    expect(partText(part)).toBe('$$\\int f$$');
    expect(findPart(part, blocks)).toEqual({ block: 1, start: 0, end: 0, exact: true, math: [0] });
  });

  it('the same formula twice: told apart by the paragraphs around each', () => {
    const s = page('Before the first:', block('E = mc^2'), 'Between them.', block('E = mc^2'), 'After the second.');
    const blocks = noteBlocks(s);
    const second = partIn(blocks, { block: 3, start: 0, end: 0, math: [0] });
    expect(second).toMatchObject({ before: 'Between them.', after: 'After the second.' });
    expect(second.n).toBeUndefined();
    expect(findPart(second, blocks)).toMatchObject({ block: 3 });
    expect(findPart(partIn(blocks, { block: 1, start: 0, end: 0, math: [0] }), blocks)).toMatchObject({ block: 1 });
  });

  it('the same formula twice with the same paragraphs around: which one, by its order', () => {
    const s = page('So:', block('k'), 'So:', block('k'), 'So:');
    const blocks = noteBlocks(s);
    const second = partIn(blocks, { block: 3, start: 0, end: 0, math: [0] });
    expect(second.n).toBe(1);
    expect(findPart(second, blocks)).toMatchObject({ block: 3 });
  });

  it('painted as wide as the formula (its container is the width of the page), as high as it is', () => {
    const s = page('Before.', block('\\sum'), 'After.');
    const blocks = noteBlocks(s);
    s.querySelector('mjx-container')!.getBoundingClientRect = () => new DOMRect(0, 100, 700, 50);
    s.querySelector('mjx-math')!.getBoundingClientRect = () => new DOMRect(300, 105, 100, 40);
    const rects = spotRects(blocks[1], { block: 1, start: 0, end: 0, math: [0] });
    expect(rects.map((r) => [r.left, r.top, r.width, r.height])).toEqual([[300, 105, 100, 40]]);
  });
});
