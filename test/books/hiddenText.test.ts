// Marknest: the page text under covers in practice mode (renderers/pdf/hiddenText.ts).
import { describe, expect, it } from 'vitest';
import {
  HIDDEN_CHAR,
  HIDDEN_CLASS,
  HIDDEN_SNIPPET,
  hiddenRanges,
  hiddenSnippets,
  markHiddenSpans,
  maskText,
  rangeTouchesHidden,
  textWithoutHidden,
} from '../../src/books/renderers/pdf/hiddenText';
import { findAllInPage } from '../../src/books/renderers/pdf/search';
import { joinTextItems } from '../../src/books/renderers/pdf/textOffsets';
import type { SearchBatch } from '../../src/books/renderers/types';

/** A 600 × 800 page at scale 1, as pdf.js gives it: PDF y runs up from the bottom. */
const VP = { transform: [1, 0, 0, -1, 0, 800], width: 600, height: 800 };
/** An item on a line: `x`, baseline `y` from the top (screen), 10pt, each character 6 wide. */
const item = (str: string, x: number, top: number, hasEOL = false) => ({ str, hasEOL, transform: [10, 0, 0, 10, x, 800 - top], width: str.length * 6, height: 10 });

describe('hiddenRanges', () => {
  const items = [item('The answer is ', 60, 100), item('mitochondria', 144, 100, true), item('Next line here', 60, 120)];
  const text = joinTextItems(items);

  it('finds the characters under a cover, in the page text’s offsets', () => {
    // "mitochondria" runs from x 144 to 216 on the line at 100: a cover over exactly it.
    const box = { x: 144 / 600, y: 88 / 800, w: 72 / 600, h: 16 / 800 };
    const r = hiddenRanges(items, VP, [box]);
    expect(r.map(([s, e]) => text.slice(s, e))).toEqual(['mitochondria']);
  });

  it('a cover over part of a word hides the characters it reaches, and nothing on other lines', () => {
    const box = { x: 144 / 600, y: 88 / 800, w: 30 / 600, h: 14 / 800 };
    const r = hiddenRanges(items, VP, [box]);
    expect(r.map(([s, e]) => text.slice(s, e))).toEqual(['mitoc']);
  });

  it('a cover away from every line hides nothing; one over two lines hides both parts', () => {
    expect(hiddenRanges(items, VP, [{ x: 0.5, y: 0.5, w: 0.1, h: 0.1 }])).toEqual([]);
    const tall = { x: 60 / 600, y: 90 / 800, w: 18 / 600, h: 35 / 800 };
    expect(hiddenRanges(items, VP, [tall]).map(([s, e]) => text.slice(s, e))).toEqual(['The', 'Nex']);
  });

  it('a turned line counts whole when its box reaches a cover', () => {
    const turned = { str: 'side', hasEOL: false, transform: [0, 10, -10, 0, 300, 400], width: 24, height: 10 };
    const all = [turned];
    const r = hiddenRanges(all, VP, [{ x: 0.45, y: 0.4, w: 0.1, h: 0.1 }]);
    expect(r).toEqual([[0, 4]]);
  });
});

describe('search over covered text', () => {
  const text = 'The answer is mitochondria, the powerhouse.';
  const start = text.indexOf('mitochondria');
  const masked = maskText(text, [[start, start + 'mitochondria'.length]]);

  it('masking keeps the text’s length, so offsets still hold', () => {
    expect(masked.length).toBe(text.length);
    expect(masked.slice(start, start + 12)).toBe(HIDDEN_CHAR.repeat(12));
  });

  it('the covered word is not found, and a hit next to it doesn’t show it', async () => {
    expect(findAllInPage(masked, 'mitochondria', 1)).toEqual([]);
    expect(findAllInPage(masked, 'chond', 1)).toEqual([]);
    const batch: SearchBatch = { page: 1, hits: findAllInPage(masked, 'powerhouse', 1), noText: false };
    async function* one() {
      yield batch;
    }
    const out: SearchBatch[] = [];
    for await (const b of hiddenSnippets(one())) out.push(b);
    const snippet = out[0].hits[0].snippet;
    expect(snippet.before).not.toContain('mito');
    expect(snippet.before).toContain(HIDDEN_SNIPPET);
    expect(out[0].hits[0].start).toBe(text.indexOf('powerhouse'));
  });
});

describe('selection over covered text', () => {
  /** A text layer with three runs; the middle one's box reaches the cover. */
  function layer(): { root: HTMLElement; spans: HTMLElement[] } {
    const root = document.createElement('div');
    const spans = ['Before ', 'secret', ' after'].map((t, i) => {
      const s = document.createElement('span');
      s.textContent = t;
      s.getBoundingClientRect = () => new DOMRect(100 * i, 10, 90, 12);
      root.appendChild(s);
      return s;
    });
    root.appendChild(document.createElement('br'));
    document.body.appendChild(root);
    return { root, spans };
  }
  const page = new DOMRect(0, 0, 600, 800);

  it('marks the runs that reach a covered area, and unmarks them when it goes', () => {
    const { root, spans } = layer();
    markHiddenSpans(root, page, [{ x: 110 / 600, y: 0, w: 50 / 600, h: 0.05 }]);
    expect(spans.map((s) => s.classList.contains(HIDDEN_CLASS))).toEqual([false, true, false]);
    markHiddenSpans(root, page, undefined);
    expect(spans.some((s) => s.classList.contains(HIDDEN_CLASS))).toBe(false);
    root.remove();
  });

  it('a selection across a covered run reaches it, and its copy leaves it out', () => {
    const { root, spans } = layer();
    markHiddenSpans(root, page, [{ x: 110 / 600, y: 0, w: 50 / 600, h: 0.05 }]);
    const r = document.createRange();
    r.setStart(spans[0].firstChild!, 0);
    r.setEnd(spans[2].firstChild!, 6);
    expect(rangeTouchesHidden(r, root)).toBe(true);
    expect(textWithoutHidden(r)).toBe('Before  after');
    const away = document.createRange();
    away.setStart(spans[0].firstChild!, 0);
    away.setEnd(spans[0].firstChild!, 6);
    expect(rangeTouchesHidden(away, root)).toBe(false);
    root.remove();
  });
});
