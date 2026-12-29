// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: src/features/reader/focus/useFocusMode.ts.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: the key it keeps (Marknest’s, src/names.ts), in Obsidian's storage for this vault on this
// device (lib/deviceStorage.ts).
import { useCallback, useState } from 'react';
import { STORAGE } from '../../../../names';
import { readDevice, writeDevice } from '../../../lib/deviceStorage';

/** Focus mode's last state, per device. */
export const FOCUS_KEY = STORAGE.focus;

// Storage can be missing or throw (private mode, cleared site data): the state just isn't remembered.
function read(): boolean {
  return readDevice(FOCUS_KEY) === 'true';
}
function write(on: boolean): void {
  writeDevice(FOCUS_KEY, String(on));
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
