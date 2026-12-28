// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: src/renderers/pdf/highlightStyle.ts.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: import paths.
import type { Color } from '../../model/types';

export interface HighlightState {
  /** The pointer is over it. */
  hover: boolean;
  /** Its popover is open or its margin note has focus. */
  active: boolean;
  /** Created moments ago: it inks in. */
  fresh: boolean;
}

/** Class list of one highlight rect. */
export function highlightClass(color: Color, s: HighlightState): string {
  return ['hl', `hl-${color}`, s.hover && 'is-hover', s.active && 'is-active', s.fresh && 'is-new'].filter(Boolean).join(' ');
}

/** A painted highlight's hit area: one per line of a text highlight, one per box (`box`). */
export interface HitRect {
  id: string;
  left: number;
  top: number;
  right: number;
  bottom: number;
  box?: boolean;
}

/** Within this many px of a box's outline (inside or out), a click picks the box over what lies under it. */
export const BOX_EDGE_PX = 6;

const inside = (r: HitRect, x: number, y: number, pad = 0) =>
  x >= r.left - pad && x <= r.right + pad && y >= r.top - pad && y <= r.bottom + pad;

/**
 * The hit under (x, y) where highlights and boxes overlap, so each stays clickable: on a box's outline (within
 * `edge` px of it), the box; else a text highlight's line; else the box it is in. Boxes come after the text
 * rects, smaller first (paintPage's order), so the inner of two boxes wins. -1 when nothing is hit.
 */
export function pickHit(rects: readonly HitRect[], x: number, y: number, edge = BOX_EDGE_PX): number {
  const onOutline = rects.findIndex((r) => r.box && inside(r, x, y, edge) && !(
    x > r.left + edge && x < r.right - edge && y > r.top + edge && y < r.bottom - edge
  ));
  if (onOutline >= 0) return onOutline;
  const text = rects.findIndex((r) => !r.box && inside(r, x, y));
  if (text >= 0) return text;
  return rects.findIndex((r) => r.box && inside(r, x, y));
}

/** Index of the first rect containing (x, y), edges included; -1 when none does. */
export function hitIndex(rects: readonly { left: number; right: number; top: number; bottom: number }[], x: number, y: number): number {
  return rects.findIndex((r) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom);
}
