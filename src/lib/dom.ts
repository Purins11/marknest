// Marknest's own. Nodes of any window. A popout window has its own Node, Element and the like, so `instanceof` is
// false for its nodes, and the global `document` and `window` are the main window's. Obsidian gives every node
// `instanceOf`, `doc` and `win` for this; these helpers use them where a value may be no node at all (an event's
// target can be a window).

/** `t` when it is a node, of whichever window; else null. */
export function asNode(t: EventTarget | null | undefined): Node | null {
  return t !== null && t !== undefined && typeof (t as { nodeType?: unknown }).nodeType === 'number' ? (t as Node) : null;
}

/** `t` when it is an element, of whichever window; else null. */
export function asElement(t: EventTarget | null | undefined): Element | null {
  const n = asNode(t);
  return n?.instanceOf(Element) ? n : null;
}

/** `t` when it is an HTML element, of whichever window; else null. */
export function asHTMLElement(t: EventTarget | null | undefined): HTMLElement | null {
  const n = asNode(t);
  return n?.instanceOf(HTMLElement) ? n : null;
}
