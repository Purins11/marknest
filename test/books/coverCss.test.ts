// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: obsidian/test/coverCss.test.ts.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: the stylesheet's path; no title over a picture any more, so no scrim to measure.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(resolve(process.cwd(), 'src/books/shelf/shelf.css'), 'utf8');
const rule = (selector: string) => {
  const m = new RegExp(`(?:^|\\n)${selector.replace(/[.]/g, '\\.')}\\s*\\{([^}]*)\\}`).exec(css);
  if (!m) throw new Error(`no rule ${selector}`);
  return m[1];
};

describe('a picture cover (Marknest): shown whole, its title under it', () => {
  it('nothing is laid over the picture: no scrim, no title rule for it', () => {
    expect(css).not.toMatch(/\.shelf-cover\.has-image::after/);
    expect(css).not.toMatch(/\.shelf-cover\.has-image \.shelf-cover-title/);
  });

  it('the picture keeps a page’s shape instead of the tile’s 150px strip', () => {
    const r = rule('.shelf-cover.has-image');
    expect(r).toMatch(/height:\s*auto/);
    expect(r).toMatch(/aspect-ratio:\s*1 \/ 1\.414/);
  });

  it('the title under it is the theme’s text, two lines at most', () => {
    const r = rule('.shelf-card-title');
    expect(r).toMatch(/color:\s*var\(--text\)/);
    expect(r).toMatch(/-webkit-line-clamp:\s*2/);
  });
});
