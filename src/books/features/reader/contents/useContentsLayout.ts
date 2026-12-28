// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: src/features/reader/contents/useContentsLayout.ts.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: import paths, and the keys it keeps in localStorage (Marknest’s, src/names.ts).
import { STORAGE } from '../../../../names';
import { usePanelLayout } from '../../panels/usePanelLayout';

export const CONTENTS_MIN = 200;
export const CONTENTS_MAX = 480;
export const CONTENTS_DEFAULT = 260;

const LAYOUT = {
  openKey: STORAGE.contentsOpen,
  widthKey: STORAGE.contentsWidth,
  min: CONTENTS_MIN,
  max: CONTENTS_MAX,
  defaultWidth: CONTENTS_DEFAULT,
};

/** Contents sidebar open state and width, remembered per device (like the notebook). */
export function useContentsLayout() {
  return usePanelLayout(LAYOUT);
}
