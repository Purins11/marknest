// Marknest's own. What Obsidian declares on the DOM for popout windows, an element's setCssStyles, and its global createEl and the like
// (node_modules/obsidian/obsidian.d.ts), for this project, where `obsidian` is the tests' stand-in and its declarations
// are not read. test/domPolyfills.ts provides them.
export {};

declare global {
  interface Node {
    instanceOf<T>(type: { new (): T }): this is T;
    doc: Document;
    win: Window;
  }
  interface HTMLElement {
    setCssStyles(styles: Partial<CSSStyleDeclaration>): void;
  }
  // eslint-disable-next-line no-var -- a global, as Obsidian declares it
  var activeDocument: Document;
  // eslint-disable-next-line no-var -- a global, as Obsidian declares it
  var activeWindow: Window;
  function createEl<K extends keyof HTMLElementTagNameMap>(tag: K, o?: string | { cls?: string | string[]; text?: string }): HTMLElementTagNameMap[K];
  function createDiv(o?: string | { cls?: string | string[]; text?: string }): HTMLDivElement;
  function createSpan(o?: string | { cls?: string | string[]; text?: string }): HTMLSpanElement;
}
