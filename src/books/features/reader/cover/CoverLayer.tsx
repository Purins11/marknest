/**
 * Covers on PDF pages (Marknest): areas of a page drawn to be hidden in practice mode. Each renders into its page's
 * layer (the renderer's textBoxLayer, under the text boxes), in page percentages, so it moves and scales with the
 * page and stays over the same print at any zoom.
 *
 * Out of practice a cover is a faint dashed frame: the page under it reads, selects and highlights as ever. Only its
 * small numbered label takes the pointer: a click (or Enter) selects the cover, and then it can be moved (its grip,
 * or the arrow keys), resized (its corner) or deleted (its bar, or Delete). Esc, or a click elsewhere, lets it go.
 *
 * In practice mode a cover is painted over, opaque, with its number; a tap (or Enter) shows what is under it and
 * another covers it again. Nothing in it can be moved, resized or deleted meanwhile.
 *
 * Its name is its number ("Cover 3"): nothing of the page under it is read, named or kept.
 */
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { asNode } from '../../../../lib/dom';
import { coverName, resizedCover } from '../../../lib/covers';
import { movedBox, sameBox } from '../../../lib/textBoxes';
import type { Mask, PdfBox } from '../../../model/types';
import './cover.css';

export interface CoverLayerProps {
  /** The layer over a page; null for a page it doesn't have (or before the book is open). */
  layer: (page: number) => HTMLElement | null;
  covers: readonly Mask[];
  /** Each cover's number, in reading order with the text boxes (lib/practice.ts answerNumbers). */
  numbers: ReadonlyMap<string, number>;
  /** Practice mode: which covers show what is under them, and what turns one. Null: out of practice. */
  practice: { revealed: ReadonlySet<string>; onToggle: (id: string) => void } | null;
  /** A cover moved or resized: its new box. Rejects if it couldn't be saved (it goes back). */
  onPlace: (m: Mask, box: PdfBox) => Promise<unknown>;
  onDelete: (m: Mask) => void;
}

const pct = (v: number) => `${v * 100}%`;

export function CoverLayer({ layer, covers, numbers, practice, onPlace, onDelete }: CoverLayerProps) {
  const [selected, setSelected] = useState<string | null>(null);
  // Practice mode lets go of the cover chosen before it.
  useEffect(() => {
    if (practice) setSelected(null);
  }, [practice]);

  const byPage = new Map<number, ReactNode[]>();
  for (const m of covers) {
    const n = numbers.get(m.id) ?? 0;
    const node = practice ? (
      <PracticeCover key={m.id} cover={m} number={n} revealed={practice.revealed.has(m.id)} onToggle={() => practice.onToggle(m.id)} />
    ) : (
      <Cover
        key={m.id}
        cover={m}
        number={n}
        selected={selected === m.id}
        onSelect={(on) => setSelected((s) => (on ? m.id : s === m.id ? null : s))}
        onPlace={(box) => onPlace(m, box)}
        onDelete={() => {
          setSelected((s) => (s === m.id ? null : s));
          onDelete(m);
        }}
      />
    );
    byPage.set(m.page, [...(byPage.get(m.page) ?? []), node]);
  }
  return (
    <>
      {[...byPage].map(([page, nodes]) => {
        const el = layer(page);
        return el ? createPortal(nodes, el, `cover-p${page}`) : null;
      })}
    </>
  );
}

/** One arrow-key press moves or resizes a cover by this much of the page; with Shift, by the second. */
const NUDGE = 0.005;
const NUDGE_BIG = 0.05;
const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

function Cover({
  cover,
  number,
  selected,
  onSelect,
  onPlace,
  onDelete,
}: {
  cover: Mask;
  number: number;
  selected: boolean;
  onSelect: (on: boolean) => void;
  onPlace: (box: PdfBox) => Promise<unknown>;
  onDelete: () => void;
}) {
  const box = cover.box;
  // While a move or resize is dragged, and until the saved place comes back, the cover shows it here.
  const [preview, setPreview] = useState<PdfBox | null>(null);
  useEffect(() => setPreview(null), [box.x, box.y, box.w, box.h]);
  const shown = preview ?? box;
  const root = useRef<HTMLDivElement>(null);
  const name = coverName(number);

  const place = (b: PdfBox) => {
    if (sameBox(b, shown)) return;
    setPreview(b);
    onPlace(b).catch(() => setPreview(null));
  };

  /** A drag on the grip (move) or the corner (resize), in the page's fractions; saved when it ends. */
  const drag = (e: ReactPointerEvent<HTMLElement>, kind: 'move' | 'resize') => {
    if (e.button !== 0 || !e.isPrimary) return;
    // The label keeps its focus (the cover stays chosen); the page neither selects nor scrolls.
    e.preventDefault();
    e.stopPropagation();
    const r = root.current?.parentElement?.getBoundingClientRect();
    if (!r || r.width <= 0 || r.height <= 0) return;
    const handle = e.currentTarget;
    const start = shown;
    const { clientX: sx, clientY: sy, pointerId } = e;
    let last = start;
    try {
      handle.setPointerCapture(pointerId);
    } catch {
      // not capturable (a synthetic event): the window still hears the moves
    }
    const win = handle.ownerDocument.defaultView ?? window;
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      const dx = (ev.clientX - sx) / r.width;
      const dy = (ev.clientY - sy) / r.height;
      last = kind === 'move' ? movedBox(start, dx, dy) : resizedCover(start, dx, dy);
      setPreview(last);
    };
    const stop = (ev: PointerEvent, keep: boolean) => {
      if (ev.pointerId !== pointerId) return;
      win.removeEventListener('pointermove', move);
      win.removeEventListener('pointerup', up);
      win.removeEventListener('pointercancel', cancel);
      if (keep && !sameBox(last, start)) onPlace(last).catch(() => setPreview(null));
      else setPreview(null);
    };
    const up = (ev: PointerEvent) => stop(ev, true);
    const cancel = (ev: PointerEvent) => stop(ev, false);
    win.addEventListener('pointermove', move);
    win.addEventListener('pointerup', up);
    win.addEventListener('pointercancel', cancel);
  };

  const nudge = (e: ReactKeyboardEvent, kind: 'move' | 'resize') => {
    const dir = ARROWS[e.key];
    if (!dir || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    e.stopPropagation();
    const step = e.shiftKey ? NUDGE_BIG : NUDGE;
    place(kind === 'move' ? movedBox(shown, dir[0] * step, dir[1] * step) : resizedCover(shown, dir[0] * step, dir[1] * step));
  };

  const keepFocus = (e: ReactPointerEvent) => e.preventDefault();
  const barBelow = shown.y < 0.06;
  return (
    <div
      ref={root}
      className={`pdf-cover${selected ? ' is-selected' : ''}${preview ? ' is-moving' : ''}`}
      style={{ left: pct(shown.x), top: pct(shown.y), width: pct(shown.w), height: pct(shown.h) }}
      onBlur={(e) => {
        if (!selected) return;
        // Focus moving within the cover (its label, its tools) keeps it chosen.
        if (root.current?.contains(asNode(e.relatedTarget))) return;
        // The window lost focus (another app): it stays chosen.
        if (!e.currentTarget.ownerDocument.hasFocus()) return;
        onSelect(false);
      }}
      onKeyDown={(e) => {
        if (!selected || e.nativeEvent.isComposing) return;
        if (e.key === 'Escape') {
          // Esc is the cover's: the reader's own Esc waits.
          e.preventDefault();
          e.stopPropagation();
          onSelect(false);
        } else if ((e.key === 'Delete' || e.key === 'Backspace') && !e.altKey && !e.ctrlKey && !e.metaKey) {
          e.preventDefault();
          e.stopPropagation();
          onDelete();
        }
      }}
    >
      <button
        type="button"
        className="pdf-cover-label"
        aria-label={name}
        aria-pressed={selected}
        title={selected ? `${name} (drag the dots to move it, the corner to resize it)` : `${name} (click to move, resize or delete it)`}
        onClick={() => onSelect(!selected)}
        onKeyDown={(e) => (selected ? nudge(e, 'move') : undefined)}
      >
        {number}
      </button>
      {selected && (
        <>
          <div className={`pdf-cover-bar${barBelow ? ' is-below' : ''}`} role="toolbar" aria-label={name} onPointerDown={keepFocus}>
            <button type="button" className="pdf-cover-delete" aria-label={`Delete ${name}`} title="Delete (Delete key)" onClick={onDelete}>
              <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                <path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          </div>
          <button
            type="button"
            className="pdf-cover-grip"
            aria-label={`Move ${name}`}
            title="Drag to move (or the arrow keys)"
            onPointerDown={(e) => drag(e, 'move')}
            onKeyDown={(e) => nudge(e, 'move')}
          >
            <svg viewBox="0 0 16 8" width="16" height="8" aria-hidden="true">
              <circle cx="4" cy="2" r="1" />
              <circle cx="8" cy="2" r="1" />
              <circle cx="12" cy="2" r="1" />
              <circle cx="4" cy="6" r="1" />
              <circle cx="8" cy="6" r="1" />
              <circle cx="12" cy="6" r="1" />
            </svg>
          </button>
          <button
            type="button"
            className="pdf-cover-resize"
            aria-label={`Resize ${name}`}
            title="Drag to resize (or the arrow keys)"
            onPointerDown={(e) => drag(e, 'resize')}
            onKeyDown={(e) => nudge(e, 'resize')}
          />
        </>
      )}
    </div>
  );
}

/** A cover in practice mode: painted over with its number, or shown (a frame only); a tap, Enter or Space turns it. */
function PracticeCover({ cover, number, revealed, onToggle }: { cover: Mask; number: number; revealed: boolean; onToggle: () => void }) {
  const { x, y, w, h } = cover.box;
  const name = coverName(number);
  return (
    <div className={`pdf-cover is-practice${revealed ? ' is-revealed' : ' is-covered'}`} style={{ left: pct(x), top: pct(y), width: pct(w), height: pct(h) }}>
      <button
        type="button"
        className="pdf-cover-answer"
        aria-label={revealed ? `${name}, shown` : name}
        title={revealed ? `${name} (click to hide)` : `${name} (click to show)`}
        onClick={onToggle}
      >
        {!revealed && (
          <span className="pdf-cover-number" aria-hidden="true">
            {number}
          </span>
        )}
      </button>
    </div>
  );
}
