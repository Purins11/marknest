// Marknest's own.

/**
 * A text box's text fitted to its box (Marknest). A box's text is laid out at one size whatever the page's zoom
 * (TEXT_LAYOUT_SCALE times its size at 100 %), then drawn scaled to the zoom: it breaks into the same lines at
 * any zoom, and no smallest font size (Android's WebView raises any text under 8px to 8px) changes them. Text
 * that doesn't fit its box's width and height (at least one line's) is made smaller, for that box only and as it
 * is shown, down to MIN_TEXT_FIT of its size; text that doesn't fit even then keeps its own size and makes the box
 * taller, as ever.
 */

/** How many times its size at 100 % a box's text is laid out at: big enough that 60 % of the small size is over 8px. */
export const TEXT_LAYOUT_SCALE = 2;

/** The least a box's text is made, to fit: 60 % of its size. */
export const MIN_TEXT_FIT = 0.6;

/** A box's text being fitted: its size set (1 is its own), and whether it fits as it is set. */
export interface FitProbe {
  set(fit: number): void;
  fits(): boolean;
}

/**
 * The biggest size, from 1 down to `min`, at which the text fits (to within the last of `steps` halvings); 1 when
 * it fits at none (made smaller, it would only be harder to read in a box that grows anyway). The probe is left
 * set to it.
 */
export function fitText(probe: FitProbe, min = MIN_TEXT_FIT, steps = 6): number {
  probe.set(1);
  if (probe.fits()) return 1;
  probe.set(min);
  if (!probe.fits()) {
    probe.set(1);
    return 1;
  }
  let lo = min;
  let hi = 1;
  for (let i = 0; i < steps; i++) {
    const mid = (lo + hi) / 2;
    probe.set(mid);
    if (probe.fits()) lo = mid;
    else hi = mid;
  }
  const fit = Math.floor(lo * 1000) / 1000;
  probe.set(fit);
  return fit;
}

/** The height a box's text has, at the least (laid-out px): one line and its padding, at its own size. */
export function oneLineHeight(fontPx: number): number {
  // line-height 1.45 and 0.25em above and below (textBox.css .pdf-tb-flow)
  return fontPx * (1.45 + 0.5);
}
