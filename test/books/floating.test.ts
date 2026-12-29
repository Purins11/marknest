// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: obsidian/test/floating.test.ts.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: import paths.
import { describe, expect, it } from 'vitest';
import { floatBounds, placeOver } from '../../src/books/lib/floating';

const bounds = { left: 0, top: 0, right: 400, bottom: 800 };
const size = { width: 200, height: 40 };
const mid = { top: 400, bottom: 420, left: 100, width: 100 };

describe('placeOver', () => {
  it('goes above the selection by default (desktop)', () => {
    const p = placeOver(mid, size, bounds, 8);
    expect(p.below).toBe(false);
    expect(p.top).toBe(400 - 8 - 40);
  });

  it('goes below when it does not fit above', () => {
    const p = placeOver({ ...mid, top: 20, bottom: 40 }, size, bounds, 8);
    expect(p.below).toBe(true);
    expect(p.top).toBe(40 + 8);
  });

  it('with preferBelow (touch) goes below, clear of the handles', () => {
    const p = placeOver(mid, size, bounds, 28, undefined, true);
    expect(p.below).toBe(true);
    expect(p.top).toBe(420 + 28);
  });

  it('with preferBelow goes above when it does not fit below', () => {
    const p = placeOver({ ...mid, top: 740, bottom: 760 }, size, bounds, 28, undefined, true);
    expect(p.below).toBe(false);
    expect(p.top).toBe(740 - 28 - 40);
  });
});

describe('floatBounds on a phone (Marknest)', () => {
  it('ends above Obsidian’s navigation bar, which floats over the reader', () => {
    const reader = document.createElement('div');
    reader.className = 'reader';
    reader.getBoundingClientRect = () => new DOMRect(0, 0, window.innerWidth, window.innerHeight);
    const nav = document.createElement('div');
    nav.className = 'mobile-navbar';
    nav.getBoundingClientRect = () => new DOMRect(40, window.innerHeight - 86, 300, 52);
    document.body.append(reader, nav);
    try {
      expect(floatBounds(reader).bottom).toBe(window.innerHeight - 86);
      nav.remove();
      expect(floatBounds(reader).bottom).toBe(window.innerHeight);
    } finally {
      reader.remove();
      nav.remove();
    }
  });
});
