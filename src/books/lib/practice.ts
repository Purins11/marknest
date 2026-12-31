// Marknest: practice mode on a PDF's text boxes and covers (lib/covers.ts).
import type { PdfBox } from '../model/types';

/**
 * Practice mode (Marknest): every text box in the book is covered, and a tap (or Enter) shows its answer, another
 * hides it. Nothing of it is saved: it lasts while the book is open, and the boxes, the book's data and its
 * book note stay as they were. While a box is covered, its text is nowhere in sight: not on the page, not in
 * the notebook, not in a tooltip or a label read aloud. A covered box is called by its number.
 */

/** What a covered box is called, where its text would be: `Hidden answer 3`. */
export const hiddenAnswerName = (n: number): string => `Hidden answer ${n}`;

/** What a shown box is called, by its number: `Answer 3`. */
export const answerName = (n: number): string => `Answer ${n}`;

/**
 * Each text box's number, 1 on: in reading order, page by page, top to bottom, then left to right (the id
 * settles a tie, so the numbers stay put while nothing moves).
 */
export function answerNumbers(boxes: readonly { id: string; page: number; box: PdfBox }[]): Map<string, number> {
  const sorted = [...boxes].sort((a, b) => a.page - b.page || a.box.y - b.box.y || a.box.x - b.box.x || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return new Map(sorted.map((b, i) => [b.id, i + 1]));
}

/** What practice mode knows of one box, handed to whatever would show its text. */
export interface PracticeView {
  /** The box's number; null for a thought that is no text box. */
  number: (id: string) => number | null;
  /** The box is covered: its text must not be shown. */
  hidden: (id: string) => boolean;
}
