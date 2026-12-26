// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), src/lib/keys.ts.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.

/** Typing targets keep their own keys. */
export const isEditable = (t: EventTarget | null): boolean =>
  t instanceof Element && t.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])') !== null;

/**
 * The key a bare letter or digit shortcut reads (T, N, 1–5): `e.key` when it is ASCII (the layout's own
 * letter, wherever it sits: Dvorak, AZERTY), otherwise the physical QWERTY key from `e.code`, so a
 * Japanese or Ukrainian layout's key on the T position is "t" and AZERTY's "é" on the 2 key is "2".
 */
export function shortcutKey(e: Pick<KeyboardEvent, 'key' | 'code'>): string {
  if (!/[^\x00-\x7f]/.test(e.key)) return e.key;
  const m = /^(?:Key([A-Z])|Digit([0-9]))$/.exec(e.code ?? '');
  if (!m) return e.key;
  return m[1] ? m[1].toLowerCase() : m[2];
}

/** macOS uses ⌘ for copy and undo; everything else Ctrl. */
export const isMac = (): boolean => typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

/** The platform's command key is held (⌘ on macOS, Ctrl elsewhere), and no other modifier. */
export function modChord(e: Pick<KeyboardEvent, 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>): boolean {
  const mod = isMac() ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
  return mod && !e.altKey && !e.shiftKey;
}

/** How the command key is written in hints: ⌘C on macOS, Ctrl+C elsewhere. */
export const modHint = (key: string): string => (isMac() ? `⌘${key}` : `Ctrl+${key}`);
