// The `obsidian` package is types only: a test that imports it gets this.
export class Notice {
  constructor(public message: string) {}
}

/** No test reaches the internet: Obsidian's requestUrl always fails here (tests pass a fake instead). */
export async function requestUrl(): Promise<never> {
  throw new Error('No network in tests');
}

export function getLanguage(): string {
  return 'en';
}

// The settings tab's parts, enough to import it (the tab itself is tried in Obsidian).
export class PluginSettingTab {}
export class Setting {}
export class SecretComponent {}

/** Windows, as jsdom was taken to be before: Ctrl chords. */
export const Platform = { isMacOS: false, isIosApp: false, isMobile: false, isDesktop: true };

/**
 * Obsidian's MathJax, as tests see it (as in the books' mock): a formula is a `.math` element holding its
 * source. A source with `\bad` in it is drawn with MathJax's error mark, as a formula MathJax can't read is.
 */
export async function loadMathJax(): Promise<void> {}
export function renderMath(source: string, display: boolean): HTMLElement {
  const el = document.createElement(display ? 'div' : 'span');
  el.className = display ? 'math math-block' : 'math math-inline';
  el.textContent = source;
  if (source.includes('\\bad')) el.appendChild(document.createElement('mjx-merror'));
  return el;
}
export async function finishRenderMath(): Promise<void> {}
