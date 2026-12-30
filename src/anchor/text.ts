/*
 * The text of a note as it reads, block by block. Obsidian's reading view renders a note as a column of
 * blocks (a paragraph, a list, a heading, a quote…), each its own element. Marknest anchors a highlight in
 * the text of a block: what a reader sees, with whitespace runs read as one space, so the same note gives
 * the same text on every device and theme. Parts of a block that aren't the note's own reading text (an
 * embedded note, a code block's copy button, rendered math) are left out of that text, when highlighting
 * and when painting alike. A formula is kept apart instead: where it sits in the text and its source, so a
 * highlight can take it in (painted with the words around it) without the text changing.
 */

/** Inside these, text is not the block's own and nothing is highlighted. */
const NOT_OWN = [
  '.internal-embed',
  '.markdown-embed',
  '.copy-code-button',
  '.frontmatter',
  '.metadata-container',
  '.footnote-backref',
  '.collapse-indicator',
  '.callout-fold',
  'button',
  'input',
  'textarea',
  'select',
  'style',
  'script',
  '.mn-ignore',
];
const NOT_OWN_SEL = NOT_OWN.join(', ');

/** Inside these, text is not the block's own: never counted (a formula's drawing is one; see Formula). */
export const EXCLUDE = [...NOT_OWN, '.math', 'mjx-container'].join(', ');

/** A formula drawn in a block: no part of its text, it sits between two of its characters. */
export interface Formula {
  el: Element;
  /** Where it sits in `text`: right before text[at] (text.length: at the end). */
  at: number;
  /** Where it sits in `raw`. */
  rawAt: number;
  /** Its source, as typed between the dollars ('' when it can't be read). */
  tex: string;
  /** A `$$…$$` one. */
  display: boolean;
  /** Spaces were typed right before / after it (the text keeps one space, or none at the block's edge). */
  space: { before: boolean; after: boolean };
}

export interface BlockText {
  el: Element;
  /** The block's own text nodes, in order, and where each starts in `raw`. */
  nodes: Text[];
  starts: number[];
  /** The nodes' text, joined. */
  raw: string;
  /** `raw` with whitespace runs as one space, trimmed: what anchors are written in. */
  text: string;
  /** text index → raw index (text.length + 1 entries; the last is the end of the last character). */
  toRaw: number[];
  /** raw index → text index (raw.length + 1 entries; skipped whitespace maps to the next character). */
  toText: number[];
  /** Its formulas, in reading order. */
  maths: Formula[];
}

const WS = /\s/;

export function readBlock(el: Element): BlockText {
  const doc = el.ownerDocument;
  const nodes: Text[] = [];
  const starts: number[] = [];
  let raw = '';
  const walker = doc.createTreeWalker(el, 4 /* NodeFilter.SHOW_TEXT */, {
    acceptNode: (n) => {
      const parent = n.parentElement;
      if (parent && parent !== el && parent.closest(EXCLUDE) && el.contains(parent.closest(EXCLUDE))) return 2; // REJECT
      if (parent === el && el.matches(EXCLUDE)) return 2;
      return 1; // ACCEPT
    },
  });
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const t = n as Text;
    nodes.push(t);
    starts.push(raw.length);
    raw += t.data;
  }
  let text = '';
  const toRaw: number[] = [];
  const toText: number[] = new Array(raw.length + 1);
  let lastEnd = 0;
  for (let i = 0; i < raw.length; i++) {
    const ws = WS.test(raw[i]);
    if (ws && (text.length === 0 || text[text.length - 1] === ' ')) {
      toText[i] = text.length;
      continue;
    }
    toText[i] = text.length;
    toRaw.push(i);
    text += ws ? ' ' : raw[i];
    if (!ws) lastEnd = i + 1;
  }
  if (text.endsWith(' ')) {
    text = text.slice(0, -1);
    toRaw.pop();
  }
  for (let i = 0; i <= raw.length; i++) if (toText[i] === undefined || toText[i] > text.length) toText[i] = text.length;
  toRaw.push(lastEnd);
  const maths: Formula[] = [];
  for (const f of Array.from(el.querySelectorAll('.math'))) {
    const outer = f.parentElement?.closest('.math');
    if (outer && el.contains(outer)) continue; // one inside another is the other's
    const other = f.parentElement?.closest(NOT_OWN_SEL);
    if (other && el.contains(other)) continue; // in an embedded note, say: not this block's
    const rawAt = rawBefore(nodes, starts, f);
    maths.push({
      el: f,
      at: toText[rawAt],
      rawAt,
      tex: texOf(f),
      display: f.classList.contains('math-block') || !!f.querySelector('mjx-container[display="true"]'),
      space: { before: rawAt > 0 && WS.test(raw[rawAt - 1]), after: rawAt < raw.length && WS.test(raw[rawAt]) },
    });
  }
  return { el, nodes, starts, raw, text, toRaw, toText, maths };
}

/** How much of the block's raw text comes before `el` (its nodes are in reading order). */
function rawBefore(nodes: readonly Text[], starts: readonly number[], el: Element): number {
  let lo = 0;
  let hi = nodes.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (el.compareDocumentPosition(nodes[mid]) & 2 /* Node.DOCUMENT_POSITION_PRECEDING */) lo = mid + 1;
    else hi = mid;
  }
  return lo === 0 ? 0 : starts[lo - 1] + nodes[lo - 1].length;
}

/**
 * A formula's source: MathJax keeps it on its drawing (`data-latex`); one not drawn yet holds it as its
 * text. A drawing without it gives '' (its text is MathJax's glyphs, not the source).
 */
function texOf(f: Element): string {
  const latex = f.querySelector('mjx-math[data-latex]')?.getAttribute('data-latex');
  if (latex !== null && latex !== undefined) return latex.trim();
  if (f.querySelector('mjx-container')) return '';
  return (f.textContent ?? '').trim();
}

/** The raw offset of a DOM point (a range boundary) in the block: text before it, own text only. */
export function pointToRaw(b: BlockText, node: Node, offset: number): number {
  const i = b.nodes.indexOf(node as Text);
  if (i >= 0) return b.starts[i] + Math.min(offset, (node as Text).length);
  const at = (node.ownerDocument ?? b.el.ownerDocument).createRange();
  at.setStart(node, offset);
  let raw = 0;
  for (let k = 0; k < b.nodes.length; k++) {
    const t = b.nodes[k];
    if (at.comparePoint(t, t.length) <= 0) raw = b.starts[k] + t.length;
    else {
      if (at.comparePoint(t, 0) < 0) raw = b.starts[k];
      break;
    }
  }
  return raw;
}

/** The DOM point at a raw offset: in the node holding it (`end`: the node it closes, for range ends). */
function rawToPoint(b: BlockText, raw: number, end: boolean): { node: Text; offset: number } | null {
  if (b.nodes.length === 0) return null;
  for (let k = 0; k < b.nodes.length; k++) {
    const s = b.starts[k];
    const e = s + b.nodes[k].length;
    if (end ? raw > s && raw <= e : raw >= s && raw < e) return { node: b.nodes[k], offset: raw - s };
  }
  const last = b.nodes.length - 1;
  return end ? { node: b.nodes[last], offset: b.nodes[last].length } : { node: b.nodes[0], offset: 0 };
}

/** A DOM range over text [start, end) of the block (text offsets), or null when it holds nothing. */
export function textRange(b: BlockText, start: number, end: number): Range | null {
  if (!(start < end) || end > b.text.length) return null;
  const a = rawToPoint(b, b.toRaw[start], false);
  const z = rawToPoint(b, b.toRaw[end - 1] + 1, true);
  if (!a || !z) return null;
  const r = b.el.ownerDocument.createRange();
  r.setStart(a.node, a.offset);
  r.setEnd(z.node, z.offset);
  return r;
}

/** A span of one block's text (text offsets), and the formulas it takes in (indexes in `maths`). */
export interface Spot {
  block: number;
  start: number;
  end: number;
  /** Only when it takes in formulas; a spot of formulas alone has start === end. */
  math?: number[];
}

/**
 * What of `range` falls in each block, as spots (trimmed of spaces; empty ones left out). A formula the
 * range takes in any of goes in whole, with the text up to it, whether the range starts, ends or lies in
 * it; a range in formulas alone is a spot of those formulas.
 */
export function rangeSpots(range: Range, blocks: readonly BlockText[]): Spot[] {
  const out: Spot[] = [];
  blocks.forEach((b, block) => {
    if (!range.intersectsNode(b.el)) return;
    const startRaw = b.el.contains(range.startContainer) ? pointToRaw(b, range.startContainer, range.startOffset) : 0;
    const endRaw = b.el.contains(range.endContainer) ? pointToRaw(b, range.endContainer, range.endOffset) : b.raw.length;
    let start = b.toText[Math.max(0, Math.min(startRaw, b.raw.length))];
    let end = b.toText[Math.max(0, Math.min(endRaw, b.raw.length))];
    while (start < end && b.text[start] === ' ') start++;
    while (end > start && b.text[end - 1] === ' ') end--;
    const math = b.maths.flatMap((f, i) => (takesIn(range, f.el) ? [i] : []));
    if (math.length) {
      start = Math.min(start, b.maths[math[0]].at);
      end = Math.max(end, b.maths[math[math.length - 1]].at);
      out.push({ block, start, end, math });
    } else if (start < end) out.push({ block, start, end });
  });
  return out;
}

/** The range holds some of the element: it ends after the element starts and starts before it ends. */
function takesIn(range: Range, el: Element): boolean {
  if (!range.intersectsNode(el)) return false;
  const r = el.ownerDocument.createRange();
  r.selectNodeContents(el);
  // 1: START_TO_END (the range's end against the element's start); 3: END_TO_START (its start against the end).
  return range.compareBoundaryPoints(1, r) > 0 && range.compareBoundaryPoints(3, r) < 0;
}

/**
 * The boxes text [start, end) of the block takes on screen, one per line (viewport coordinates). Taken from
 * the text nodes alone: a range's own client rects would also hold the whole box of every element it fully
 * covers (a list item's full width).
 */
export function textRects(b: BlockText, start: number, end: number): DOMRect[] {
  if (!(start < end) || end > b.text.length) return [];
  const rawStart = b.toRaw[start];
  const rawEnd = b.toRaw[end - 1] + 1;
  const doc = b.el.ownerDocument;
  const rects: DOMRect[] = [];
  b.nodes.forEach((node, k) => {
    const s = Math.max(rawStart, b.starts[k]);
    const e = Math.min(rawEnd, b.starts[k] + node.length);
    if (!(s < e) || node.data.slice(s - b.starts[k], e - b.starts[k]).trim() === '') return;
    const r = doc.createRange();
    r.setStart(node, s - b.starts[k]);
    r.setEnd(node, e - b.starts[k]);
    for (const rect of Array.from(r.getClientRects())) if (rect.width > 0.5 && rect.height > 0.5) rects.push(rect);
  });
  return mergeLines(rects);
}

/**
 * The boxes a spot takes on screen: its text's, and each of its formulas' as wide as the formula and as high
 * as the text of its line, so a highlight runs through a formula in one band, its line level with the text's
 * (however tall the formula is). A formula with no text on its line keeps its own height.
 */
export function spotRects(b: BlockText, s: Spot): DOMRect[] {
  const rects = textRects(b, s.start, s.end);
  if (!s.math?.length) return rects;
  for (const i of s.math) {
    const f = b.maths[i];
    if (!f) continue;
    // A `$$…$$` one's container is the width of the page: its drawing is the formula.
    const box = (f.el.querySelector(f.display ? 'mjx-math' : 'mjx-container') ?? f.el).getBoundingClientRect();
    if (!(box.width > 0.5 && box.height > 0.5)) continue;
    const line = lineAt(b, f.rawAt, box);
    rects.push(line ? new DOMRect(box.left, line.top, box.width, line.height) : new DOMRect(box.left, box.top, box.width, box.height));
  }
  return mergeLines(rects);
}

/** The box of a character next to raw offset `at` on the same line as `box` (the one before, else after). */
function lineAt(b: BlockText, at: number, box: DOMRect): DOMRect | null {
  const doc = b.el.ownerDocument;
  for (const i of [at - 1, at, at - 2, at + 1]) {
    if (i < 0 || i >= b.raw.length) continue;
    const k = b.starts.findIndex((s, j) => i >= s && i < s + b.nodes[j].length);
    if (k < 0) continue;
    const r = doc.createRange();
    r.setStart(b.nodes[k], i - b.starts[k]);
    r.setEnd(b.nodes[k], i - b.starts[k] + 1);
    // On its line: the character's middle is within the formula's height.
    const rect = Array.from(r.getClientRects()).find((x) => x.height > 0.5 && box.top <= x.top + x.height / 2 && x.top + x.height / 2 <= box.bottom);
    if (rect) return rect;
  }
  return null;
}

/** Boxes on one line that touch or overlap, joined; in reading order. */
export function mergeLines(rects: readonly DOMRect[]): DOMRect[] {
  const sorted = [...rects].sort((a, b) => a.top - b.top || a.left - b.left);
  const out: DOMRect[] = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    const sameLine = last && Math.abs(last.top + last.height / 2 - (r.top + r.height / 2)) < Math.min(last.height, r.height) / 2;
    if (last && sameLine && r.left <= last.right + 2) {
      const left = Math.min(last.left, r.left);
      const top = Math.min(last.top, r.top);
      out[out.length - 1] = new DOMRect(left, top, Math.max(last.right, r.right) - left, Math.max(last.bottom, r.bottom) - top);
    } else out.push(new DOMRect(r.left, r.top, r.width, r.height));
  }
  return out;
}
