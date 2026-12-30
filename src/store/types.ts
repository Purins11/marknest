/** The five highlight colours, in menu order (keys 1–5). Same as Readside. */
export const COLORS = ['yellow', 'green', 'blue', 'pink', 'purple'] as const;
export type Color = (typeof COLORS)[number];

/**
 * One stored record: a line of JSON in the note's Marknest block. Every record has an id and the time of
 * its last change; two versions of one record are told apart by that time alone (the newer wins). A
 * record of a type this version doesn't know is kept as it is.
 */
export interface StoredRecord {
  id: string;
  type?: string;
  updatedAt?: string;
  /** A deleted record keeps its id and time, so the deletion wins over an older copy elsewhere. */
  deleted?: true;
  [key: string]: unknown;
}

/**
 * Where a highlight is, inside one paragraph (block) of the note as it reads: the highlighted text and a
 * little of the text right before and after it, in that paragraph. Whitespace runs count as one space.
 * Nothing in the note's own text points to it, so the note reads the same without Marknest.
 */
export interface Part {
  /** Empty only for a part of formulas alone (then `math` has them). */
  quote: string;
  before: string;
  after: string;
  /** Only when the same words with the same context are in the note more than once: which of them (from 0). */
  n?: number;
  /**
   * Only when it takes in formulas: each one's place in the quote and its source. The quote and context leave
   * formulas out, as they always have, so a version without this reads the part as it always did.
   */
  math?: PartMath[];
}

/** A formula in a part: it sits right before quote[at] (quote.length: at the end); its source, as typed. */
export interface PartMath {
  at: number;
  tex: string;
  /** A `$$…$$` one. */
  display?: true;
  /** Spaces were typed on that side of it (the quote keeps one, or none at its edge): copied back. */
  space?: 'before' | 'after' | 'both';
}

const isPartMath = (m: unknown, length: number): m is PartMath => {
  const o = m as PartMath | null;
  return !!o && typeof o === 'object' && Number.isInteger(o.at) && o.at >= 0 && o.at <= length && typeof o.tex === 'string' &&
    (o.display === undefined || o.display === true) && (o.space === undefined || ['before', 'after', 'both'].includes(o.space));
};

export interface Highlight extends StoredRecord {
  type: 'highlight';
  color: Color;
  /** One part per paragraph the highlight covers, in reading order. */
  parts: Part[];
  /** The short note on the highlight (stage 2); null when there is none. */
  note: string | null;
  createdAt: string;
  updatedAt: string;
}

const isPart = (p: unknown): p is Part => {
  const o = p as Part | null;
  if (!o || typeof o !== 'object' || typeof o.quote !== 'string' || typeof o.before !== 'string' || typeof o.after !== 'string') return false;
  if (o.n !== undefined && !(Number.isInteger(o.n) && o.n >= 0)) return false;
  if (o.math !== undefined && !(Array.isArray(o.math) && o.math.every((m) => isPartMath(m, o.quote.length)))) return false;
  // Words, or formulas alone.
  return o.quote.length > 0 || (o.math?.length ?? 0) > 0;
};

/** The record as a highlight that can be shown, or null (deleted, another type, or malformed). */
export function asHighlight(r: StoredRecord): Highlight | null {
  if (r.deleted || r.type !== 'highlight') return null;
  const h = r as Highlight;
  if (!COLORS.includes(h.color) || !Array.isArray(h.parts) || h.parts.length === 0 || !h.parts.every(isPart)) return null;
  if (typeof h.createdAt !== 'string' || typeof h.updatedAt !== 'string') return null;
  if (h.note !== null && typeof h.note !== 'string') return null;
  return h;
}

/**
 * A thought: a Markdown memo (Readside's Thought). It hangs off a highlight (`on`), or sits at a place in
 * the text (`at`: a paragraph's opening words), or belongs to the whole note (neither: a general thought).
 * One on a highlight also keeps that highlight's place in `at`, so it stays in its place if the highlight
 * is deleted.
 */
export interface Thought extends StoredRecord {
  type: 'thought';
  body: string;
  on?: string;
  at?: Part;
  /** 'translation': a saved translation (Translate → Save translation), told apart from the reader's own. */
  source?: string;
  createdAt: string;
  updatedAt: string;
}

/** The record as a thought that can be shown, or null (deleted, another type, or malformed). */
export function asThought(r: StoredRecord): Thought | null {
  if (r.deleted || r.type !== 'thought') return null;
  const t = r as Thought;
  if (typeof t.body !== 'string' || typeof t.createdAt !== 'string' || typeof t.updatedAt !== 'string') return null;
  if (t.on !== undefined && typeof t.on !== 'string') return null;
  if (t.at !== undefined && !isPart(t.at)) return null;
  // A source written by a later version is kept as it is; only 'translation' means anything here.
  if (t.source !== undefined && typeof t.source !== 'string') return null;
  return t;
}

export const isTranslation = (t: { source?: unknown }): boolean => t.source === 'translation';
