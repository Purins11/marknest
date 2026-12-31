// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: src/lib/types.ts.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: a text box's text size (TextBoxStyle.size), a PDF highlight's part on the next page
// (PdfLocationValue.next), and covers (Mask).
export type Format = 'pdf' | 'epub' | 'txt' | 'md' | 'html';

export const COLORS = ['yellow', 'green', 'blue', 'pink', 'purple'] as const;
export type Color = (typeof COLORS)[number];

export interface PdfLocationValue {
  page: number; // 1-based
  start: number; // char offset in the page's text-layer text
  end: number;
  /**
   * Point locations only (start === end): top of the line as a fraction of the page height, 0–1.
   * Used where the offset can't be placed (a page without a text layer).
   */
  y?: number;
  /**
   * A boxed area (a highlight drawn as a rectangle around an equation, a paragraph, a figure): its top left
   * and size as fractions of the page's width and height, 0–1. `start`/`end` then hold the text inside it
   * (none: `start === end`, the reading place next to it), and `y` its top (moved a hair, if need be, so
   * no two highlights share a place and quote: versions that don't know boxes place it by `y` and fold
   * such twins into one). Versions that don't know it keep it as written.
   */
  box?: PdfBox;
  /**
   * A highlight that runs on to the next page (Marknest): its part there, with that part's own text. `start`,
   * `end` and the highlight's quote are the part on `page`, so a version that doesn't know `next` finds the
   * quote where it is and shows that part; it keeps `next` as written.
   */
  next?: PdfNextPart;
}

/** The part of a PDF highlight on the page after its own (Marknest): offsets in that page's text, and its text. */
export interface PdfNextPart {
  page: number;
  start: number;
  end: number;
  quote: string;
}

/** A rectangle on a pdf page, as fractions of the page: `x`/`w` of its width, `y`/`h` of its height. */
export interface PdfBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A place in an epub: offsets into one spine section's text. Label `§ <section>`. */
export interface EpubLocationValue {
  section: number; // 1-based index in the spine (every itemref, linear or not)
  start: number; // char offset in the section's text (indexText of its sanitised root)
  end: number;
  /** Point locations only (start === end): 0–1 fraction of the section's height. */
  y?: number;
  /**
   * The text model the section number and offsets were written in (EPUB_TEXT_MODEL in lib/location;
   * see SANITIZER_VERSION). Absent in locations written before it existed: model 3. A future model bump
   * migrates older locations (re-anchor by quote; points snap to the nearest block start).
   */
  v?: number;
}

export type Location =
  | { kind: 'pdf'; value: PdfLocationValue; label: string }
  | { kind: 'epub'; value: EpubLocationValue; label: string }
  | { kind: 'text'; value: { start: number; end: number }; label: string };

export interface Book {
  id: string;
  contentHash: string;
  path: string;
  format: Format;
  title: string | null;
  author: string | null;
  lastLocation: string | null; // Location JSON
  addedAt: string;
  openedAt: string | null;
  zoom: string | null; // 'fit-width' | 'fit-page' | '<percent>'; null = fit width
  progress: number | null; // furthest point reached, 0–1
}

export interface BookEntry extends Book {
  missing: boolean;
}

export interface Annotation {
  id: string;
  bookId: string;
  location: string; // Location JSON
  quote: string;
  color: Color;
  note: string | null;
  unanchored: boolean;
  createdAt: string;
  updatedAt: string;
  /**
   * A PDF box only (fork): how it goes into notes, as a picture of the area or as its text. Set when the box
   * is made (from the setting then) and changed from its popover; absent on older boxes, which count as
   * `image`. A box with no text in it is always an image. Other versions keep the field and ignore it.
   */
  boxAs?: BoxAs;
}

/** How a PDF box goes into notes (fork): a cropped picture of the area, or its text as a quote. */
export type BoxAs = 'image' | 'text';

export interface ImportResult {
  books: Book[];
  errors: string[];
}

export interface RelocateResult {
  book: Book;
  hashMatches: boolean;
}

export interface NewAnnotationInput {
  bookId: string;
  location: Location;
  quote: string;
  color: Color;
  note?: string | null;
  /** A PDF box only: how it goes into notes (the setting's default when it is drawn). Ignored for text highlights. */
  boxAs?: BoxAs;
}

export interface AnnotationPatchInput {
  location?: Location;
  /** Must not be blank. Honoured only where Backend.patchesQuote (Obsidian); desktop drops it. */
  quote?: string;
  color?: Color;
  note?: string; // "" clears
  unanchored?: boolean;
  /** A PDF box only, and not one around no text (always an image). */
  boxAs?: BoxAs;
}

export interface Thought {
  id: string;
  bookId: string;
  body: string; // Markdown, stored verbatim
  anchorId: string | null; // annotation it hangs off
  location: string | null; // Location JSON; used when anchorId is null
  position: number; // tiebreak within the same place
  createdAt: string;
  updatedAt: string;
  labelSection: string | null; // automatic label line 1 (outline section)
  labelSnippet: string | null; // automatic label line 2, e.g. 'p. 42 · “The law…”'; null until computed
  labelCustom: string | null; // the user's rename; replaces both lines
  /**
   * Where its text came from (fork): `translation` for one saved from the translation card. Absent for the
   * reader's own, and for every thought from before; kept as it is through edits and renames.
   */
  source?: ThoughtSource;
  /**
   * A text box written on a PDF page (fork): how it looks. Its place is `location`, a pdf location with a
   * `box` (fractions of the page, as a boxed highlight's) and `anchorId` null. Absent on every other thought.
   * Versions that don't know it show the thought as an ordinary one at the box's top and keep the field
   * through their edits.
   */
  textBox?: TextBoxStyle;
}

/** A thought saved from the translation card (fork). */
export type ThoughtSource = 'translation';

/** How a text box on a PDF page looks (fork): its colour, one of the highlight colours. */
export interface TextBoxStyle {
  color: Color;
  /**
   * `none` (fork): no ground and no frame, the text alone on the page. Absent: the colour's light ground
   * and thin frame. Versions without it show the box with its ground.
   */
  background?: 'none';
  /**
   * Its text's size (Marknest): `small`, `large` or `xlarge`. Absent: medium, the size every box had before.
   * Versions without it show the box at medium and keep the field.
   */
  size?: Exclude<TextBoxSize, 'medium'>;
}

/** A change to a text box's look (fork): a colour, and/or its ground taken away (`none`) or back (null). */
export interface TextBoxPatch {
  color?: Color;
  background?: 'none' | null;
  /** Medium takes the stored size away. */
  size?: TextBoxSize;
}

/** A text box's text sizes (Marknest), smallest first; medium is the one stored as no size at all. */
export const TEXT_BOX_SIZES = ['small', 'medium', 'large', 'xlarge'] as const;
export type TextBoxSize = (typeof TEXT_BOX_SIZES)[number];

export interface NewThoughtInput {
  bookId: string;
  body?: string;
  anchorId?: string | null;
  location?: Location | null;
  /** Only `translation` is kept; anything else is no source. */
  source?: ThoughtSource;
  /** A text box on a PDF page (fork): kept only with a pdf `location` that has a box and no anchor. */
  textBox?: TextBoxStyle;
}

export interface ThoughtPatchInput {
  body?: string;
  anchorId?: string | null; // null unlinks
  location?: Location | null; // null clears
  position?: number;
  labelCustom?: string | null; // null or "" restores the automatic label
  /** A text box's look (fork): honoured only on a thought that is one already; the rest of its look stays. */
  textBox?: TextBoxPatch;
}

/**
 * An outline (table of contents) entry. `page` is null when its destination can't be resolved (pdf
 * page, epub section). `at` is the exact in-page target when the format has one (an epub anchor);
 * absent for PDF.
 */
export interface OutlineEntry {
  title: string;
  page: number | null;
  children: OutlineEntry[];
  at?: Location;
}

/**
 * A cover (Marknest): an area of a PDF page drawn to be hidden in practice mode, over the page's own print (text,
 * a figure). Only its place is kept: the page and its box as fractions of the page, as a boxed highlight's. Nothing
 * under it is read or stored. Kept in the book file's `masks` (store/types.ts).
 */
export interface Mask {
  id: string;
  page: number; // 1-based
  box: PdfBox;
  createdAt: string;
  updatedAt: string;
}
