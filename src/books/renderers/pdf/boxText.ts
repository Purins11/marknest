// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: src/renderers/pdf/boxText.ts.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: import paths, and a clicked text box fits in the part of the page that is shown (textBoxFrom's view).
// The text a boxed area holds (a highlight drawn as a rectangle on a pdf page). Pure: the renderer measures
// the characters, this decides which belong to the box.
//
//  - A character belongs when its centre is inside the box. Text the box only grazes stays out, and so does
//    the other column of a two-column page, which comes between the box's lines in the page text.
//  - The quote is the box's characters in page-text order, one stretch per run: a run ends where a character
//    outside the box (or one never measured, being far from it) comes next in the text. Whitespace between
//    two of the box's characters stays with them.
//  - `start`/`end` span the first to the last of them. With one run (a box inside one column), the quote is
//    exactly the page text between them, as for a selection.
import type { PdfBox } from '../../model/types';
import type { Box } from './highlightLines';

/** A character's box, page-relative, with its offset in the page text (the offset model of textOffsets.ts). */
export interface CharBox extends Box {
  offset: number;
}

export interface BoxText {
  start: number;
  end: number;
  quote: string;
  /** How many separate stretches of the page text the quote joins (1: exactly text[start, end)). */
  runs: number;
}

const centreIn = (c: Box, box: Box): boolean => {
  const x = (c.left + c.right) / 2;
  const y = (c.top + c.bottom) / 2;
  return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
};

const blank = (ch: string | undefined): boolean => ch === undefined || /\s/.test(ch);

/** The box's text, or null when no character's centre is inside it (a figure, an image of an equation). */
export function boxText(text: string, chars: readonly CharBox[], box: Box): BoxText | null {
  const inside = new Set<number>();
  for (const c of chars) {
    if (c.offset < 0 || c.offset >= text.length || blank(text[c.offset])) continue;
    if (centreIn(c, box)) inside.add(c.offset);
  }
  if (inside.size === 0) return null;
  const offsets = [...inside].sort((a, b) => a - b);
  const runs: { start: number; end: number }[] = [];
  let run = { start: offsets[0], end: offsets[0] + 1 };
  for (const o of offsets.slice(1)) {
    // Only whitespace between the last character and this one: the same run.
    let joined = true;
    for (let i = run.end; i < o; i++) {
      if (!blank(text[i])) {
        joined = false;
        break;
      }
    }
    if (joined) run.end = o + 1;
    else {
      runs.push(run);
      run = { start: o, end: o + 1 };
    }
  }
  runs.push(run);
  return {
    start: runs[0].start,
    end: runs[runs.length - 1].end,
    quote: runs.map((r) => text.slice(r.start, r.end)).join('\n'),
    runs: runs.length,
  };
}

/**
 * Where a box without text sits in the page text: the offset of the character nearest the box's top left
 * corner (0 without any). It orders the box among the page's highlights and thoughts.
 */
export function nearestOffset(chars: readonly CharBox[], box: Box): number {
  let best = 0;
  let bestD = Infinity;
  for (const c of chars) {
    const dx = (c.left + c.right) / 2 - box.left;
    const dy = (c.top + c.bottom) / 2 - box.top;
    const d = dx * dx + dy * dy;
    if (d < bestD) {
      bestD = d;
      best = c.offset;
    }
  }
  return best;
}

/** The quote of a box with no text in it (the backend wants one; stage 3 exports it as an image). */
export const BOXED_AREA_QUOTE = 'Boxed area';

/** A drag shorter than this either way (px on screen) is a click, not a box: nothing is saved. */
export const MIN_BOX_PX = 6;

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const round4 = (v: number) => Math.round(v * 1e4) / 1e4;

/**
 * The box a drag draws: from its start corner (`fx`, `fy`, page fractions) to the pointer (client px), on
 * the page whose box is `page` (client px, read now: a scroll or zoom mid-drag moves it). Clamped to that
 * page, wherever the pointer goes (past its edge, onto the next page, out of the window); rounded to
 * 4 places (a hair under a tenth of a pixel on a letter page at 100%).
 */
export function dragBox(
  start: { fx: number; fy: number },
  pointer: { clientX: number; clientY: number },
  page: { left: number; top: number; width: number; height: number },
): PdfBox {
  const fx = clamp01((pointer.clientX - page.left) / page.width);
  const fy = clamp01((pointer.clientY - page.top) / page.height);
  const x0 = round4(Math.min(clamp01(start.fx), fx));
  const y0 = round4(Math.min(clamp01(start.fy), fy));
  const x1 = round4(Math.max(clamp01(start.fx), fx));
  const y1 = round4(Math.max(clamp01(start.fy), fy));
  return { x: x0, y: y0, w: round4(x1 - x0), h: round4(y1 - y0) };
}

/** A box too small to keep (a click, a slip of the pointer) on a page `page` px big. */
export function tooSmallBox(box: PdfBox, page: { width: number; height: number }): boolean {
  return box.w * page.width < MIN_BOX_PX || box.h * page.height < MIN_BOX_PX;
}

/** A text box placed with a click (fork) is this wide, as a fraction of the page's width. */
export const TEXT_BOX_WIDTH = 0.3;

/**
 * One line of a text box at 100 % (px): its font size (11px) times the line height (1.45), plus its
 * padding (0.25em above and below) and border. The box is that high at least, whatever was drawn.
 */
export const TEXT_BOX_LINE_PX = 23;

/** A clicked text box keeps this far (px on screen) from the right edge of what is shown. */
export const TEXT_BOX_EDGE_PX = 8;

/** A clicked text box is never narrower than this (px on screen) for want of room, unless TEXT_BOX_WIDTH is. */
export const TEXT_BOX_MIN_PX = 120;

/**
 * The box a text box gets from a press in Text mode (fork), on a page `page` px big where a line is
 * `linePx` high. A drag keeps what it drew, one line high at least (a flat drag keeps its width); a click,
 * or a slip of the pointer, gets TEXT_BOX_WIDTH of the page with its first line on the click. Kept inside
 * the page and rounded like a drawn box.
 *
 * `view` is the part of the page's width that is shown (page fractions; the whole page without it). A
 * clicked box ends TEXT_BOX_EDGE_PX before its right edge, so a page zoomed past the window still shows
 * the whole box and its corner: narrower then, but TEXT_BOX_MIN_PX at least, moved left as far as that
 * needs and no further than the shown part's left edge.
 */
export function textBoxFrom(
  drawn: PdfBox,
  start: { fx: number; fy: number },
  page: { width: number; height: number },
  linePx: number,
  view: { left: number; right: number } = { left: 0, right: 1 },
): PdfBox {
  const line = Math.min(1, linePx / page.height);
  const wide = drawn.w * page.width >= MIN_BOX_PX;
  const tall = drawn.h * page.height >= MIN_BOX_PX;
  let w = wide ? Math.min(1, drawn.w) : TEXT_BOX_WIDTH;
  const h = Math.min(1, Math.max(tall ? drawn.h : 0, line));
  let x = wide ? drawn.x : clamp01(start.fx);
  if (!wide) {
    const left = clamp01(view.left);
    const right = Math.max(left, Math.min(1, view.right) - TEXT_BOX_EDGE_PX / page.width);
    const least = Math.min(TEXT_BOX_WIDTH, TEXT_BOX_MIN_PX / page.width, right - left);
    w = Math.min(TEXT_BOX_WIDTH, Math.max(least, right - x));
    if (x + w > right) x = Math.max(left, right - w);
  }
  const y = tall ? drawn.y : clamp01(start.fy) - line / 2;
  // Rounded size first, so a box pushed against the page's edge ends on it, not a hair past it.
  const rw = round4(w);
  const rh = round4(h);
  const fit = (v: number, size: number) => Math.min(round4(Math.max(0, v)), round4(1 - size));
  return { x: fit(x, rw), y: fit(y, rh), w: rw, h: rh };
}
