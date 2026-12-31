// Marknest's own.
import { fitText, oneLineHeight, TEXT_LAYOUT_SCALE } from '../../../lib/textFit';

/**
 * Fitting the text of the boxes on show to their boxes (Marknest; lib/textFit.ts). A box asks again when its text,
 * its size or its box changes, when a formula in it is drawn and when a font arrives; never for a zoom or a scroll,
 * which change only how its text is drawn, not how it is laid out. The boxes that asked in one go are measured
 * together: their sizes reset, then read in one layout, and only those that don't fit are fitted one by one. A box
 * that can't be measured yet (its page not laid out, its view hidden) is measured once it has a size.
 */

export interface BoxFitter {
  /** The laid-out text (`.pdf-tb-flow`); null while the box is written in. */
  flow(): HTMLElement | null;
  /** The box (`.pdf-tb`), in its page's text box layer. */
  box(): HTMLElement | null;
  /** Its drawn height, as a fraction of its page's. */
  drawnHeight(): number;
  /** Its text's own size, laid out (px). */
  fontPx(): number;
}

interface DocFits {
  live: Set<BoxFitter>;
  asked: Set<BoxFitter>;
  scheduled: boolean;
  waiting: Map<Element, BoxFitter>;
  sized: ResizeObserver | null;
}

const docs = new WeakMap<Document, DocFits>();

function fitsOf(doc: Document): DocFits {
  let d = docs.get(doc);
  if (d) return d;
  const made: DocFits = { live: new Set(), asked: new Set(), scheduled: false, waiting: new Map(), sized: null };
  // A font that arrives after a box was measured changes its text's width.
  doc.fonts?.addEventListener?.('loadingdone', () => {
    for (const f of made.live) askFit(f);
  });
  docs.set(doc, made);
  return made;
}

/** A box on show: its text is fitted when it asks, and again when a font arrives. */
export function addFitter(f: BoxFitter, doc: Document): void {
  fitsOf(doc).live.add(f);
}

export function removeFitter(f: BoxFitter, doc: Document): void {
  const d = docs.get(doc);
  if (!d) return;
  d.live.delete(f);
  d.asked.delete(f);
  for (const [el, w] of d.waiting) {
    if (w !== f) continue;
    d.waiting.delete(el);
    d.sized?.unobserve(el);
  }
}

/** Fits the box's text again, with the others that ask before the page is next drawn. */
export function askFit(f: BoxFitter): void {
  const doc = f.box()?.ownerDocument;
  if (!doc) return;
  const d = fitsOf(doc);
  if (!d.live.has(f)) return;
  d.asked.add(f);
  if (d.scheduled) return;
  d.scheduled = true;
  queueMicrotask(() => fitAsked(d));
}

const setFit = (flow: HTMLElement, fit: number) => {
  if (fit === 1) flow.style.removeProperty('--tb-fit');
  else flow.style.setProperty('--tb-fit', String(fit));
};

interface Measured {
  flow: HTMLElement;
  box: HTMLElement;
  room: number;
  height: number;
  fits: boolean;
}

function fitAsked(d: DocFits): void {
  d.scheduled = false;
  const asked = [...d.asked];
  d.asked.clear();
  const boxes: { f: BoxFitter; flow: HTMLElement; box: HTMLElement }[] = [];
  for (const f of asked) {
    const flow = f.flow();
    const box = f.box();
    if (!flow || !box?.isConnected) continue;
    setFit(flow, 1);
    boxes.push({ f, flow, box });
  }
  // Read all of them in one layout.
  const measured: Measured[] = [];
  for (const { f, flow, box } of boxes) {
    const view = box.ownerDocument.defaultView;
    const scale = view ? parseFloat(view.getComputedStyle(flow).getPropertyValue('--scale-factor')) || 1 : 1;
    const pageHeight = box.parentElement?.getBoundingClientRect().height ?? 0;
    if (pageHeight <= 0 || flow.offsetWidth <= 0) {
      waitForSize(d, f, box);
      continue;
    }
    // Its drawn height laid out, less its frame (1px at 100 %); one line at the least.
    const drawn = f.drawnHeight() * pageHeight * (TEXT_LAYOUT_SCALE / scale) - 2 * TEXT_LAYOUT_SCALE;
    const room = Math.max(drawn, oneLineHeight(f.fontPx()));
    const height = flow.offsetHeight;
    measured.push({ flow, box, room, height, fits: fits(flow, room) });
  }
  // Only those that don't fit are fitted, one by one.
  for (const m of measured) {
    if (m.fits) continue;
    fitText({ set: (fit) => setFit(m.flow, fit), fits: () => fits(m.flow, m.room) });
    m.height = m.flow.offsetHeight;
  }
  // Each box as tall as its text, at the least.
  for (const m of measured) m.box.style.setProperty('--tb-text-h', `${m.height}px`);
}

/**
 * Within its room: no taller, and nothing wider than its box (a formula). With FIT_SLACK to spare: heights are
 * read rounded to whole pixels, and a line is 42.9px laid out (one line at medium is all its room, often), which
 * reads 43 here and may read 44 on another screen.
 */
function fits(flow: HTMLElement, room: number): boolean {
  return flow.offsetHeight <= room + FIT_SLACK && flow.scrollWidth <= flow.clientWidth + 0.5;
}

/** Laid-out pixels a text may be taller than its room and still fit it: under a pixel on the page at 100 %. */
const FIT_SLACK = 1.5;

function waitForSize(d: DocFits, f: BoxFitter, box: HTMLElement): void {
  if (d.waiting.has(box)) return;
  const RO = box.ownerDocument.defaultView?.ResizeObserver;
  if (!RO) return;
  d.sized ??= new RO((entries) => {
    for (const e of entries) {
      if (e.contentRect.width <= 0 || e.contentRect.height <= 0) continue;
      const w = d.waiting.get(e.target);
      d.waiting.delete(e.target);
      d.sized?.unobserve(e.target);
      if (w) askFit(w);
    }
  });
  d.waiting.set(box, f);
  d.sized.observe(box);
}
