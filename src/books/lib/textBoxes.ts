// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: src/lib/textBoxes.ts.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: import paths, and a text box's text size (TextBoxStyle.size).
import { boxOf, parseLocation } from '../model/location';
import { COLORS, TEXT_BOX_SIZES, type Color, type PdfBox, type TextBoxPatch, type TextBoxSize, type TextBoxStyle } from '../model/types';

/**
 * Text boxes (fork): a thought written straight onto a PDF page, in a box placed by its rectangle. Stored
 * as an ordinary thought with no anchor, a pdf `location` that has a `box`, and a `textBox` style; a
 * version that doesn't know them reads the thought as an ordinary one at the box's top.
 */

/** What a text box is called beside its name (the notebook, notes). */
export const TEXT_WORD = 'Text';

/** The colour a new text box gets: the first highlight colour, as a new box's. */
export const TEXT_BOX_COLOR: Color = 'yellow';

/** One of the highlight colours. */
export const isColor = (v: unknown): v is Color => (COLORS as readonly unknown[]).includes(v);

/** One of the text sizes (Marknest). */
export const isTextBoxSize = (v: unknown): v is TextBoxSize => (TEXT_BOX_SIZES as readonly unknown[]).includes(v);

/** How much bigger than medium each text size is (Marknest); medium is 11px at 100 %, a PDF's 11pt. */
export const TEXT_BOX_SCALE: Record<TextBoxSize, number> = { small: 0.8, medium: 1, large: 1.35, xlarge: 1.8 };

/** What each text size is called (Marknest). */
export const TEXT_BOX_SIZE_NAMES: Record<TextBoxSize, string> = { small: 'Small', medium: 'Medium', large: 'Large', xlarge: 'Extra large' };

/** The text size of a stored `textBox` (Marknest): medium when it has none, or one this version doesn't know. */
export function textBoxSize(v: unknown): TextBoxSize {
  const size = v && typeof v === 'object' && !Array.isArray(v) ? (v as { size?: unknown }).size : undefined;
  return isTextBoxSize(size) ? size : 'medium';
}

/** The size one step smaller (-1) or bigger (1) than `size`; null past the smallest or the biggest. */
export function steppedSize(size: TextBoxSize, step: -1 | 1): TextBoxSize | null {
  return TEXT_BOX_SIZES[TEXT_BOX_SIZES.indexOf(size) + step] ?? null;
}

/**
 * A stored `textBox` as a style; null when it is no object. A colour this version doesn't know is yellow;
 * a background it doesn't know is the colour's ground; a size it doesn't know (or medium) is no size.
 */
export function textBoxStyle(v: unknown): TextBoxStyle | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const { color, background } = v as { color?: unknown; background?: unknown };
  const size = textBoxSize(v);
  return {
    color: isColor(color) ? color : TEXT_BOX_COLOR,
    ...(background === 'none' ? { background: 'none' as const } : {}),
    ...(size !== 'medium' ? { size } : {}),
  };
}

/**
 * A text box's stored look with `patch` applied (fork): a known colour, the ground taken away or brought
 * back. Whatever else it holds (a later version's) stays as it was.
 */
export function patchedTextBox(old: unknown, patch: TextBoxPatch): TextBoxStyle {
  const next: Record<string, unknown> = old && typeof old === 'object' && !Array.isArray(old) ? { ...old } : {};
  if (isColor(patch.color)) next.color = patch.color;
  // A later version's colour stays (this one shows it yellow); none at all is yellow.
  if (typeof next.color !== 'string') next.color = TEXT_BOX_COLOR;
  if (patch.background === 'none') next.background = 'none';
  else if (patch.background === null) delete next.background;
  // Marknest: a size, or medium (no size); a size a later version stored stays until one is chosen here.
  if (patch.size === 'medium') delete next.size;
  else if (isTextBoxSize(patch.size)) next.size = patch.size;
  return next as unknown as TextBoxStyle;
}

/** Where a text box sits and how it looks. */
export interface TextBoxPlace {
  page: number;
  box: PdfBox;
  color: Color;
  /** No ground and no frame (fork): the text alone on the page. */
  clear: boolean;
  /** Its text's size (Marknest). */
  size: TextBoxSize;
}

/**
 * The thought as a text box: marked as one, on no highlight, at a pdf place with a box. Null for any other
 * thought, and for a marked one whose place isn't a box (it reads as an ordinary thought then).
 */
export function textBoxOf(t: { anchorId?: string | null; location?: string | null; textBox?: unknown }): TextBoxPlace | null {
  const style = textBoxStyle(t.textBox);
  if (!style || t.anchorId != null) return null;
  const loc = parseLocation(t.location ?? null);
  const box = boxOf(loc);
  if (!box || loc?.kind !== 'pdf') return null;
  return { page: loc.value.page, box, color: style.color, clear: style.background === 'none', size: style.size ?? 'medium' };
}

export const isTextBox = (t: { anchorId?: string | null; location?: string | null; textBox?: unknown }): boolean => textBoxOf(t) !== null;

/** A text box is never smaller than this (fractions of the page): a word still fits. */
export const MIN_TEXT_BOX = { w: 0.04, h: 0.01 };

const round4 = (v: number) => Math.round(v * 1e4) / 1e4;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** The box moved by `dx`, `dy` (fractions of the page), kept inside the page; its size stays. */
export function movedBox(box: PdfBox, dx: number, dy: number): PdfBox {
  return { x: round4(clamp(box.x + dx, 0, 1 - box.w)), y: round4(clamp(box.y + dy, 0, 1 - box.h)), w: box.w, h: box.h };
}

/** The box with its bottom right corner moved by `dw`, `dh`: its top left stays; MIN_TEXT_BOX at least, inside the page. */
export function resizedBox(box: PdfBox, dw: number, dh: number): PdfBox {
  const w = clamp(box.w + dw, Math.min(MIN_TEXT_BOX.w, 1 - box.x), 1 - box.x);
  const h = clamp(box.h + dh, Math.min(MIN_TEXT_BOX.h, 1 - box.y), 1 - box.y);
  return { x: box.x, y: box.y, w: round4(w), h: round4(h) };
}

export const sameBox = (a: PdfBox, b: PdfBox): boolean => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

/** A text box's text in parts: as typed, or a formula (`$…$` inline, `$$…$$` display) without its dollars. */
export type TextPart = { kind: 'text'; text: string } | { kind: 'math'; source: string; display: boolean; raw: string };

/**
 * The text's formulas, as Obsidian finds them: `$$…$$` (lines may break inside), and `$…$` on one line whose
 * opening `$` has no space after it, closing `$` no space before it and no digit after it (so "$5 and $6"
 * stays text). `\$` is a dollar, never a formula's edge. An empty or unclosed formula stays as typed.
 */
export function textParts(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let plain = '';
  const flush = () => {
    if (plain) parts.push({ kind: 'text', text: plain });
    plain = '';
  };
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '\\' && text[i + 1] === '$') {
      plain += '\\$';
      i += 2;
      continue;
    }
    if (c !== '$') {
      plain += c;
      i++;
      continue;
    }
    if (text[i + 1] === '$') {
      const end = closingDollars(text, i + 2);
      const source = end < 0 ? '' : text.slice(i + 2, end);
      if (source.trim()) {
        flush();
        parts.push({ kind: 'math', source: source.trim(), display: true, raw: text.slice(i, end + 2) });
        i = end + 2;
        continue;
      }
      // Empty: as typed, its closing `$$` with it (never the start of another).
      const next = end < 0 ? i + 2 : end + 2;
      plain += text.slice(i, next);
      i = next;
      continue;
    }
    const end = closingDollar(text, i + 1);
    if (end > i + 1) {
      flush();
      parts.push({ kind: 'math', source: text.slice(i + 1, end), display: false, raw: text.slice(i, end + 1) });
      i = end + 1;
      continue;
    }
    plain += '$';
    i++;
  }
  flush();
  return parts;
}

/** Where `$$` closes a display formula opened before `from`; -1 when it doesn't. */
function closingDollars(text: string, from: number): number {
  for (let j = from; j < text.length - 1; j++) {
    if (text[j] === '\\') {
      j++;
      continue;
    }
    if (text[j] === '$' && text[j + 1] === '$') return j;
  }
  return -1;
}

/** Where `$` closes an inline formula opened just before `from` (same line, Obsidian's spacing rules); -1 when it doesn't. */
function closingDollar(text: string, from: number): number {
  if (from >= text.length || /\s/.test(text[from])) return -1;
  for (let j = from; j < text.length; j++) {
    const c = text[j];
    if (c === '\n') return -1;
    if (c === '\\') {
      j++;
      continue;
    }
    if (c !== '$') continue;
    if (text[j + 1] === '$') return -1;
    if (/\s/.test(text[j - 1]) || /\d/.test(text[j + 1] ?? '')) continue;
    return j;
  }
  return -1;
}
