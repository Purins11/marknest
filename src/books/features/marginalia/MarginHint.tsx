// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: src/features/marginalia/MarginHint.tsx.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: import paths, and the key it keeps (Marknest’s, src/names.ts), in Obsidian's storage for
// this vault on this device (lib/deviceStorage.ts).
import { useCallback, useEffect, useId, useState, type CSSProperties } from 'react';
import { STORAGE } from '../../../names';
import { readDevice, writeDevice } from '../../lib/deviceStorage';
import { coarsePointer } from '../../lib/floating';
import { isMacPlatform, keyText } from '../../lib/keys';

/** Per device: once dismissed, the first-run hint never shows again. */
export const HINT_DISMISSED_KEY = STORAGE.hintDismissed;

/** The hint's first sentence, the same everywhere. */
export const HINT_TEXT = "Hover the page's right edge and click + to add a thought here.";
/** Its second: the shortcut, ⌘⇧M on macOS and Ctrl+Shift+M elsewhere (keyText). */
export const HINT_KEYS = '⌘⇧M adds one at the reading line.';
/** On a touch screen there is no hover and no keyboard: tapping the margin, and the toolbar's +. */
export const HINT_TEXT_TOUCH = 'Tap in the margin beside a line to add a thought there.';
export const HINT_KEYS_TOUCH = 'The + in the toolbar adds one at the reading line.';

// Storage can be missing or throw (private mode, cleared site data): then the hint is dismissed for this session only.
function readDismissed(): boolean {
  return readDevice(HINT_DISMISSED_KEY) === '1';
}
function writeDismissed(): void {
  // Not remembered when the storage refuses: the hint stays hidden until the reader reopens.
  writeDevice(HINT_DISMISSED_KEY, '1');
}

/** Mounted hints, told when the hint is retired elsewhere (the first thought made in the reader). */
const retired = new Set<() => void>();

/** Dismisses the hint for good on this device: "Got it", or the first thought made. */
export function retireHint(): void {
  writeDismissed();
  for (const l of [...retired]) l();
}

/** Whether the first-run hint was dismissed on this device, and the way to dismiss it. */
export function useHintDismissed(): [boolean, () => void] {
  const [dismissed, setDismissed] = useState(readDismissed);
  useEffect(() => {
    const l = () => setDismissed(true);
    retired.add(l);
    return () => void retired.delete(l);
  }, []);
  const dismiss = useCallback(() => {
    retireHint();
    setDismissed(true);
  }, []);
  return [dismissed, dismiss];
}

/** A quiet first-run hint at the top of the empty margin: how to add a thought, and "Got it". */
export function MarginHint({
  style,
  onDismiss,
  mac = isMacPlatform(),
  touch = coarsePointer(null),
}: {
  style: CSSProperties;
  onDismiss: () => void;
  mac?: boolean;
  touch?: boolean;
}) {
  const textId = useId();
  return (
    <div className="margin-hint" role="note" style={style}>
      <p className="margin-hint-text" id={textId}>
        {touch ? `${HINT_TEXT_TOUCH} ${HINT_KEYS_TOUCH}` : `${HINT_TEXT} ${keyText(HINT_KEYS, mac)}`}
      </p>
      <button type="button" className="margin-hint-dismiss" aria-describedby={textId} onClick={onDismiss}>
        Got it
      </button>
    </div>
  );
}
