import { describe, expect, it } from 'vitest';
import { findPart, partAt, partIn, planHighlight, unionSpots } from '../src/anchor/anchor';
import { rangeSpots, readBlock, textRange, type BlockText } from '../src/anchor/text';
import { noteBlocks } from '../src/reader/session';
import type { Highlight } from '../src/store/types';

/** A reading view's sizer with these blocks (HTML), as Obsidian renders them. */
function sizer(...blocks: string[]): HTMLElement {
  const el = document.createElement('div');
  el.className = 'markdown-preview-sizer markdown-preview-section';
  el.innerHTML = `<div class="markdown-preview-pusher"></div><div class="mod-header"><div class="inline-title">Title</div></div>${blocks
    .map((b) => `<div class="el-p">${b}</div>`)
    .join('')}<div class="mod-footer"></div>`;
  document.body.replaceChildren(el);
  return el;
}

const select = (b: BlockText, start: number, end: number) => textRange(b, start, end)!;

describe('block text', () => {
  it('whitespace runs read as one space; the header, footer and pusher are not blocks', () => {
    const s = sizer('<p>The  river\n was <strong>low</strong>.</p>', '<ul>\n<li>one</li>\n<li>two</li>\n</ul>');
    const blocks = noteBlocks(s);
    expect(blocks.map((b) => b.text)).toEqual(['The river was low.', 'one two']);
  });

  it('embeds, copy buttons and math are left out', () => {
    const s = sizer(
      '<p>Before <span class="internal-embed">EMBEDDED TEXT</span> after.</p>',
      '<pre><code>x = 1</code><button class="copy-code-button">Copy</button></pre>',
      '<p>Area <span class="math">πr²</span> here.</p>',
    );
    expect(noteBlocks(s).map((b) => b.text)).toEqual(['Before after.', 'x = 1', 'Area here.']);
  });

  it('a range over a spot reads as the spot’s text', () => {
    const s = sizer('<p>The river was <em>low</em> that morning.</p>');
    const [b] = noteBlocks(s);
    const start = b.text.indexOf('was low');
    expect(select(b, start, start + 'was low that'.length).toString()).toBe('was low that');
  });
});

describe('selection to parts, and back', () => {
  it('a selection across two paragraphs is one spot in each', () => {
    const s = sizer('<p>The river was low that morning.</p>', '<p>A heron stood in the shallows.</p>');
    const blocks = noteBlocks(s);
    const r = document.createRange();
    const t1 = blocks[0].nodes[0];
    const t2 = blocks[1].nodes[0];
    r.setStart(t1, t1.data.indexOf('morning'));
    r.setEnd(t2, 'A heron'.length);
    expect(rangeSpots(r, blocks)).toEqual([
      { block: 0, start: 23, end: 31 },
      { block: 1, start: 0, end: 7 },
    ]);
  });

  it('a selection that starts in the title is cut to the note’s text', () => {
    const s = sizer('<p>The river was low.</p>');
    const blocks = noteBlocks(s);
    const r = document.createRange();
    r.setStart(s.querySelector('.inline-title')!.firstChild!, 2);
    r.setEnd(blocks[0].nodes[0], 9);
    expect(rangeSpots(r, blocks)).toEqual([{ block: 0, start: 0, end: 9 }]);
  });

  it('the same words twice: the context tells which', () => {
    const s = sizer('<p>The heron stood. Later, the heron stood again by the water.</p>');
    const [b] = noteBlocks(s);
    const second = b.text.lastIndexOf('heron stood');
    const part = partAt(b, second, second + 'heron stood'.length);
    expect(findPart(part, [b])).toMatchObject({ block: 0, start: second, exact: true });
  });

  it('found again after the text around it was edited, and after paragraphs were added before it', () => {
    const s = sizer('<p>The river was low that morning, and the stones showed their backs to the sky.</p>');
    const [b] = noteBlocks(s);
    const at = b.text.indexOf('stones showed');
    const part = partAt(b, at, at + 'stones showed their backs'.length);
    const s2 = sizer('<p>A new first paragraph.</p>', '<p>The river was very low that day, and the stones showed their backs to the bright sky.</p>');
    const found = findPart(part, noteBlocks(s2));
    expect(found).toMatchObject({ block: 1, exact: false });
    expect(noteBlocks(s2)[1].text.slice(found!.start, found!.end)).toBe('stones showed their backs');
  });

  it('a highlighted sentence that was rewritten has no place', () => {
    const s = sizer('<p>The heron did not move.</p>');
    const [b] = noteBlocks(s);
    const part = partAt(b, 4, 9);
    expect(findPart(part, noteBlocks(sizer('<p>The bird flew away.</p>')))).toBeNull();
  });

  it('a short common word whose context is gone is not guessed', () => {
    const part = { quote: 'the', before: 'xxxxxxxx ', after: ' yyyyyyyy' };
    expect(findPart(part, noteBlocks(sizer('<p>Over the hill and the river.</p>')))).toBeNull();
  });

  it('readBlock works on any element', () => {
    const el = document.createElement('p');
    el.textContent = ' a  b ';
    expect(readBlock(el).text).toBe('a b');
  });
});

describe('long notes and repeated paragraphs', () => {
  it('sections kept out of the page still count: a highlight is not put on a look-alike that is on screen', () => {
    const s = sizer('<p>Intro.</p>', '<p>The heron stood in the river.</p>');
    const offscreen = document.createElement('div');
    offscreen.innerHTML = '<p>Later, the heron stood in the river again, much later.</p>';
    const all = [...s.querySelectorAll('.el-p')].concat(offscreen);
    const blocks = noteBlocks(s, all);
    expect(blocks.map((b) => b.text)).toEqual(['Intro.', 'The heron stood in the river.', 'Later, the heron stood in the river again, much later.']);
    const at = blocks[2].text.indexOf('heron stood');
    const part = partIn(blocks, { block: 2, start: at, end: at + 'heron stood'.length });
    expect(findPart(part, blocks)).toMatchObject({ block: 2, exact: true });
    // Without the off-screen section, the look-alike on screen would have taken it.
    expect(findPart(part, noteBlocks(s))).toMatchObject({ block: 1 });
  });

  it('the same paragraph three times: each highlight stays on its own copy', () => {
    const p = '<p>Check the draft before sending it.</p>';
    const blocks = noteBlocks(sizer(p, '<p>x</p>', p, p));
    const third = partIn(blocks, { block: 3, start: 10, end: 15 });
    expect(third).toMatchObject({ quote: 'draft', n: 2 });
    expect(findPart(third, blocks)).toMatchObject({ block: 3, start: 10 });
    expect(findPart(partIn(blocks, { block: 2, start: 10, end: 15 }), blocks)).toMatchObject({ block: 2 });
    // A one-off phrase gets no number.
    expect(partIn(blocks, { block: 1, start: 0, end: 1 }).n).toBeUndefined();
    // One copy deleted: there are not three any more; the best match is taken.
    expect(findPart(third, noteBlocks(sizer(p, '<p>x</p>', p)))).toMatchObject({ block: 0 });
  });
});

describe('a selection over highlights (as in Readside)', () => {
  const h = (id: string, createdAt: string): Highlight => ({
    id,
    type: 'highlight',
    color: 'yellow',
    parts: [{ quote: 'x', before: '', after: '' }],
    note: null,
    createdAt,
    updatedAt: createdAt,
  });
  const painted = new Map([
    ['a', { h: h('a', '2026-01-01'), spots: [{ block: 0, start: 10, end: 20 }] }],
    ['b', { h: h('b', '2026-01-02'), spots: [{ block: 0, start: 30, end: 40 }] }],
  ]);

  it('inside one: changes it', () => {
    expect(planHighlight([{ block: 0, start: 12, end: 18 }], painted)).toMatchObject({ kind: 'update', target: { id: 'a' } });
  });

  it('elsewhere, or only touching one at its end: a new one', () => {
    expect(planHighlight([{ block: 0, start: 0, end: 5 }], painted).kind).toBe('create');
    expect(planHighlight([{ block: 0, start: 20, end: 25 }], painted).kind).toBe('create');
    expect(planHighlight([{ block: 1, start: 12, end: 18 }], painted).kind).toBe('create');
  });

  it('over two: one highlight over the union; the oldest stays', () => {
    const plan = planHighlight([{ block: 0, start: 15, end: 35 }], painted);
    expect(plan).toMatchObject({ kind: 'merge', keep: { id: 'a' }, drop: [{ id: 'b' }], spots: [{ block: 0, start: 10, end: 40 }] });
  });

  it('union keeps separate paragraphs apart', () => {
    expect(
      unionSpots([
        { block: 1, start: 0, end: 4 },
        { block: 0, start: 5, end: 9 },
        { block: 0, start: 8, end: 12 },
      ]),
    ).toEqual([
      { block: 0, start: 5, end: 12 },
      { block: 1, start: 0, end: 4 },
    ]);
  });
});
