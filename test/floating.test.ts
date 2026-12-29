import { afterEach, describe, expect, it } from 'vitest';
import { bottomBarsTop, floatBounds } from '../src/lib/floating';

/** One of Obsidian's bars, at this place on the screen. */
function bar(cls: string, top: number, height: number, width = 300): HTMLElement {
  const el = document.createElement('div');
  el.className = cls;
  el.getBoundingClientRect = () => new DOMRect(40, top, width, height);
  document.body.appendChild(el);
  return el;
}

describe('the floating UI on a phone (the selection menu, the translation card)', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('stays above Obsidian’s navigation bar, and above its toolbar while a note is edited', () => {
    const h = window.innerHeight;
    expect(bottomBarsTop(document, h)).toBe(h);
    bar('mobile-navbar', h - 86, 52);
    expect(bottomBarsTop(document, h)).toBe(h - 86);
    bar('mobile-toolbar', h - 140, 52);
    expect(bottomBarsTop(document, h)).toBe(h - 140);
    expect(floatBounds(null)).toEqual({ left: 0, top: 0, right: window.innerWidth, bottom: h - 140 });
  });

  it('leaves out a bar that isn’t shown, and one in the upper half of the screen', () => {
    const h = window.innerHeight;
    bar('mobile-navbar', h - 86, 0, 0);
    bar('mobile-toolbar', 10, 52);
    expect(bottomBarsTop(document, h)).toBe(h);
  });
});
