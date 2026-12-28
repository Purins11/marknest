// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: src/features/reader/focus/useFocusMode.ts.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: the key it keeps in localStorage (Marknest’s, src/names.ts).
import { useCallback, useState } from 'react';
import { STORAGE } from '../../../../names';

/** Focus mode's last state, per device. */
export const FOCUS_KEY = STORAGE.focus;

// Storage can be missing or throw (private mode, cleared site data): the state just isn't remembered.
function read(): boolean {
  try {
    return localStorage.getItem(FOCUS_KEY) === 'true';
  } catch {
    return false;
  }
}
function write(on: boolean): void {
  try {
    localStorage.setItem(FOCUS_KEY, String(on));
  } catch {
    // not remembered; nothing else depends on it
  }
}

/** Focus mode on or off, remembered per device (not per book). */
export function useFocusMode() {
  const [focus, setState] = useState(read);
  const setFocus = useCallback((on: boolean) => {
    setState(on);
    write(on);
  }, []);
  return { focus, setFocus };
}
