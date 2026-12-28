// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: src/features/notebook/useNotebookLayout.ts.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: import paths, and the keys it keeps in localStorage (Marknest’s, src/names.ts).
import { STORAGE } from '../../../names';
import { usePanelLayout } from '../panels/usePanelLayout';

export const MIN_WIDTH = 260;
export const MAX_WIDTH = 640;
export const DEFAULT_WIDTH = 340;

const LAYOUT = {
  openKey: STORAGE.notebookOpen,
  widthKey: STORAGE.notebookWidth,
  min: MIN_WIDTH,
  max: MAX_WIDTH,
  defaultWidth: DEFAULT_WIDTH,
};

/** Notebook open state and width, remembered per device. */
export function useNotebookLayout() {
  return usePanelLayout(LAYOUT);
}
