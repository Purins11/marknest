// Marknest's own. What Obsidian adds to the DOM for popout windows (a node's instanceOf, doc and win;
// activeDocument and activeWindow; an element's setCssStyles) and the global createEl, createDiv and createSpan, as the tests' one jsdom window
// has it. A test run without a DOM (bundle.test.ts)
// gets nothing.
if (typeof Node !== 'undefined' && !('instanceOf' in Node.prototype)) {
  Object.defineProperties(Node.prototype, {
    instanceOf: {
      configurable: true,
      value(this: Node, type: abstract new (...args: never[]) => unknown): boolean {
        return this instanceof type;
      },
    },
    doc: {
      configurable: true,
      get(this: Node): Document {
        return this.ownerDocument ?? (this as Document);
      },
    },
    win: {
      configurable: true,
      get(this: Node): Window {
        return (this.ownerDocument ?? (this as Document)).defaultView ?? window;
      },
    },
  });
}
if (typeof document !== 'undefined') Object.assign(globalThis, { activeDocument: document, activeWindow: window });
// An element's setCssStyles: its inline styles, set by name.
if (typeof HTMLElement !== 'undefined' && !('setCssStyles' in HTMLElement.prototype)) {
  Object.defineProperty(HTMLElement.prototype, 'setCssStyles', {
    configurable: true,
    value(this: HTMLElement, styles: Partial<CSSStyleDeclaration>): void {
      Object.assign(this.style, styles);
    },
  });
}

type ElInfo = { cls?: string | string[]; text?: string; attr?: Record<string, string | number | boolean | null> };
function makeEl<K extends keyof HTMLElementTagNameMap>(tag: K, o?: ElInfo | string): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  const info: ElInfo = typeof o === 'string' ? { cls: o } : (o ?? {});
  if (info.cls) el.className = Array.isArray(info.cls) ? info.cls.join(' ') : info.cls;
  if (info.text !== undefined) el.textContent = info.text;
  for (const [k, v] of Object.entries(info.attr ?? {})) if (v !== null && v !== false) el.setAttribute(k, String(v));
  return el;
}
if (typeof document !== 'undefined' && !('createEl' in globalThis)) {
  Object.assign(globalThis, {
    createEl: makeEl,
    createDiv: (o?: ElInfo | string) => makeEl('div', o),
    createSpan: (o?: ElInfo | string) => makeEl('span', o),
  });
}
