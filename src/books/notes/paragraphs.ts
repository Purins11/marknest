// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: obsidian/src/mirror/paragraphs.ts.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: the book notes' name for the notebook note.
/**
 * A quote's text as paragraphs for the book note (fork). Display only: the stored quote is never
 * changed, since quote re-anchoring reads it.
 */

/** Chinese, Japanese and full-width characters: no space goes between lines next to one. */
const CJK = /[\u2E80-\u2FFF\u3000-\u303F\u3040-\u30FF\u3100-\u31FF\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFFEF]|[\u{20000}-\u{3FFFF}]/u;
/** Characters that take two columns of a line (CJK, Hangul). */
const WIDE = /[\u1100-\u115F\uAC00-\uD7AF]/u;
const HYPHEN = /[-\u2010]$/;
const SOFT_HYPHEN = '\u00AD';

/** A line's width in columns: a wide character counts two. */
const width = (s: string) => [...s].reduce((w, ch) => w + (CJK.test(ch) || WIDE.test(ch) ? 2 : 1), 0);

/** How two lines of one paragraph meet: no space next to Japanese or after a hyphen, else one space. */
function joinLines(left: string, right: string): string {
  if (left.endsWith(SOFT_HYPHEN)) return left.slice(0, -1) + right;
  const a = [...left].at(-1) ?? '';
  const b = [...right][0] ?? '';
  return CJK.test(a) || CJK.test(b) || HYPHEN.test(left) ? left + right : `${left} ${right}`;
}

/** A line under this share of the widest one ends its paragraph (a heading, a paragraph's last line). */
const SHORT = 0.6;

/**
 * A PDF quote's lines, joined into paragraphs. A line that fills the column runs on into the next one;
 * a line much shorter than the widest ends its paragraph, and a blank line always does. A highlight's
 * first line may start mid-line, so it is never taken as short; a box (`fromLineStart`) starts at a
 * line's start, so its first line can be a heading.
 */
function pdfParagraphs(quote: string, fromLineStart: boolean): string[] {
  const lines = quote.split(/\r\n?|\n/).map((l) => l.trim());
  const full = Math.max(0, ...lines.slice(0, -1).map(width));
  const out: string[] = [];
  let cur = '';
  lines.forEach((line, i) => {
    if (!line) {
      if (cur) out.push(cur);
      cur = '';
      return;
    }
    cur = cur ? joinLines(cur, line) : line;
    const last = i === lines.length - 1;
    if (!last && (i > 0 || fromLineStart) && width(line) < SHORT * full) {
      out.push(cur);
      cur = '';
    }
  });
  if (cur) out.push(cur);
  return out;
}

/**
 * A stored quote as the note's paragraphs. A PDF's lines are joined (pdfParagraphs). Any other kind
 * keeps its line breaks, each line a paragraph: an EPUB's are block boundaries. Each line's whitespace
 * runs become one space there (an EPUB quote carries the book's source indentation); blank lines go.
 */
export function quoteParagraphs(quote: string, kind: string | null | undefined, fromLineStart = false): string[] {
  if (kind === 'pdf') return pdfParagraphs(quote, fromLineStart);
  return quote
    .split(/\r\n?|\n/)
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}
