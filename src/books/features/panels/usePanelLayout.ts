// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: src/features/panels/usePanelLayout.ts.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: the layout is kept in Obsidian's storage for this vault on this device (lib/deviceStorage.ts).
import { useCallback, useState } from 'react';
import { readDevice, writeDevice } from '../../lib/deviceStorage';

export interface PanelLayoutOptions {
  openKey: string;
  widthKey: string;
  min: number;
  max: number;
  defaultWidth: number;
}

// Storage can be missing or throw (private mode, cleared site data): the layout just isn't remembered.
const read = readDevice;
const write = writeDevice;

/** A side panel's open state and width, remembered per device. Pass a module-level options object. */
export function usePanelLayout({ openKey, widthKey, min, max, defaultWidth }: PanelLayoutOptions) {
  const clampWidth = useCallback((w: number) => Math.round(Math.min(max, Math.max(min, w))), [min, max]);
  const [open, setOpenState] = useState(() => read(openKey) === 'true');
  const [width, setWidthState] = useState(() => {
    const n = Number(read(widthKey));
    return Number.isFinite(n) && n > 0 ? Math.round(Math.min(max, Math.max(min, n))) : defaultWidth;
  });

  const setOpen = useCallback(
    (v: boolean) => {
      setOpenState(v);
      write(openKey, String(v));
    },
    [openKey],
  );

  const toggle = useCallback(() => {
    setOpenState((o) => {
      write(openKey, String(!o));
      return !o;
    });
  }, [openKey]);

  /** Live width while dragging (`persist = false`); stored on drag end and on key presses. */
  const setWidth = useCallback(
    (w: number, persist = true) => {
      const c = clampWidth(w);
      setWidthState(c);
      if (persist) write(widthKey, String(c));
      return c;
    },
    [clampWidth, widthKey],
  );

  return { open, setOpen, toggle, width, setWidth };
}
