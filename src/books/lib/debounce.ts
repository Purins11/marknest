// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: src/lib/debounce.ts.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: Timers are the window's (window.setTimeout and the like).
export type Debounced<A extends unknown[]> = ((...a: A) => void) & {
  /** Run a pending call now (if any) and clear the timer. */
  flush: () => void;
  /** Drop a pending call without running it. */
  cancel: () => void;
};

export function debounce<A extends unknown[]>(fn: (...a: A) => void, ms: number): Debounced<A> {
  let t: number | undefined;
  let pending: A | undefined;
  const d = ((...a: A) => {
    if (t !== undefined) window.clearTimeout(t);
    pending = a;
    t = window.setTimeout(() => {
      t = undefined;
      pending = undefined;
      fn(...a);
    }, ms);
  }) as Debounced<A>;
  d.cancel = () => {
    if (t !== undefined) window.clearTimeout(t);
    t = undefined;
    pending = undefined;
  };
  d.flush = () => {
    if (t === undefined || pending === undefined) return;
    const a = pending;
    d.cancel();
    fn(...a);
  };
  return d;
}
