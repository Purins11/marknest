// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: src/renderers/pdf/highlightLines.ts.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: nothing.
/** A box in one coordinate space (page-relative px in PdfRenderer). */
export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * A rect continues the line before it when at least this share of the shorter one's height overlaps that
 * line's tallest rect: superscripts, subscripts and integral limits do (≈ 0.55–0.7), the next line never
 * does (≈ 0.2).
 */
export const SAME_LINE = 0.5;

/**
 * Rects on a line join across a gap of at most this share of the line's tallest rect: a word gap (≈ ¼–½ em)
 * always does.
 */
export const JOIN_GAP = 0.8;

/**
 * A wider gap joins too unless it holds a gutter: a stretch wider than a word gap that no text within this
 * many line heights above or below the line runs across. Text runs across a tab stop or spaced-out letters;
 * nothing runs across the gap between two columns.
 */
export const GUTTER_REACH = 2.5;

const height = (b: Box) => b.bottom - b.top;
const overlap = (a0: number, a1: number, b0: number, b1: number) => Math.min(a1, b1) - Math.max(a0, b0);
const middle = (b: Box) => (b.top + b.bottom) / 2;

/**
 * The boxes a highlight is painted as: one per line, or one per column where a line runs on in the other
 * column. `rects` are its range's client rects in text order (pdf.js gives each span's box and its text's box,
 * so many overlap); `runs` are the text layer's span boxes. Lines follow text order, so a line in one column
 * never takes in a line of the other, whatever sits level with it there.
 * Each box's bottom is where most of its text line's runs end (their width-weighted median bottom): a run's
 * box follows the PDF's own font metrics, unlike a text box, which follows whichever fallback font draws the
 * invisible text, and the weighting keeps a superscript or subscript from moving the line.
 * Boxes come in text order, so a fresh highlight inks in line by line.
 */
export function lineBoxes(rects: readonly Box[], runs: readonly Box[] = []): Box[] {
  const lines: { box: Box; tallest: Box; own: Box[] }[] = [];
  let cur: (typeof lines)[number] | null = null;
  for (const r of rects) {
    if (!(r.right > r.left && r.bottom > r.top)) continue;
    if (cur && continuesLine(cur.box, cur.tallest, r, runs)) {
      cur.box = {
        left: Math.min(cur.box.left, r.left),
        top: Math.min(cur.box.top, r.top),
        right: Math.max(cur.box.right, r.right),
        bottom: Math.max(cur.box.bottom, r.bottom),
      };
      if (height(r) > height(cur.tallest)) cur.tallest = r;
      cur.own.push(r);
    } else {
      cur = { box: { ...r }, tallest: r, own: [r] };
      lines.push(cur);
    }
  }
  return lines.map(({ box, tallest, own }) => ({
    ...box,
    bottom: lineBottom(box, own, runs, JOIN_GAP * height(tallest)),
  }));
}

/** Whether `r`, the next rect in text order, belongs to the line so far (`box`, its tallest rect `tallest`). */
function continuesLine(box: Box, tallest: Box, r: Box, runs: readonly Box[]): boolean {
  if (overlap(r.top, r.bottom, tallest.top, tallest.bottom) < SAME_LINE * Math.min(height(r), height(tallest))) {
    return false;
  }
  const h = Math.max(height(tallest), height(r));
  const word = JOIN_GAP * h;
  // The horizontal gap between the line and the rect (none where they overlap; either side, for right-to-left text).
  const [x0, x1] = r.left > box.right ? [box.right, r.left] : r.right < box.left ? [r.right, box.left] : [0, 0];
  if (x1 - x0 <= word) return true;
  // Sweep the runs around the line across the gap: any stretch wider than a word gap they leave open is a gutter.
  const top = box.top - GUTTER_REACH * h;
  const bottom = box.bottom + GUTTER_REACH * h;
  const across = runs
    .filter((run) => run.right > x0 && run.left < x1 && middle(run) >= top && middle(run) <= bottom)
    .sort((a, b) => a.left - b.left);
  let covered = x0;
  for (const run of across) {
    if (run.left - covered > word) return false;
    covered = Math.max(covered, run.right);
  }
  return x1 - covered <= word;
}

/**
 * The width-weighted median bottom of the text line `box` sits in: the runs whose middle lies in it, in the
 * groups (runs joined by gaps of at most `maxGap`) that reach into it, so not the other column's. The whole
 * line counts, not just the selected part, so every highlight on a line gets the same bottom. Without such
 * runs, `own` (the box's rects) are weighed instead.
 */
function lineBottom(box: Box, own: readonly Box[], runs: readonly Box[], maxGap: number): number {
  const level = runs.filter((r) => middle(r) >= box.top && middle(r) <= box.bottom).sort((a, b) => a.left - b.left);
  // Runs joined by word gaps make up a line; keep the lines that overlap the box.
  const line: Box[] = [];
  let group: Box[] = [];
  let right = -Infinity;
  const close = () => {
    if (group.length && overlap(group[0].left, right, box.left, box.right) > 0) line.push(...group);
  };
  for (const r of level) {
    if (group.length && r.left - right > maxGap) {
      close();
      group = [];
      right = -Infinity;
    }
    group.push(r);
    right = Math.max(right, r.right);
  }
  close();
  const weighed = (line.length ? line : own).map((r): [bottom: number, width: number] => [r.bottom, r.right - r.left]);
  weighed.sort((a, b) => a[0] - b[0]);
  const half = weighed.reduce((s, [, w]) => s + w, 0) / 2;
  let acc = 0;
  for (const [bottom, w] of weighed) {
    acc += w;
    if (acc >= half) return bottom;
  }
  return box.bottom;
}
