// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: obsidian/src/math.ts.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: import paths, and the log name.
import { finishRenderMath, loadMathJax, renderMath } from 'obsidian';
import type { MathHost } from './features/reader/ReaderView';

/**
 * Formulas in PDF text boxes (fork), drawn by Obsidian's own MathJax, as notes draw them. MathJax loads with
 * the first formula; its stylesheet is brought up to date once the formulas drawn together are in.
 */
let finishing = false;
export const obsidianMath: MathHost = {
  render: async (source, display) => {
    await loadMathJax();
    const el = renderMath(source, display);
    if (!finishing) {
      finishing = true;
      queueMicrotask(() => {
        finishing = false;
        void finishRenderMath().catch((e) => console.warn('marknest: could not finish drawing formulas', e));
      });
    }
    return el;
  },
};
