// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: src/features/reader/SelectionPopover.tsx.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: import paths, a box's Copy image (its text's copy then called Copy text), and Copy quote with link under …; in a popout window its nodes, selection and listeners are that window's (lib/dom.ts); a Note's
// formulas are drawn (lib/MathText.tsx).
import { asElement } from '../../../lib/dom';
import { MathText } from '../../../lib/MathText';
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { coarsePointer, FLOAT_INSET, fixedOrigin, floatBounds, placeOver, TOUCH_HANDLE_GAP } from '../../lib/floating';
import { ariaKeys, inPageArea, isEditable, keyText, modKey, shortcutKey } from '../../lib/keys';
import { COLORS, type Annotation, type BoxAs, type Color } from '../../model/types';

export type PopoverMode = { kind: 'new' } | { kind: 'existing'; annotation: Annotation };

interface Props {
  rect: DOMRect;
  mode: PopoverMode;
  onColor: (c: Color) => void;
  onNote: (text: string) => void;
  onThought: () => void;
  /** Translates the selection (or the highlight's quote). None (no translation host, as on desktop): no button, and L is free. */
  onTranslate?: () => void;
  /** Copies the selection (or the highlight's quote). None (a box with no text in it): no button, and ⌘C is free. */
  onCopy?: () => void;
  /** Marknest: a clicked PDF box: copies its picture. Its text's copy (onCopy, if it has text) is then called Copy text. */
  onCopyImage?: () => void;
  /**
   * Marknest: copies the quote as a blockquote with a link back to it, as the page's right-click menu does: under
   * …, so a phone, whose long-press opens no menu, has it too. None (a box with no text in it): no ….
   */
  onCopyQuote?: () => void;
  onDelete: () => void;
  onClose: () => void;
  /** A clicked PDF box that has text: how it goes into notes, picture or text, and the switch. None: no switch. */
  boxAs?: { value: BoxAs; onChange: (v: BoxAs) => void };
}

const GAP = 8;

export function SelectionPopover({ rect, mode, onColor, onNote, onThought, onTranslate, onCopy, onCopyImage, onCopyQuote, onDelete, onClose, boxAs }: Props) {
  const existing = mode.kind === 'existing' ? mode.annotation : null;
  const isExisting = existing !== null;
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(existing?.note ?? '');
  /** Marknest: the … row is open. */
  const [more, setMore] = useState(false);

  useEffect(() => {
    if (editing) return;
    const onKey = (e: KeyboardEvent) => {
      if (isEditable(e.target)) return;
      // ⌘C (Ctrl+C off macOS) on a clicked highlight (no live text selection) copies its quote; ⌘⇧C (Contents) and other
      // chords on C are not copy. With a live selection, the native copy handles it.
      const copyChord = modKey(e) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'c';
      if (isExisting && onCopy && !e.repeat && copyChord && !activeWindow.getSelection()?.toString()) {
        e.preventDefault();
        onCopy();
        return;
      }
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      // Bare keys belong to the page (or this popover): not to a focused search result, notebook or toolbar button.
      if (!inPageArea(e.target) && !asElement(e.target)?.closest('.popover')) return;
      // A non-Latin layout (Ukrainian) reads the key's QWERTY place.
      const k = shortcutKey(e);
      const i = ['1', '2', '3', '4', '5'].indexOf(k);
      if (i >= 0) {
        e.preventDefault();
        onColor(COLORS[i]);
      } else if (k === 'n' || k === 'N') {
        e.preventDefault();
        setEditing(true);
      } else if (k === 't' || k === 'T' || k === 'm' || k === 'M') {
        // T is the key shown; M (the M3 key) still works.
        e.preventDefault();
        onThought();
      } else if ((k === 'l' || k === 'L') && onTranslate) {
        e.preventDefault();
        onTranslate();
      } else if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [editing, isExisting, onColor, onThought, onTranslate, onCopy, onClose]);

  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number; below: boolean } | null>(null);

  // Measure after mount (and whenever the content changes size), then place: above the selection if it
  // fits, otherwise below; always inside the reader (its root's box within the window: in Obsidian the
  // reader is one pane and clips what overflows it).
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // No wider than the reader (on a phone the window's width is not the reader's): its row wraps instead.
    const bounds = floatBounds(el);
    el.style.maxWidth = `${Math.max(0, bounds.right - bounds.left - 2 * FLOAT_INSET)}px`;
    // Layout size: getBoundingClientRect is scaled by the entry animation's transform.
    const width = el.offsetWidth;
    const height = el.offsetHeight;
    // On touch screens the system's selection menu sits above the selection: go below, past the handles.
    const touch = coarsePointer(el);
    const placed = placeOver(rect, { width, height }, bounds, touch ? TOUCH_HANDLE_GAP : GAP, undefined, touch);
    // placeOver works in viewport coordinates; a fixed box is placed from its containing block's corner,
    // which in Obsidian is the leaf (contain: strict), not the viewport.
    const origin = fixedOrigin(el);
    const top = placed.top - origin.y;
    const left = placed.left - origin.x;
    const below = placed.below;
    setPos((p) => (p && p.top === top && p.left === left && p.below === below ? p : { top, left, below }));
  }, [rect, editing, existing?.note, more]);

  const style: CSSProperties = pos
    ? { position: 'fixed', top: pos.top, left: pos.left }
    : { position: 'fixed', top: rect.bottom + GAP, left: rect.left, visibility: 'hidden' };

  return (
    <div
      ref={ref}
      className={pos?.below ? 'popover below' : 'popover'}
      style={style}
      role="dialog"
      aria-label="Annotation actions"
      // keep the text selection alive when clicking buttons
      onMouseDown={(e) => {
        if (!asElement(e.target)?.instanceOf(HTMLTextAreaElement)) e.preventDefault();
      }}
    >
      {editing ? (
        <>
          <textarea
            autoFocus
            aria-label="Note"
            aria-describedby="popover-note-hint"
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
          <p id="popover-note-hint" className="popover-hint">
            Enter to save · Shift+Enter for a new line · Esc to cancel
          </p>
        </>
      ) : (
        <div className="popover-row">
          <span className="dot-wrap">
            {COLORS.map((c, i) => (
              <button
                key={c}
                type="button"
                className={`dot dot-${c}`}
                aria-label={`Highlight ${c} (${i + 1})`}
                aria-keyshortcuts={String(i + 1)}
                aria-pressed={existing ? existing.color === c : undefined}
                onClick={() => onColor(c)}
              />
            ))}
          </span>
          <span className="key-hint popover-keys" aria-hidden="true">
            1–5
          </span>
          <span className="popover-sep" aria-hidden="true" />
          <button type="button" className="popover-btn" aria-keyshortcuts="N" onClick={() => setEditing(true)}>
            {existing?.note ? 'Edit Note' : 'Note'}
            <span className="key-hint" aria-hidden="true">N</span>
          </button>
          <button type="button" className="popover-btn" aria-keyshortcuts="T" onClick={onThought}>
            Thought
            <span className="key-hint" aria-hidden="true">T</span>
          </button>
          {onTranslate && (
            <button type="button" className="popover-btn" aria-keyshortcuts="L" onClick={onTranslate}>
              Translate
              <span className="key-hint" aria-hidden="true">L</span>
            </button>
          )}
          {onCopyImage && (
            <button type="button" className="popover-btn" onClick={onCopyImage}>
              Copy image
            </button>
          )}
          {onCopy && (
            <button type="button" className="popover-btn" aria-keyshortcuts={ariaKeys('Meta+C')} onClick={onCopy}>
              {onCopyImage ? 'Copy text' : 'Copy'}
              <span className="key-hint" aria-hidden="true">{keyText('⌘C')}</span>
            </button>
          )}
          {onCopyQuote && (
            <button
              type="button"
              className="popover-btn popover-more"
              aria-label="More actions"
              title="More actions"
              aria-expanded={more}
              onClick={() => setMore((m) => !m)}
            >
              …
            </button>
          )}
          {existing && (
            <>
              <span className="popover-sep" aria-hidden="true" />
              <button type="button" className="popover-btn danger" onClick={onDelete}>
                Delete
              </button>
            </>
          )}
        </div>
      )}
      {!editing && more && onCopyQuote && (
        <div className="popover-row popover-more-row" role="group" aria-label="More">
          <button
            type="button"
            className="popover-btn"
            onClick={() => {
              setMore(false);
              onCopyQuote();
            }}
          >
            Copy quote with link
          </button>
        </div>
      )}
      {!editing && existing && boxAs && (
        <div className="popover-row popover-box-as" role="group" aria-label="In notes">
          <span className="popover-label">In notes</span>
          {(['image', 'text'] as const).map((v) => (
            <button
              key={v}
              type="button"
              className="popover-btn popover-choice"
              aria-pressed={boxAs.value === v}
              title={v === 'image' ? 'The note shows a picture of the area' : 'The note quotes the text inside the box'}
              onClick={() => {
                if (boxAs.value !== v) boxAs.onChange(v);
              }}
            >
              {v === 'image' ? 'Image' : 'Text'}
            </button>
          ))}
        </div>
      )}
      {!editing && existing?.note && <p className="popover-note">
          <MathText text={existing.note} />
        </p>}
    </div>
  );
}
