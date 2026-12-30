// Marknest's own. A PDF page's running head and foot (a title, an address, "1 / 19"): text near the page's top or
// bottom edge that the pages around it show at the same height, the same apart from its numbers. A selection
// that reaches one keeps out of it (a highlight, Copy, Translate), so a sentence carried over to the next page
// doesn't end in the page's foot. When it is not sure, it keeps the text: a line is a running one only if at least
// two of the pages near it have it, and a selection of nothing but running text stays as it was.

/** A text item with where its baseline sits, as a fraction of the page's height from its top; null without a place. */
export interface PlacedItem {
  str: string;
  hasEOL?: boolean;
  y: number | null;
}

/** A line of text near a page's top or bottom edge: its height on the page, its text to compare, its offsets. */
export interface MarginLine {
  /** Its baseline, as a fraction of the page's height from its top. */
  y: number;
  /** Its text with its numbers as `#`, its spaces as one and its case folded: the same on every page it runs on. */
  key: string;
  /** Its offsets in the page's text (the text layer's: joinTextItems), end exclusive. */
  start: number;
  end: number;
}

/** Only text this near the page's top or bottom (a fraction of its height) can be a running head or foot. */
export const MARGIN_BAND = 0.1;
/** Two lines this close in height (a fraction of the page's height) are at the same place. */
export const SAME_PLACE = 0.015;
/** The pages each side of a page that are compared with it. */
export const NEAR_PAGES = 3;
/** How many of those pages must show the line for it to be a running one. */
export const MIN_PAGES = 2;

/** A line's text to compare: Unicode's compatibility form, numbers as `#`, spaces as one, lower case. */
export function lineKey(text: string): string {
  return text.normalize('NFKC').replace(/\d+/g, '#').replace(/\s+/g, ' ').trim().toLowerCase();
}

/**
 * The lines near a page's top or bottom edge, from its text items in text order (getTextContent's, each placed).
 * Items next to each other in the text, at the same height and both near an edge, are one line; the offsets are
 * those joinTextItems gives (an item's text, then "\n" after it when it ends a line).
 */
export function marginLines(items: readonly PlacedItem[]): MarginLine[] {
  const lines: MarginLine[] = [];
  let text = '';
  let cur: MarginLine | null = null;
  const close = () => {
    if (cur) {
      cur.key = lineKey(text.slice(cur.start, cur.end));
      if (cur.key) lines.push(cur);
    }
    cur = null;
  };
  for (const it of items) {
    if (typeof it.str !== 'string') continue;
    const start = text.length;
    text += it.str;
    const end = text.length;
    if (it.hasEOL) text += '\n';
    const near = it.y !== null && (it.y < MARGIN_BAND || it.y > 1 - MARGIN_BAND);
    // A space between two items of a line, placed or not, stays in the line.
    if (!it.str.trim() && cur) {
      if (it.y === null || Math.abs(it.y - cur.y) <= SAME_PLACE) continue;
    }
    if (!near || it.y === null) {
      close();
      continue;
    }
    if (cur && Math.abs(it.y - cur.y) <= SAME_PLACE) {
      cur.end = end;
    } else {
      close();
      if (it.str.trim()) cur = { y: it.y, key: '', start, end };
    }
    if (it.hasEOL) close();
  }
  close();
  return lines;
}

/**
 * The running lines of page `page`, given the margin lines of the pages known so far: each of its lines that at
 * least MIN_PAGES of the pages within NEAR_PAGES of it show too, the same text at the same height. None while
 * fewer than MIN_PAGES of those pages are known.
 */
export function runningLines(page: number, known: ReadonlyMap<number, readonly MarginLine[]>): MarginLine[] {
  const mine = known.get(page);
  if (!mine?.length) return [];
  const near: (readonly MarginLine[])[] = [];
  for (let p = page - NEAR_PAGES; p <= page + NEAR_PAGES; p++) {
    const lines = p === page ? undefined : known.get(p);
    if (lines) near.push(lines);
  }
  if (near.length < MIN_PAGES) return [];
  return mine.filter((l) => near.filter((lines) => lines.some((m) => m.key === l.key && Math.abs(m.y - l.y) <= SAME_PLACE)).length >= MIN_PAGES);
}

/**
 * A selection of `text` (`start` to `end`) without the running lines at its ends: one it ends in, or ends with
 * (only spaces after it), is left out, and one it starts in or starts with; the spaces next to them go too. One
 * in the middle stays (offsets can't leave it out). A selection of nothing but running lines and spaces stays as
 * it is: that is the one chosen.
 */
export function withoutRunning(sel: { start: number; end: number }, text: string, running: readonly MarginLine[]): { start: number; end: number } {
  if (!running.length) return sel;
  const blank = (a: number, b: number) => !text.slice(a, b).trim();
  const inRunning = (i: number) => running.some((r) => i >= r.start && i < r.end);
  let body = false;
  for (let i = sel.start; i < sel.end && !body; i++) if (text[i].trim() && !inRunning(i)) body = true;
  if (!body) return sel;
  let { start, end } = sel;
  for (let changed = true; changed; ) {
    changed = false;
    for (const r of running) {
      if (r.start >= start && r.start < end && (end <= r.end || blank(r.end, end))) {
        end = r.start;
        while (end > start && !text[end - 1].trim()) end--;
        changed = true;
      }
      if (r.end > start && r.end <= end && (start >= r.start || blank(start, r.start))) {
        start = r.end;
        while (start < end && !text[start].trim()) start++;
        changed = true;
      }
    }
  }
  return start < end ? { start, end } : sel;
}
