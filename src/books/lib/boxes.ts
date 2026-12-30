// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: src/lib/boxes.ts.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: import paths, and a listed quote has its part on the next page (fullQuote).
import { boxOf, parseLocation, placeName } from '../model/location';
import { fullQuote } from './quote';
import type { Annotation, BoxAs, Location } from '../model/types';

/** What a box is called where its text would be: `p. 2 · Box`. */
export const BOX_WORD = 'Box';

export const isBoxAs = (v: unknown): v is BoxAs => v === 'image' || v === 'text';

/**
 * How a highlight goes into notes when it is a PDF box: its own choice, else `image` (boxes made before the
 * choice existed); a box around no text is always an image. Null for anything that is not a box.
 */
export function boxShownAs(a: Pick<Annotation, 'location'> & { boxAs?: unknown }): BoxAs | null {
  const loc = parseLocation(a.location);
  if (!boxOf(loc) || loc!.kind !== 'pdf') return null;
  if (loc!.value.start === loc!.value.end) return 'image';
  return isBoxAs(a.boxAs) ? a.boxAs : 'image';
}

/** A box that goes into notes as a picture: its text (a garbled equation, say) is shown nowhere. */
export const isImageBox = (a: Pick<Annotation, 'location'> & { boxAs?: unknown }): boolean => boxShownAs(a) === 'image';

/** `p. 2 · Box`: an image box named where its quote would be (lists, thought names). */
export const boxCaption = (loc: Location): string => `${placeName(loc)} · ${BOX_WORD}`;

/** `boxCaption` from the stored location; `Box` when it can't be read. */
export function boxCaptionOf(a: Pick<Annotation, 'location'>): string {
  const loc = parseLocation(a.location);
  return loc ? boxCaption(loc) : BOX_WORD;
}

/** A highlight's quote as lists show it: an image box's caption in place of its text. */
export const listedQuote = (a: Pick<Annotation, 'location' | 'quote'> & { boxAs?: unknown }): string =>
  isImageBox(a) ? boxCaptionOf(a) : fullQuote(a);
