// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: obsidian/test/highlightCss.test.ts.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: Marknest’s path.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// The highlight band's thickness, from pdf.css (shared with EPUB): jsdom computes no calc(), so the
// declarations are read and worked out here.
const css = readFileSync(resolve(process.cwd(), 'src/books/renderers/pdf/pdf.css'), 'utf8');
const rule = (selector: string) => {
  const m = new RegExp(`(?:^|\\n)${selector.replace(/[.]/g, '\\.')}\\s*\\{([^}]*)\\}`).exec(css);
  if (!m) throw new Error(`no rule ${selector}`);
  return m[1];
};
const decl = (body: string, prop: string) => new RegExp(`${prop}:\\s*([^;]+);`).exec(body)?.[1].trim();

const thickness = decl(rule('.pdf-scroller'), '--hl-thickness');
const bandSize = decl(rule('.hl'), '--hl-band-size');

/** --hl-band-size in px at a zoom, as the browser works it out from the declaration. */
function bandAt(zoom: number): number {
  const m = /^max\((\d+(?:\.\d+)?)px, calc\(var\(--hl-thickness\) \* var\(--hl-zoom, 1\)\)\)$/.exec(bandSize ?? '');
  if (!m) throw new Error(`unexpected --hl-band-size: ${bandSize}`);
  return Math.max(Number(m[1]), Number.parseFloat(thickness!) * zoom);
}

describe('highlight band thickness (pdf.css)', () => {
  it('is 2px at 100 %, set in one place', () => {
    expect(thickness).toBe('2px');
    expect(css.match(/--hl-thickness:/g)).toHaveLength(1);
  });

  it('follows the zoom, never thinner than 1px', () => {
    expect([2, 1, 0.5, 0.3, 0.1].map(bandAt)).toEqual([4, 2, 1, 1, 1]);
  });
});
