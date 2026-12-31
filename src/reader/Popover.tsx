// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), src/features/reader/SelectionPopover.tsx.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
import { asElement } from '../lib/dom';
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { coarsePointer, FLOAT_INSET, fixedOrigin, floatBounds, placeOver, TOUCH_HANDLE_GAP } from '../lib/floating';
import { isEditable, modChord, modHint, shortcutKey } from '../lib/keys';
import { localDate, localDateTime } from '../lib/dates';
import { MathText } from '../lib/MathText';
import { COLORS, type Color } from '../store/types';

/** An existing highlight's `made`: when its note is dated (Settings → Show dates), the highlight's createdAt. */
export type PopoverMode = { kind: 'new' } | { kind: 'existing'; color: Color; note: string | null; made?: string | null };

export interface PopoverProps {
  rect: DOMRect;
  mode: PopoverMode;
  /** The reading view: bare keys (1–5, Esc) count when focus is there or nowhere in particular. */
  root: HTMLElement;
  onColor: (c: Color) => void;
  /** Stage 2. None: no Note button, and N is free. */
  onNote?: (text: string) => void;
  /** Stage 2. None: no Thought button, and T is free. */
  onThought?: () => void;
  /** Stage 3. None: no Translate button, and L is free. */
  onTranslate?: () => void;
  onCopy: () => void;
  onDelete: () => void;
  onClose: () => void;
}

const GAP = 8;

export function Popover({ rect, mode, root, onColor, onNote, onThought, onTranslate, onCopy, onDelete, onClose }: PopoverProps) {
  const existing = mode.kind === 'existing' ? mode : null;
  const isExisting = existing !== null;
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(existing?.note ?? '');

  useEffect(() => {
    if (editing) return;
    const onKey = (e: KeyboardEvent) => {
      if (isEditable(e.target)) return;
      // Copy on a clicked highlight (no live text selection) copies its text. With a live selection,
      // the native copy handles it.
      const copyChord = modChord(e) && e.key.toLowerCase() === 'c';
      if (isExisting && !e.repeat && copyChord && !activeWindow.getSelection()?.toString()) {
        e.preventDefault();
        onCopy();
        return;
      }
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = asElement(e.target);
      const inPage = !t || t === t.ownerDocument.body || root.contains(t) || t.closest('.mn-popover') !== null;
      if (!inPage) return;
      const k = shortcutKey(e);
      const i = ['1', '2', '3', '4', '5'].indexOf(k);
      if (i >= 0) {
        e.preventDefault();
        onColor(COLORS[i]);
      } else if ((k === 'n' || k === 'N') && onNote) {
        e.preventDefault();
        setEditing(true);
      } else if ((k === 't' || k === 'T' || k === 'm' || k === 'M') && onThought) {
        // T is the key shown; M still works (as in Readside).
        e.preventDefault();
        onThought();
      } else if ((k === 'l' || k === 'L') && onTranslate) {
        e.preventDefault();
        onTranslate();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [editing, isExisting, root, onColor, onNote, onThought, onTranslate, onCopy, onClose]);

  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number; below: boolean } | null>(null);

  // Measure after mount (and whenever the content changes size), then place: above the selection if it
  // fits, otherwise below; always inside the reading view (in Obsidian it is one pane among others).
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // No wider than the reading view (on a phone the window's width is not the pane's): the row wraps.
    const bounds = floatBounds(el);
    el.style.maxWidth = `${Math.max(0, bounds.right - bounds.left - 2 * FLOAT_INSET)}px`;
    // Layout size: getBoundingClientRect is scaled by the entry animation's transform.
    const width = el.offsetWidth;
    const height = el.offsetHeight;
    // On touch screens the system's selection menu sits above the selection: go below, past the handles.
    const touch = coarsePointer(el);
    const placed = placeOver(rect, { width, height }, bounds, touch ? TOUCH_HANDLE_GAP : GAP, undefined, touch);
    // A fixed box is placed from its containing block's corner, which in Obsidian is the leaf
    // (contain: strict), not the viewport.
    const origin = fixedOrigin(el);
    const top = placed.top - origin.y;
    const left = placed.left - origin.x;
    const below = placed.below;
    setPos((p) => (p && p.top === top && p.left === left && p.below === below ? p : { top, left, below }));
  }, [rect, editing, existing?.note]);

  const style: CSSProperties = pos
    ? { position: 'fixed', top: pos.top, left: pos.left }
    : { position: 'fixed', top: rect.bottom + GAP, left: rect.left, visibility: 'hidden' };

  return (
    <div
      ref={ref}
      className={pos?.below ? 'mn-popover below' : 'mn-popover'}
      style={style}
      role="dialog"
      aria-label="Highlight actions"
      // keep the text selection alive when clicking buttons
      onMouseDown={(e) => {
        if (!asElement(e.target)?.instanceOf(HTMLTextAreaElement)) e.preventDefault();
      }}
    >
      {editing && onNote ? (
        <>
          <textarea
            autoFocus
            aria-label="Note"
            aria-describedby="mn-popover-note-hint"
            value={text}
            placeholder="Add a note"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                onNote(text);
              } else if (e.key === 'Escape') {
                e.preventDefault();
                onClose();
              }
            }}
          />
          <p id="mn-popover-note-hint" className="mn-popover-hint">
            Enter to save · Shift+Enter for a new line · Esc to cancel
          </p>
        </>
      ) : (
        <div className="mn-popover-row">
          <span className="mn-dot-wrap">
            {COLORS.map((c, i) => (
              <button
                key={c}
                type="button"
                className={`mn-dot mn-dot-${c}`}
                aria-label={`Highlight ${c} (${i + 1})`}
                aria-keyshortcuts={String(i + 1)}
                aria-pressed={existing ? existing.color === c : undefined}
                onClick={() => onColor(c)}
              />
            ))}
          </span>
          <span className="mn-key-hint mn-popover-keys" aria-hidden="true">
            1–5
          </span>
          <span className="mn-popover-sep" aria-hidden="true" />
          {onNote && (
            <button type="button" className="mn-popover-btn" aria-keyshortcuts="N" onClick={() => setEditing(true)}>
              {existing?.note ? 'Edit Note' : 'Note'}
              <span className="mn-key-hint" aria-hidden="true">N</span>
            </button>
          )}
          {onThought && (
            <button type="button" className="mn-popover-btn" aria-keyshortcuts="T" onClick={onThought}>
              Thought
              <span className="mn-key-hint" aria-hidden="true">T</span>
            </button>
          )}
          {onTranslate && (
            <button type="button" className="mn-popover-btn" aria-keyshortcuts="L" onClick={onTranslate}>
              Translate
              <span className="mn-key-hint" aria-hidden="true">L</span>
            </button>
          )}
          <button type="button" className="mn-popover-btn" onClick={onCopy}>
            Copy
            <span className="mn-key-hint" aria-hidden="true">{modHint('C')}</span>
          </button>
          {existing && (
            <>
              <span className="mn-popover-sep" aria-hidden="true" />
              <button type="button" className="mn-popover-btn danger" onClick={onDelete}>
                Delete
              </button>
            </>
          )}
        </div>
      )}
      {!editing && existing?.note && <p className="mn-popover-note">
          <MathText text={existing.note} />
        </p>}
      {!editing && existing?.note && localDate(existing.made) && (
        <p className="mn-popover-date">
          <time dateTime={existing.made!} title={localDateTime(existing.made) ?? undefined}>
            {localDate(existing.made)}
          </time>
        </p>
      )}
    </div>
  );
}
