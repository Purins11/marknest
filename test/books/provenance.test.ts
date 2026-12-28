import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Code taken from Readside says where it came from (docs/INTEGRATION.md): the Readside file, the commit of the
 * fork it was taken at, Readside's copyright line, and what Marknest changed.
 */
const ADAPTED = [
  ...['src/books/model', 'src/books/store'].flatMap((d) => readdirSync(d).map((f) => join(d, f).replace(/\\/g, '/'))),
  'src/books/recoveryNotice.ts',
  'src/books/confirmModal.ts',
  ...['bookStore', 'shelfStore', 'dataFolder', 'syncMerge'].map((t) => `test/books/${t}.test.ts`),
  'test/books/memoryAdapter.ts',
  'test/books/helpers.ts',
];
const HEADER = [
  /^\/\/ Adapted from Readside \(https:\/\/github\.com\/bilskyi\/obsidian-readside\), as changed in a personal fork$/,
  /^\/\/ at commit [0-9a-f]{7,40}: (src|obsidian\/src|obsidian\/test)\/[\w/.-]+\.tsx?( \(\w+\))?\.$/,
  /^\/\/ Copyright \(c\) 2026 bilskyi\. MIT License; see LICENSE\.$/,
  /^\/\/ Changed for Marknest: \S/,
];

/** Every .ts and .tsx file under `dir`. */
function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = `${dir}/${e.name}`;
    return e.isDirectory() ? sources(p) : /\.tsx?$/.test(e.name) ? [p] : [];
  });
}

describe('code adapted from Readside', () => {
  it('names its Readside file, the fork commit, the copyright and what changed', () => {
    expect(ADAPTED.length).toBeGreaterThan(12);
    for (const f of ADAPTED) {
      const lines = readFileSync(f, 'utf8').split(/\r?\n/);
      HEADER.forEach((re, i) => expect(lines[i], `${f}:${i + 1}`).toMatch(re));
    }
  });

  it('every file that says it is adapted from Readside keeps Readside’s copyright line', () => {
    for (const f of [...sources('src'), ...sources('test')]) {
      const text = readFileSync(f, 'utf8');
      const head = text.split('\n').slice(0, 6).filter((l) => l.startsWith('//')).join('\n');
      if (/adapted from (the )?Readside|follows? the Readside fork|is Readside['’]s/i.test(head)) {
        expect(text, f).toMatch('Copyright (c) 2026 bilskyi. MIT License; see LICENSE.');
      }
    }
  });
});
