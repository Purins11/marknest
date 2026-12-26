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
  quote: string;
  before: string;
  after: string;
  /** Only when the same words with the same context are in the note more than once: which of them (from 0). */
  n?: number;
}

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
  return !!o && typeof o === 'object' && typeof o.quote === 'string' && o.quote.length > 0 && typeof o.before === 'string' && typeof o.after === 'string' &&
    (o.n === undefined || (Number.isInteger(o.n) && o.n >= 0));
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
