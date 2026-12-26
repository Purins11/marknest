/*
 * The text of a note as it reads, block by block. Obsidian's reading view renders a note as a column of
 * blocks (a paragraph, a list, a heading, a quote…), each its own element. Marknest anchors a highlight in
 * the text of a block: what a reader sees, with whitespace runs read as one space, so the same note gives
 * the same text on every device and theme. Parts of a block that aren't the note's own reading text (an
 * embedded note, a code block's copy button, rendered math) are left out, when highlighting and when
 * painting alike.
 */

/** Inside these, text is not the block's own: never highlighted, never counted. */
export const EXCLUDE = [
  '.internal-embed',
  '.markdown-embed',
  '.copy-code-button',
  '.frontmatter',
  '.metadata-container',
  '.footnote-backref',
  '.math',
  'mjx-container',
  '.collapse-indicator',
  '.callout-fold',
  'button',
  'input',
  'textarea',
  'select',
  'style',
  'script',
  '.mn-ignore',
].join(', ');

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
  return { el, nodes, starts, raw, text, toRaw, toText };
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

/** A span of one block's text (text offsets). */
export interface Spot {
  block: number;
  start: number;
  end: number;
}

/** What of `range` falls in each block, as spots (trimmed of spaces; empty ones left out). */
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
    if (start < end) out.push({ block, start, end });
  });
  return out;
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
