// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: src/features/reader/textBox/TextBoxLayer.tsx (BoxText and Formula).
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: shared by notes and books (a Note, a highlight's words); takes its parts as they are, so a
// highlight's formulas (kept apart from its words) need no `$` in the text; a formula MathJax can't read (an
// error mark in the drawing) stays as typed.
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { obsidianMath } from '../books/math';
import { textParts, type TextPart } from '../books/lib/textBoxes';

/** What draws a formula: Obsidian's MathJax, or a test's stand-in. */
export interface MathDraw {
  render(source: string, display: boolean): Promise<HTMLElement>;
}

/** Text as typed, its `$…$` and `$$…$$` formulas drawn (a Note: what is stored stays as typed). */
export function MathText({ text, math = obsidianMath }: { text: string; math?: MathDraw }) {
  const parts = useMemo(() => textParts(text), [text]);
  return <MathParts parts={parts} math={math} />;
}

/**
 * Parts as shown: text as it is, formulas drawn (each as typed until it is drawn, and for good if it can't
 * be). A drawn `$$…$$` is a line of its own: the line breaks typed around it go with it, so it leaves no
 * empty line (and come back if it stays as typed).
 */
export function MathParts({ parts, math = obsidianMath }: { parts: readonly TextPart[]; math?: MathDraw }) {
  if (!parts.some((p) => p.kind === 'math')) return <>{parts.map((p) => (p.kind === 'text' ? p.text : p.raw)).join('')}</>;
  const isDisplay = (i: number) => {
    const p = parts[i];
    return p?.kind === 'math' && p.display;
  };
  const breakBefore = (i: number) => {
    const p = parts[i - 1];
    return isDisplay(i) && p?.kind === 'text' && p.text.endsWith('\n');
  };
  const breakAfter = (i: number) => {
    const p = parts[i + 1];
    return isDisplay(i) && p?.kind === 'text' && p.text.startsWith('\n');
  };
  return (
    <>
      {parts.map((part, i) => {
        if (part.kind === 'math') {
          const before = breakBefore(i) ? '\n' : '';
          const after = breakAfter(i) ? '\n' : '';
          return <Formula key={`${i}:${part.raw}`} source={part.source} display={part.display} raw={`${before}${part.raw}${after}`} math={math} />;
        }
        let shown = part.text;
        if (breakAfter(i - 1)) shown = shown.slice(1);
        if (breakBefore(i + 1)) shown = shown.slice(0, -1);
        return <Fragment key={i}>{shown}</Fragment>;
      })}
    </>
  );
}

/** MathJax draws a formula it can't read with an error mark in it, instead of failing. */
const hasError = (el: HTMLElement) => el.matches('mjx-merror, [data-mjx-error]') || !!el.querySelector('mjx-merror, [data-mjx-error]');

/** A formula: as typed (`raw`) until it is drawn, and for good if it can't be. */
function Formula({ source, display, raw, math }: { source: string; display: boolean; raw: string; math: MathDraw }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [drawn, setDrawn] = useState<HTMLElement | null>(null);
  useEffect(() => {
    let alive = true;
    math.render(source, display).then(
      (el) => alive && !hasError(el) && setDrawn(el),
      () => {}, // stays as typed
    );
    return () => {
      alive = false;
    };
  }, [source, display, math]);
  // React keeps no children here once it is drawn: the drawing is the span's only child.
  useLayoutEffect(() => {
    if (drawn) ref.current?.replaceChildren(drawn);
  }, [drawn]);
  return (
    <span ref={ref} className={`mn-math${display ? ' is-display' : ''}${drawn ? ' is-drawn' : ''}`}>
      {drawn ? null : raw}
    </span>
  );
}
