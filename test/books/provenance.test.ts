import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Code taken from Readside says where it came from (docs/INTEGRATION.md): the Readside file, the commit of the
 * fork it was taken at, Readside's copyright line, and what Marknest changed. These are Marknest's own files
 * among the book code; every other file under src/books and test/books is adapted.
 */
const OWN = new Set([
  'src/books/covers/coverRecords.ts',
  'src/books/env.d.ts',
  'src/books/feature.ts',
  'src/books/lib/deviceStorage.ts',
  'src/books/lib/practice.ts',
  'src/books/lib/textFit.ts',
  'src/books/features/reader/textBox/boxFit.ts',
  'src/books/features/reader/practice/PracticeBar.tsx',
  'src/books/features/reader/practice/practice.css',
  'src/books/lib/covers.ts',
  'src/books/features/reader/cover/CoverLayer.tsx',
  'src/books/features/reader/cover/useCovers.ts',
  'src/books/features/reader/cover/cover.css',
  'src/books/renderers/pdf/hiddenText.ts',
  'src/books/renderers/pdf/pageMargins.ts',
  'src/books/importReadside.ts',
  'src/books/readsideLinks.ts',
  'src/books/settings.ts',
  'src/books/shelf/bookShelf.ts',
  'src/books/shelf/inboxMarks.ts',
  'test/books/bookSettings.test.ts',
  'test/books/coverRecords.test.tsx',
  'test/books/inboxMarks.test.ts',
  'test/books/marginPress.test.tsx',
  'test/books/deviceStorage.test.ts',
  'test/books/obsidian-dom.d.ts',
  'test/books/pageMargins.test.ts',
  'test/books/pdfNextPage.test.ts',
  'test/books/practice.test.tsx',
  'test/books/practiceCovers.test.tsx',
  'test/books/practiceCoverData.test.ts',
  'test/books/hiddenText.test.ts',
  'test/books/textFit.test.tsx',
  'test/books/feature.test.ts',
  'test/books/importReadside.test.ts',
  'test/books/noteWriter.test.ts',
  'test/books/bookNotePictures.test.ts',
  'test/books/plugin.ts',
  'test/books/provenance.test.ts',
  'test/books/readsideLinks.test.ts',
  'test/books/readerEntry.ts',
]);
const AT = /^at commit [0-9a-f]{7,40}: (src|obsidian\/src|obsidian\/test)\/[\w/.-]+\.(tsx?|css)( \(\w+\))?\.$/;
const HEADER = [
  /^Adapted from Readside \(https:\/\/github\.com\/bilskyi\/obsidian-readside\), as changed in a personal fork$/,
  AT,
  /^Copyright \(c\) 2026 bilskyi\. MIT License; see LICENSE\.$/,
  /^Changed for Marknest: \S/,
];

/** The header's four lines: `// …` in code, ` * …` in the comment that opens a stylesheet. */
function headerLines(file: string): string[] {
  const lines = readFileSync(file, 'utf8').split(/\r?\n/);
  if (file.endsWith('.css')) {
    expect(lines[0], `${file}:1`).toBe('/*');
    expect(lines[5], `${file}:6`).toBe(' */');
    return lines.slice(1, 5).map((l) => l.replace(/^ \* /, ''));
  }
  return lines.slice(0, 4).map((l) => l.replace(/^\/\/ /, ''));
}

/** Every .ts, .tsx (and with `css`, .css) file under `dir`. */
function sources(dir: string, css = false): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = `${dir}/${e.name}`;
    return e.isDirectory() ? sources(p, css) : (css ? /\.(tsx?|css)$/ : /\.tsx?$/).test(e.name) ? [p] : [];
  });
}

const ADAPTED = [...sources('src/books', true), ...sources('test/books', true)].filter((f) => !OWN.has(f));

describe('code adapted from Readside', () => {
  it('names its Readside file, the fork commit, the copyright and what changed', () => {
    expect(ADAPTED.length).toBeGreaterThan(150);
    for (const f of ADAPTED) headerLines(f).forEach((line, i) => expect(line, `${f}:${i + 1}`).toMatch(HEADER[i]));
  });

  it('Marknest’s own files are there, and none of them says it is adapted', () => {
    for (const f of OWN) expect(readFileSync(f, 'utf8').split(/\r?\n/).slice(0, 4).join('\n'), f).not.toMatch(/Adapted from Readside/);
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
