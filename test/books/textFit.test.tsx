// Marknest: a text box's text laid out at one size and fitted to its box (lib/textFit.ts, textBox/boxFit.ts).
import { act, fireEvent, render } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { addFitter, askFit, removeFitter, type BoxFitter } from '../../src/books/features/reader/textBox/boxFit';
import { TextBoxLayer, type ShownTextBox } from '../../src/books/features/reader/textBox/TextBoxLayer';
import { TEXT_BOX_SCALE } from '../../src/books/lib/textBoxes';
import { fitText, MIN_TEXT_FIT, oneLineHeight, TEXT_LAYOUT_SCALE } from '../../src/books/lib/textFit';
import type { Thought } from '../../src/books/model/types';

/** A probe whose text fits at `limit` and below. */
function probe(limit: number) {
  let at = 1;
  const sets: number[] = [];
  return {
    sets,
    get at() {
      return at;
    },
    set: (fit: number) => {
      at = fit;
      sets.push(fit);
    },
    fits: () => at <= limit,
  };
}

describe('fitText', () => {
  it('keeps a text that fits at its own size, measuring it once', () => {
    const p = probe(1);
    expect(fitText(p)).toBe(1);
    expect(p.sets).toEqual([1]);
  });

  it('makes a text that does not fit as big as still fits, and leaves it set so', () => {
    const p = probe(0.8);
    const fit = fitText(p);
    expect(fit).toBeLessThanOrEqual(0.8);
    expect(fit).toBeGreaterThan(0.79);
    expect(p.at).toBe(fit);
    expect(p.sets.length).toBeLessThanOrEqual(9);
  });

  it('goes no smaller than 60 %: a text that does not fit even then keeps its own size (its box grows)', () => {
    const p = probe(0.3);
    expect(fitText(p)).toBe(1);
    expect(p.at).toBe(1);
    expect(Math.min(...p.sets)).toBe(MIN_TEXT_FIT);
  });

  it('allows a box one line at the least: a line and its padding', () => {
    expect(oneLineHeight(22)).toBeCloseTo(22 * 1.95);
  });
});

describe('the stylesheet', () => {
  const css = readFileSync('src/books/features/reader/textBox/textBox.css', 'utf8');

  it('lays a text out at TEXT_LAYOUT_SCALE times its size, drawn scaled to the zoom', () => {
    expect(css).toContain(`--tb-layout: ${TEXT_LAYOUT_SCALE};`);
    const flow = css.slice(css.indexOf('.pdf-tb-flow {'));
    expect(flow).toContain('transform: scale(calc(var(--scale-factor, 1) / var(--tb-layout)))');
    expect(flow).toContain('font-size: calc(11px * var(--tb-layout) * var(--tb-size, 1) * var(--tb-fit, 1))');
  });

  it('lays a text out as wide at any zoom: the box less a 1px frame at 100 %, whatever its frame on screen', () => {
    expect(css).toContain('--tb-border: max(1px, calc(var(--scale-factor, 1) * 1px));');
    expect(css).toContain('border: var(--tb-border) solid');
    expect(css).toContain('width: calc((100% + 2 * var(--tb-border)) * var(--tb-layout) / var(--scale-factor, 1) - 2px * var(--tb-layout));');
  });

  it('never lays a text out under 8px (Android raises smaller text to 8px): the smallest size at 60 %', () => {
    const smallest = Math.min(...Object.values(TEXT_BOX_SCALE));
    expect(11 * TEXT_LAYOUT_SCALE * smallest * MIN_TEXT_FIT).toBeGreaterThan(8);
  });
});

/**
 * A box in a page 1000px high at zoom 0.5, its text laid out (jsdom has no layout): its height is `lines` lines
 * at its font size, which --tb-fit scales.
 */
function fakeBox(opts: { lines: (fit: number) => number; h: number; size?: number; width?: number }) {
  const page = document.createElement('div');
  page.className = 'tb-layer';
  page.getBoundingClientRect = () => ({ height: 1000, width: 800 }) as DOMRect;
  const box = document.createElement('div');
  box.className = 'pdf-tb';
  const flow = document.createElement('span');
  flow.className = 'pdf-tb-flow';
  flow.style.setProperty('--scale-factor', '0.5');
  box.append(flow);
  page.append(box);
  document.body.append(page);
  const font = 11 * TEXT_LAYOUT_SCALE * (opts.size ?? 1);
  const fit = () => parseFloat(flow.style.getPropertyValue('--tb-fit')) || 1;
  let reads = 0;
  Object.defineProperty(flow, 'offsetWidth', { get: () => opts.width ?? 400 });
  Object.defineProperty(flow, 'clientWidth', { get: () => opts.width ?? 400 });
  Object.defineProperty(flow, 'scrollWidth', { get: () => opts.width ?? 400 });
  Object.defineProperty(flow, 'offsetHeight', {
    get: () => {
      reads++;
      const f = fit();
      return Math.round(opts.lines(f) * font * f * 1.45 + font * 0.5);
    },
  });
  const fitter: BoxFitter = { flow: () => flow, box: () => box, drawnHeight: () => opts.h, fontPx: () => font };
  addFitter(fitter, document);
  return {
    box,
    flow,
    fitter,
    fit,
    reads: () => reads,
    done: () => {
      removeFitter(fitter, document);
      page.remove();
    },
  };
}

const settle = () => act(async () => {});

describe('fitting a box (boxFit)', () => {
  it('leaves a text that fits as it is, and makes the box as tall as it', async () => {
    // 0.06 of 1000px at zoom 0.5, laid out at 2: 240px, less its frame; two lines need 22*2*1.45+11 = 75px
    const b = fakeBox({ lines: () => 2, h: 0.06 });
    askFit(b.fitter);
    await settle();
    expect(b.flow.style.getPropertyValue('--tb-fit')).toBe('');
    expect(b.box.style.getPropertyValue('--tb-text-h')).toBe('75px');
    b.done();
  });

  it('makes a text that is taller than its box smaller, for that box only', async () => {
    // Drawn 0.02: 80px laid out, less 4; four lines at its size (139px) don't fit, it breaks into fewer as it shrinks
    const big = fakeBox({ lines: (f) => (f > 0.75 ? 4 : 2), h: 0.02 });
    const fine = fakeBox({ lines: () => 1, h: 0.02 });
    askFit(big.fitter);
    askFit(fine.fitter);
    await settle();
    expect(big.fit()).toBeLessThanOrEqual(0.75);
    expect(big.fit()).toBeGreaterThanOrEqual(MIN_TEXT_FIT);
    expect(fine.flow.style.getPropertyValue('--tb-fit')).toBe('');
    big.done();
    fine.done();
  });

  it('allows a pixel and a half laid out for rounding, and no more', async () => {
    // room 76 (drawn 0.02); a text 77px tall fits, one 78px tall doesn't
    const tall = (px: number) => fakeBox({ lines: (f) => (f === 1 ? (px - 11) / (22 * 1.45) : 1), h: 0.02 });
    const fitsJust = tall(77);
    const over = tall(78);
    askFit(fitsJust.fitter);
    askFit(over.fitter);
    await settle();
    expect(fitsJust.flow.style.getPropertyValue('--tb-fit')).toBe('');
    expect(over.fit()).toBeLessThan(1);
    fitsJust.done();
    over.done();
  });

  it('counts one line as fitting a box drawn lower than a line', async () => {
    // Drawn 0.005: 20px laid out, under one line (43px): one line is no reason to shrink
    const b = fakeBox({ lines: () => 1, h: 0.005 });
    askFit(b.fitter);
    await settle();
    expect(b.flow.style.getPropertyValue('--tb-fit')).toBe('');
    b.done();
  });

  it('keeps a text that is too tall even at 60 % at its own size, and lets the box grow, as ever', async () => {
    const b = fakeBox({ lines: () => 12, h: 0.02 });
    askFit(b.fitter);
    await settle();
    expect(b.flow.style.getPropertyValue('--tb-fit')).toBe('');
    // 12 lines at its own size: 22*12*1.45+11
    expect(b.box.style.getPropertyValue('--tb-text-h')).toBe('394px');
    b.done();
  });

  it('measures the boxes that ask together, once each when they fit', async () => {
    const boxes = [1, 2, 3].map(() => fakeBox({ lines: () => 1, h: 0.06 }));
    for (const b of boxes) {
      askFit(b.fitter);
      askFit(b.fitter);
    }
    await settle();
    // one read to measure, one for its height
    for (const b of boxes) expect(b.reads()).toBeLessThanOrEqual(2);
    for (const b of boxes) b.done();
  });

  it('does not save what it chose: only the box shown changes', async () => {
    const b = fakeBox({ lines: (f) => (f > 0.7 ? 3 : 2), h: 0.02 });
    askFit(b.fitter);
    await settle();
    expect(b.flow.getAttribute('style')).toContain('--tb-fit');
    expect(b.box.getAttribute('style')).toContain('--tb-text-h');
    b.done();
  });
});

const thought = (id: string, body: string): Thought => ({
  id,
  bookId: 'b',
  body,
  anchorId: null,
  location: null,
  position: 0,
  createdAt: '2026-12-31T00:00:00.000Z',
  updatedAt: '2026-12-31T00:00:00.000Z',
  labelSection: null,
  labelSnippet: null,
  labelCustom: null,
});

describe('a text box shows its text laid out (TextBoxLayer)', () => {
  const page = document.createElement('div');
  document.body.append(page);
  const boxes = (clear: boolean): ShownTextBox[] => [{ thought: thought('t1', '胚盤葉上層'), page: 1, box: { x: 0.1, y: 0.1, w: 0.2, h: 0.03 }, color: 'yellow', clear, size: 'small' }];
  const noop = () => {};
  const props = {
    layer: () => page,
    draft: null,
    onCreate: async () => {},
    onDiscard: noop,
    onSave: noop,
    onEmptied: noop,
    onColor: noop,
    onClear: noop,
    onPlace: async () => {},
    onDelete: noop,
  };

  it('in its button, a box with no background too', () => {
    for (const clear of [false, true]) {
      const r = render(<TextBoxLayer {...props} boxes={boxes(clear)} />);
      const flow = page.querySelector('.pdf-tb-text > .pdf-tb-flow');
      expect(flow?.textContent).toBe('胚盤葉上層');
      r.unmount();
    }
  });

  it('in practice mode, covered or shown', () => {
    for (const revealed of [false, true]) {
      const practice = { numbers: new Map([['t1', 1]]), revealed: new Set(revealed ? ['t1'] : []), onToggle: noop };
      const r = render(<TextBoxLayer {...props} boxes={boxes(false)} practice={practice} />);
      const flow = page.querySelector('.pdf-tb-answer > .pdf-tb-flow.pdf-tb-answer-text');
      expect(flow?.textContent).toBe('胚盤葉上層');
      r.unmount();
    }
  });

  it('written in, as typed at its own size: no laid-out text', () => {
    const r = render(<TextBoxLayer {...props} boxes={boxes(false)} />);
    fireEvent.click(page.querySelector('.pdf-tb-text')!);
    expect(page.querySelector('.pdf-tb-input')).not.toBeNull();
    expect(page.querySelector('.pdf-tb-flow')).toBeNull();
    r.unmount();
  });
});
