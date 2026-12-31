// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: src/lib/keys.ts.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: a non-ASCII key is told by \p{ASCII}, not a range of control characters; a needless escape is gone; in a popout window its nodes, selection and listeners are that window's (lib/dom.ts).
import { asElement } from '../../lib/dom';
export type ReaderCommand =
  | 'toggleNotebook'
  | 'newThought'
  | 'find'
  | 'toggleContents'
  | 'zoomIn'
  | 'zoomOut'
  | 'zoomFit'
  | 'nextPage'
  | 'prevPage'
  | 'toggleFocus'
  /** → (fork): PDF the next page (a page wider than the view scrolls sideways first); EPUB a screen on. */
  | 'forward'
  /** ← (fork): PDF the page before (sideways first); EPUB a screen back. */
  | 'backward'
  /** ↓ (fork): a little further down. */
  | 'lineDown'
  /** ↑ (fork): a little further up. */
  | 'lineUp'
  /** Practice mode on a PDF's text boxes (Marknest): on or off. No key maps to it; a command runs it. */
  | 'togglePractice'
  /** Practice mode: every answer shown (Marknest). No key maps to it. */
  | 'showAllAnswers'
  /** Practice mode: every answer covered (Marknest). No key maps to it. */
  | 'hideAllAnswers'
  /** Cover mode on a PDF (Marknest): on or off. No key maps to it; a command runs it. */
  | 'toggleCover'
  /** Leaves focus mode. No key maps to it: a host runs it (Obsidian: an Esc pressed outside the reader). */
  | 'leaveFocus';

/** Typing targets keep their own keys. */
export const isEditable = (t: EventTarget | null): boolean =>
  !!asElement(t)?.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])');

let macOverride: boolean | null = null;

/**
 * macOS and iOS/iPadOS, where the reader's chords are ⌘ chords. Everywhere else (Windows, Linux, Android,
 * ChromeOS) Ctrl takes ⌘'s place (fork).
 */
export function isMacPlatform(): boolean {
  if (macOverride !== null) return macOverride;
  if (typeof navigator === 'undefined') return false;
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  return /^(mac|iphone|ipad|ipod|ios)/i.test(nav.userAgentData?.platform || nav.platform || '');
}

/** Tests: play macOS (true) or Windows (false); null is the real platform again. */
export function setMacPlatformForTests(mac: boolean | null): void {
  macOverride = mac;
}

/** The chord key alone of ⌘ and Ctrl (fork): ⌘ on macOS and iOS, Ctrl elsewhere. */
export function modKey(e: Pick<KeyboardEvent, 'metaKey' | 'ctrlKey'>, mac = isMacPlatform()): boolean {
  return mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
}

/** Keys a hint names in words off macOS. */
const KEY_NAMES: Record<string, string> = { '+': 'Plus', '−': 'Minus', '-': 'Minus', '↵': 'Enter' };

/**
 * A text with shortcut hints, as this platform writes them (fork). Hints are written the macOS way
 * (⌘⇧M, ⌘\, ⌥→); off macOS each becomes Ctrl+Shift+M, Ctrl+\, Alt+→.
 */
export function keyText(text: string, mac = isMacPlatform()): string {
  if (mac) return text;
  return text.replace(/([⌘⌥⇧]+)(.)/g, (_, mods: string, key: string) =>
    [mods.includes('⌘') && 'Ctrl', mods.includes('⌥') && 'Alt', mods.includes('⇧') && 'Shift', KEY_NAMES[key] ?? key]
      .filter(Boolean)
      .join('+'),
  );
}

/** An aria-keyshortcuts value for this platform (fork): written with Meta, it says Control off macOS. */
export function ariaKeys(value: string, mac = isMacPlatform()): string {
  return mac ? value : value.replace(/\bMeta\+/g, 'Control+');
}

/** The reader's own text fields (thought editors, search and page fields): ⌘ chords still work there; bare keys never do. */
export const inReaderField = (t: EventTarget | null): boolean =>
  !!asElement(t)?.closest('.thought-editor, [data-reader-field]');

/**
 * Page keys turn PDF pages only when nothing in particular has focus (window, document, body) or focus
 * is in the page area. In the contents list, notebook, search results or any other panel, PageUp/PageDown
 * and ⌥←/⌥→ keep their native meaning (scrolling that panel).
 */
export const inPageArea = (target: EventTarget | null): boolean => {
  const t = asElement(target);
  return (
    !t ||
    t === t.ownerDocument.body ||
    t === t.ownerDocument.documentElement ||
    // An embedding host's root (the Obsidian view) takes focus when the page itself is clicked.
    t.hasAttribute('data-margin-root') ||
    // The margin lives inside the reader host (in the scroller) but is a panel of its own.
    (t.closest('.reader-host') !== null && t.closest('.pdf-margin') === null)
  );
};

/**
 * The key a bare letter or digit shortcut reads (T, N, M, 1–5): `e.key` when it is ASCII (the layout's own
 * letter, wherever it sits: Dvorak, AZERTY), otherwise the physical QWERTY key from `e.code`, so a
 * Ukrainian layout's "е" on the T key is "t" and AZERTY's "é" on the 2 key is "2".
 */
export function shortcutKey(e: Pick<KeyboardEvent, 'key' | 'code'>): string {
  if (!/[^\p{ASCII}]/u.test(e.key)) return e.key;
  const m = /^(?:Key([A-Z])|Digit([0-9]))$/.exec(e.code ?? '');
  if (!m) return e.key;
  return m[1] ? m[1].toLowerCase() : m[2];
}

type KeyLike = Pick<KeyboardEvent, 'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'target'> & {
  isComposing?: boolean;
};

/** The bare arrow keys' commands (fork). */
export const ARROW_COMMANDS: ReadonlySet<ReaderCommand> = new Set<ReaderCommand>(['forward', 'backward', 'lineDown', 'lineUp']);

/**
 * Things in the page area that use the arrow keys themselves (fork): a text box (its grip and corner move and
 * resize it) and any widget a host or book puts there that does (menus, lists, trees, sliders, toolbars).
 */
const ARROW_OWNERS =
  '.pdf-tb, [role="menu"], [role="menubar"], [role="listbox"], [role="tree"], [role="grid"], [role="tablist"], [role="radiogroup"], [role="slider"], [role="toolbar"], [role="dialog"]';

/** ASCII punctuation that is no other reader chord's key. */
const OTHER_PUNCTUATION = /^[!-/:-@[-`{-~]$/;
const CHORD_KEYS = new Set(['.', '\\', '=', '+', '-', '_']);

/**
 * ⌘. (with ⌘ held), conservatively across layouts:
 * - `e.key` "." without Shift: wherever the layout has it (QWERTY, Dvorak, QWERTZ).
 * - `e.key` "." with Shift, on a key other than QWERTY's period: the layout needs Shift to type "."
 *   (French AZERTY: Shift + ";"). On QWERTY, Shift + period is "⌘⇧." and is never taken, even where
 *   macOS reports the unshifted "." under ⌘.
 * - QWERTY's period key without Shift typing other punctuation (AZERTY's ":"): that key's position. Never
 *   a letter or digit (Dvorak's "v" there stays "v"), nor another chord's key (a layout with "-" there
 *   keeps ⌘- as zoom out).
 * - A non-ASCII key falls back to the position, as for the letters.
 */
function isFocusChord(e: Pick<KeyboardEvent, 'key' | 'code' | 'shiftKey'>, ascii: boolean): boolean {
  if (!ascii) return !e.shiftKey && e.code === 'Period';
  if (e.key === '.') return !e.shiftKey || e.code !== 'Period';
  return !e.shiftKey && e.code === 'Period' && OTHER_PUNCTUATION.test(e.key) && !CHORD_KEYS.has(e.key);
}

/** The reader command a keydown asks for (spec §5.1, M3 keyboard rules), or null. */
export function readerCommand(e: KeyLike): ReaderCommand | null {
  // A key typed into an input method (Japanese, while converting) is the input method's.
  if (e.isComposing || e.key === 'Process') return null;
  const editable = isEditable(e.target);
  // ⌘ on macOS, Ctrl on Windows and Linux (fork); the other of the two held is no reader chord.
  const mac = isMacPlatform();
  if (mac ? e.metaKey : e.ctrlKey) {
    if ((mac ? e.ctrlKey : e.metaKey) || e.altKey) return null;
    if (editable && !inReaderField(e.target)) return null;
    const k = e.key.toLowerCase();
    // An ASCII key decides (Dvorak, AZERTY: the key labelled F is ⌘F wherever it sits, and AZERTY's
    // "," on the QWERTY M position is not M). Only a non-ASCII key (e.g. Ukrainian) falls back to the
    // physical QWERTY position.
    const ascii = !/[^\p{ASCII}]/u.test(e.key);
    const is = (letter: string) => (ascii ? k === letter : e.code === `Key${letter.toUpperCase()}`);
    if (!e.shiftKey && (e.key === '\\' || e.code === 'Backslash')) return 'toggleNotebook';
    if (e.shiftKey && is('m')) return 'newThought';
    if (e.shiftKey && is('c')) return 'toggleContents';
    if (!e.shiftKey && is('f')) return 'find';
    // Focus mode: ⌘. (⌘⇧F is Obsidian's "Search in all files", which the view's scope would otherwise swallow).
    if (isFocusChord(e, ascii)) return 'toggleFocus';
    if (e.key === '=' || e.key === '+') return 'zoomIn';
    if (e.key === '-' || e.key === '_') return 'zoomOut';
    // AZERTY types "à" on the 0 key without Shift: a key that isn't a digit falls back to its position.
    if (!e.shiftKey && (e.key === '0' || (!/^[0-9]$/.test(e.key) && e.code === 'Digit0'))) return 'zoomFit';
    return null;
  }
  if (e.metaKey || e.ctrlKey || e.shiftKey || editable || !inPageArea(e.target)) return null;
  if (!e.altKey && e.key === 'PageDown') return 'nextPage';
  if (!e.altKey && e.key === 'PageUp') return 'prevPage';
  if (e.altKey && e.key === 'ArrowRight') return 'nextPage';
  if (e.altKey && e.key === 'ArrowLeft') return 'prevPage';
  // The bare arrows (fork), on the page itself: not on something there that uses them.
  if (e.altKey || !!asElement(e.target)?.closest(ARROW_OWNERS)) return null;
  if (e.key === 'ArrowRight') return 'forward';
  if (e.key === 'ArrowLeft') return 'backward';
  if (e.key === 'ArrowDown') return 'lineDown';
  if (e.key === 'ArrowUp') return 'lineUp';
  return null;
}
