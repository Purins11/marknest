// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: src/features/notebook/sheetContext.ts.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: nothing.
import { createContext } from 'react';

/** Opens the writing sheet on a thought; null where there is no sheet (no reader around the editor). */
export interface WritingSheetOpener {
  open(thoughtId: string): void;
}

export const WritingSheetContext = createContext<WritingSheetOpener | null>(null);
