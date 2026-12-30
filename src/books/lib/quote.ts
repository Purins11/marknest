// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: src/lib/quote.ts.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: a PDF highlight's text with its part on the next page (fullQuote), and a PDF quote shown
// with its lines joined into paragraphs, as the book note writes them (displayQuote).
import { parseLocation } from '../model/location';
import { quoteParagraphs } from '../notes/paragraphs';
import type { Location } from '../model/types';
/** `> quote` (every line quoted), a blank line, then the link: what "Copy quote with link" puts on the clipboard. */
export function quoteWithLink(quote: string, link: string): string {
  const quoted = quote
    .trim()
    .split(/\r?\n/)
    .map((line) => `> ${line}`.trimEnd())
    .join('\n');
  return `${quoted}\n\n${link}`;
}

/**
 * A quote as plain text: every run of whitespace one space, trimmed. An EPUB quote carries the book's
 * source indentation and a line break at each block boundary; on the clipboard those are layout, not text.
 */
export function plainQuote(q: string): string {
  return q.replace(/\s+/g, ' ').trim();
}

/**
 * A stored quote as the notebook and the mirror note show it. An EPUB quote carries the book's source
 * indentation (`"end.\n\t\t\tNext para."`): each line's whitespace runs become one space, trimmed, and blank
 * lines are dropped, so block boundaries stay line breaks. A PDF quote's lines, broken where the page's lines
 * end, are joined into paragraphs as the book note writes them (Marknest: quoteParagraphs; `fromLineStart` for a
 * box), one line break between paragraphs. Any other quote (`text`, unknown) is returned as stored. Display
 * only: the stored quote stays raw, since quote re-anchoring reads it.
 */
export function displayQuote(quote: string, kind: string | null | undefined, fromLineStart = false): string {
  if (kind === 'pdf') return quoteParagraphs(quote, kind, fromLineStart).join('\n');
  if (kind !== 'epub') return quote;
  return quote
    .split(/\r\n?|\n/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

/**
 * A highlight's whole text (Marknest): its quote, and for a PDF highlight that runs on to the next page, that part
 * after a line break (the page's end is a line's end). Display, copying and translating read it; the stored quote
 * (the part on its own page) is what re-anchoring reads.
 */
export function fullQuote(a: { quote: string; location: string | Location | null | undefined }): string {
  const loc = typeof a.location === 'string' || a.location == null ? parseLocation(a.location) : a.location;
  const next = loc?.kind === 'pdf' ? loc.value.next : undefined;
  return next ? `${a.quote.replace(/\s+$/, '')}\n${next.quote.replace(/^\s+/, '')}` : a.quote;
}
