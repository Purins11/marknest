// Marknest's own. What Obsidian adds to the DOM for popout windows (a node's instanceOf, doc and win;
// activeDocument and activeWindow), as the tests' one jsdom window has it. A test run without a DOM (bundle.test.ts)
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
