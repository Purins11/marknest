// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: src/features/reader/textBox/TextBoxLayer.tsx.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: import paths, and a box being written in looks again when its scroller is resized (Obsidian on
// a phone makes room for the keyboard by shrinking the app; the visual viewport stays as it was), and the box clears
// its height before measuring (the stylesheet's auto) instead of writing auto, through Obsidian's setCssStyles; in a popout window its nodes, selection and listeners are
// that window's (lib/dom.ts); a box's text has a size (A− and A+ on its bar, next to the colours), its bar stays inside
// what its scroller shows (placed again when the scroller scrolls or resizes) and is named without a tooltip; practice mode covers every saved box until it is tapped (lib/practice.ts); a box's text is laid
// out at one size whatever the zoom and drawn scaled, and made smaller, for that box, when it doesn't fit (boxFit.ts).
import { asNode } from '../../../../lib/dom';
import { answerName, hiddenAnswerName } from '../../../lib/practice';
import { Fragment, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { movedBox, resizedBox, sameBox, steppedSize, TEXT_BOX_SCALE, TEXT_BOX_SIZE_NAMES, textParts, type TextBoxPlace } from '../../../lib/textBoxes';
import { TEXT_LAYOUT_SCALE } from '../../../lib/textFit';
import { addFitter, askFit, removeFitter, type BoxFitter } from './boxFit';
import { COLORS, type Color, type Location, type PdfBox, type TextBoxSize, type Thought } from '../../../model/types';
import type { MathHost } from '../ReaderView';
import './textBox.css';

/**
 * Text boxes on PDF pages (fork): each saved one where it was placed, and the new one being written. A box
 * shows its text; a click (or Enter) writes in it, and leaving it (a click elsewhere, Tab past its tools)
 * saves. A new box is saved only once it has text: left blank, or Esc, it is gone. While a saved box is
 * written in, its tools show: a bar of colours and Delete above it, a grip on its top edge that moves it and
 * a corner that resizes it (drag, or the arrow keys). Each box renders into its page's layer (the renderer's
 * textBoxLayer), in page percentages, so it moves and scales with the page. A box not written in shows its
 * `$…$` and `$$…$$` as formulas (with the host's `math`); written in, as typed. While it is written in it
 * stays in sight: above an on-screen keyboard (Android) and as it grows.
 */

/** A saved text box: its thought, and where it sits. */
export interface ShownTextBox extends TextBoxPlace {
  thought: Thought;
}

/** A text box just placed in Text mode, not saved yet. `key` tells one placing from the next. */
export interface TextBoxDraft {
  key: number;
  location: Location;
  page: number;
  box: PdfBox;
  /** Its text's size: the size last chosen (Marknest). Medium without it. */
  size?: TextBoxSize;
}

export interface TextBoxLayerProps {
  /** The layer over a page; null for a page it doesn't have (or before the book is open). */
  layer: (page: number) => HTMLElement | null;
  boxes: readonly ShownTextBox[];
  draft: TextBoxDraft | null;
  /**
   * A new box left with text in it: saved. The box shows that text until the draft goes; if the save
   * fails (rejects), writing goes on with the text still in it.
   */
  onCreate: (draft: TextBoxDraft, body: string) => Promise<unknown>;
  /** A new box left blank, or Esc in it: nothing is saved. */
  onDiscard: (draft: TextBoxDraft) => void;
  /** A saved box's text changed. */
  onSave: (t: Thought, body: string) => void;
  /** A saved box emptied and left. */
  onEmptied: (t: Thought) => void;
  /** Writing in a saved box began. */
  onEdit?: (t: Thought) => void;
  /** A colour chosen on a saved box's bar. */
  onColor: (t: Thought, color: Color) => void;
  /** No background pressed on a saved box's bar (fork): true takes its ground and frame away, false brings them back. */
  onClear: (t: Thought, clear: boolean) => void;
  /** A text size chosen on a saved box's bar (Marknest). */
  onSize?: (t: Thought, size: TextBoxSize) => void;
  /** A saved box moved or resized: its new box (the page's fractions). Rejects if it couldn't be saved. */
  onPlace: (t: Thought, box: PdfBox) => Promise<unknown>;
  /** Delete on a saved box's bar. */
  onDelete: (t: Thought) => void;
  /** Draws formulas (Obsidian: its MathJax). None: `$…$` shows as typed. */
  math?: MathHost;
  /**
   * Practice mode (Marknest): every saved box is covered, a tap (or Enter) shows its answer and another covers it
   * again. Nothing in a box can be changed meanwhile; a box being written in when it starts is left first (its
   * text saved, a new one's too). Null or absent: the boxes as ever.
   */
  practice?: TextBoxPractice | null;
}

/** Practice mode as the boxes see it (Marknest). */
export interface TextBoxPractice {
  /** Each box's number (lib/practice.ts answerNumbers). */
  numbers: ReadonlyMap<string, number>;
  /** The boxes whose answer shows. */
  revealed: ReadonlySet<string>;
  onToggle: (id: string) => void;
}

const pct = (v: number) => `${v * 100}%`;
const COLOR_NAMES: Record<Color, string> = { yellow: 'Yellow', green: 'Green', blue: 'Blue', pink: 'Pink', purple: 'Purple' };

export function TextBoxLayer(p: TextBoxLayerProps) {
  const { layer, boxes, draft, onCreate, onDiscard, onSave, onEmptied, onEdit, onColor, onClear, onSize, onPlace, onDelete, math, practice } = p;
  const [editing, setEditing] = useState<string | null>(null);
  /** The text a new box was left with: shown while it is saved, and written on if that fails. */
  const [left, setLeft] = useState<{ key: number; text: string; saving: boolean } | null>(null);

  const byPage = new Map<number, ReactNode[]>();
  const add = (page: number, node: ReactNode) => byPage.set(page, [...(byPage.get(page) ?? []), node]);

  for (const b of boxes) {
    const t = b.thought;
    add(
      b.page,
      <TextBox
        key={t.id}
        box={b.box}
        color={b.color}
        clear={b.clear}
        size={b.size}
        body={t.body}
        math={math}
        editing={editing === t.id}
        practice={practice ? { number: practice.numbers.get(t.id) ?? 0, revealed: practice.revealed.has(t.id), onToggle: () => practice.onToggle(t.id) } : null}
        onStart={() => {
          setEditing(t.id);
          onEdit?.(t);
        }}
        onLeave={(text) => {
          setEditing((id) => (id === t.id ? null : id));
          if (text === t.body) return;
          if (text.trim()) onSave(t, text);
          else onEmptied(t);
        }}
        tools={{
          onColor: (c) => onColor(t, c),
          onClear: (clear) => onClear(t, clear),
          ...(onSize ? { onSize: (size: TextBoxSize) => onSize(t, size) } : {}),
          onPlace: (box) => onPlace(t, box),
          onDelete: () => {
            setEditing((id) => (id === t.id ? null : id));
            onDelete(t);
          },
        }}
      />,
    );
  }
  if (draft) {
    const mine = left?.key === draft.key ? left : null;
    add(
      draft.page,
      <TextBox
        key={`new-${draft.key}`}
        box={draft.box}
        color="yellow"
        size={draft.size}
        body={mine?.text ?? ''}
        editing={!mine?.saving}
        isNew
        leaveNow={!!practice}
        onStart={() => {}}
        onLeave={(text, how) => {
          if (how === 'escape' || !text.trim()) {
            onDiscard(draft);
            return;
          }
          setLeft({ key: draft.key, text, saving: true });
          onCreate(draft, text).catch(() => setLeft((l) => (l?.key === draft.key ? { ...l, saving: false } : l)));
        }}
      />,
    );
  }

  return (
    <>
      {[...byPage].map(([page, nodes]) => {
        const el = layer(page);
        return el ? createPortal(nodes, el, `tb-p${page}`) : null;
      })}
    </>
  );
}

interface Tools {
  onColor: (color: Color) => void;
  onClear: (clear: boolean) => void;
  onSize?: (size: TextBoxSize) => void;
  onPlace: (box: PdfBox) => Promise<unknown>;
  onDelete: () => void;
}

/** One arrow-key press moves or resizes a box by this much of the page; with Shift, by the second. */
const NUDGE = 0.01;
const NUDGE_BIG = 0.05;
const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

function TextBox({
  box,
  color,
  clear = false,
  size = 'medium',
  body,
  math,
  editing,
  isNew = false,
  practice = null,
  leaveNow = false,
  onStart,
  onLeave,
  tools,
}: {
  box: PdfBox;
  color: Color;
  /** No ground and no frame (fork); while it is written in, it looks like any box being written in. */
  clear?: boolean;
  /** Its text's size (Marknest). */
  size?: TextBoxSize;
  body: string;
  math?: MathHost;
  editing: boolean;
  isNew?: boolean;
  /** Practice mode (Marknest): the box covered or shown, by its number; nothing in it changes. */
  practice?: { number: number; revealed: boolean; onToggle: () => void } | null;
  /** Writing in it ends at once, as if left (Marknest: practice mode starting while a new box is written in). */
  leaveNow?: boolean;
  onStart: () => void;
  onLeave: (text: string, how: 'leave' | 'escape') => void;
  /** A saved box's tools, shown while it is written in. */
  tools?: Tools;
}) {
  // While a move or resize is dragged, and until the saved place comes back, the box shows it here.
  const [preview, setPreview] = useState<PdfBox | null>(null);
  useEffect(() => setPreview(null), [box.x, box.y, box.w, box.h]);
  const shown = preview ?? box;

  const root = useRef<HTMLDivElement>(null);
  // Marknest: the bar is named by a hidden label, not aria-label, which Obsidian shows as a tooltip over the box.
  const barName = useId();
  const input = useRef<HTMLTextAreaElement>(null);

  // Marknest: its text as shown is fitted to the box (boxFit.ts): when the text, its size or the box changes, when
  // writing in it ends, when practice mode starts or ends, and when a formula in it is drawn.
  const flow = useRef<HTMLSpanElement>(null);
  const fitFor = useRef({ h: shown.h, size });
  const fitter = useMemo<BoxFitter>(
    () => ({
      flow: () => flow.current,
      box: () => root.current,
      drawnHeight: () => fitFor.current.h,
      fontPx: () => 11 * TEXT_BOX_SCALE[fitFor.current.size] * TEXT_LAYOUT_SCALE,
    }),
    [],
  );
  useLayoutEffect(() => {
    const doc = root.current?.ownerDocument;
    if (!doc) return;
    addFitter(fitter, doc);
    return () => removeFitter(fitter, doc);
  }, [fitter]);
  const inPractice = !!practice;
  useLayoutEffect(() => {
    fitFor.current = { h: shown.h, size };
    if (!editing) askFit(fitter);
  }, [fitter, body, size, shown.w, shown.h, editing, inPractice]);
  const refit = () => askFit(fitter);
  // Esc out of writing keeps the keyboard on the box (its button); a click elsewhere goes where it went.
  const button = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);
  const left = useRef(false);
  useLayoutEffect(() => {
    if (editing) {
      left.current = false;
      return;
    }
    if (!refocus.current) return;
    refocus.current = false;
    button.current?.focus({ preventScroll: true });
  }, [editing]);

  // In sight while written in: when writing starts, when the visible area shrinks (an on-screen keyboard
  // opening, a window made smaller) and when the box grows with its text. One look a frame.
  const frame = useRef(0);
  const keep = () => {
    const el = root.current;
    const win = el?.ownerDocument.defaultView;
    if (!el || !win || frame.current) return;
    frame.current = win.requestAnimationFrame(() => {
      frame.current = 0;
      if (root.current?.classList.contains('is-editing')) keepInView(root.current, win);
    });
  };
  useEffect(() => {
    const win = root.current?.ownerDocument.defaultView;
    if (!editing || !win) return;
    keep();
    const vv = win.visualViewport;
    vv?.addEventListener('resize', keep);
    win.addEventListener('resize', keep);
    // Marknest: Obsidian on a phone shrinks the app above the keyboard and leaves the visual viewport as it is, so
    // the box's scroller getting smaller is the sign there.
    const scroller = root.current?.closest<HTMLElement>('.pdf-scroller') ?? null;
    const ro = scroller && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => keep()) : null;
    if (scroller) ro?.observe(scroller);
    return () => {
      vv?.removeEventListener('resize', keep);
      win.removeEventListener('resize', keep);
      ro?.disconnect();
      if (frame.current) win.cancelAnimationFrame(frame.current);
      frame.current = 0;
    };
    // keep reads refs only: the same for the box's life in effect.
  }, [editing]);

  const leave = (how: 'leave' | 'escape') => {
    if (left.current) return;
    left.current = true;
    refocus.current = how === 'escape';
    onLeave(input.current?.value ?? body, how);
  };

  // Marknest: practice mode starting while the box is written in leaves it first: its text is saved (a new box's
  // too, or it goes if blank), and only then is it covered.
  const stopWriting = editing && (!!practice || leaveNow);
  useLayoutEffect(() => {
    if (stopWriting) leave('leave');
  });

  const place = (b: PdfBox) => {
    if (!tools || sameBox(b, shown)) return;
    setPreview(b);
    tools.onPlace(b).catch(() => setPreview(null));
  };

  /** A drag on the grip (move) or the corner (resize), in the page's fractions; saved when it ends. */
  const drag = (e: ReactPointerEvent<HTMLElement>, kind: 'move' | 'resize') => {
    if (e.button !== 0 || !e.isPrimary) return;
    // The writing keeps its focus, the page neither selects nor scrolls.
    e.preventDefault();
    e.stopPropagation();
    const pageEl = root.current?.parentElement;
    const r = pageEl?.getBoundingClientRect();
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
      last = kind === 'move' ? movedBox(start, dx, dy) : resizedBox(start, dx, dy);
      setPreview(last);
    };
    const stop = (ev: PointerEvent, keep: boolean) => {
      if (ev.pointerId !== pointerId) return;
      win.removeEventListener('pointermove', move);
      win.removeEventListener('pointerup', up);
      win.removeEventListener('pointercancel', cancel);
      if (keep && !sameBox(last, start)) {
        tools?.onPlace(last).catch(() => setPreview(null));
      } else setPreview(null);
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
    const step = e.shiftKey ? NUDGE_BIG : NUDGE;
    place(kind === 'move' ? movedBox(shown, dir[0] * step, dir[1] * step) : resizedBox(shown, dir[0] * step, dir[1] * step));
  };

  // Marknest: the bar starts at the box's left edge; past the right of what the scroller shows (a box near the
  // page's right edge, a zoomed page, a phone), it moves left as far as it has to, and no further than the left.
  // Placed again after each drawing, and while it is shown, whenever the scroller scrolls or changes size (a
  // sidebar opened, the window resized) or the bar does.
  const bar = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (bar.current) placeBar(bar.current);
  });
  const barShown = editing && !!tools;
  useEffect(() => {
    const el = bar.current;
    const scroller = el?.closest<HTMLElement>('.pdf-scroller');
    if (!barShown || !el || !scroller) return;
    const again = () => placeBar(el);
    scroller.addEventListener('scroll', again, { passive: true });
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(again) : null;
    ro?.observe(scroller);
    ro?.observe(el);
    // The page is fitted to its scroller's new width a moment later, moving the box: looked at again then too.
    const page = el.closest<HTMLElement>('.pdf-page');
    if (page) ro?.observe(page);
    if (root.current) ro?.observe(root.current);
    return () => {
      scroller.removeEventListener('scroll', again);
      ro?.disconnect();
    };
  }, [barShown]);

  const style = { left: pct(shown.x), top: pct(shown.y), width: pct(shown.w), minHeight: pct(shown.h) };
  // The bar goes below a box at the very top of the page, where above would be off it.
  const barBelow = shown.y < 0.06;
  const keepFocus = (e: ReactPointerEvent) => e.preventDefault();
  if (practice && !editing) {
    return <PracticeBox root={root} flow={flow} style={style} color={color} clear={clear} size={size} body={body} math={math} practice={practice} onDrawn={refit} />;
  }
  return (
    <div
      ref={root}
      className={`pdf-tb is-${color}${clear ? ' is-clear' : ''}${size !== 'medium' ? ` tb-size-${size}` : ''}${editing ? ' is-editing' : ''}${preview ? ' is-moving' : ''}`}
      style={style}
      onBlur={(e) => {
        if (!editing) return;
        // Focus moving within the box (the text, its tools) is still writing.
        if (root.current?.contains(asNode(e.relatedTarget))) return;
        // The window lost focus (another app): the box stays open, and gets focus back with the window.
        if (!e.currentTarget.ownerDocument.hasFocus()) return;
        leave('leave');
      }}
      onKeyDown={(e) => {
        if (!editing || e.key !== 'Escape' || e.nativeEvent.isComposing) return;
        // Esc is the box's: the reader's own Esc (leave focus mode, close a panel) waits.
        e.preventDefault();
        e.stopPropagation();
        leave('escape');
      }}
    >
      {editing ? (
        <TextBoxInput ref={input} initial={body} isNew={isNew} size={size} onResize={keep} />
      ) : (
        <button ref={button} type="button" className="pdf-tb-text" aria-label={`Text box: ${body}`} onClick={onStart}>
          <span ref={flow} className="pdf-tb-flow">
            <BoxText text={body} math={math} onDrawn={refit} />
          </span>
        </button>
      )}
      {editing && tools && (
        <>
          <div ref={bar} className={`pdf-tb-bar${barBelow ? ' is-below' : ''}`} role="toolbar" aria-labelledby={barName} onPointerDown={keepFocus}>
            <span id={barName} className="visually-hidden">Text box</span>
            {COLORS.map((c) => (
              <button
                key={c}
                type="button"
                className={`pdf-tb-color is-${c}`}
                aria-label={COLOR_NAMES[c]}
                aria-pressed={c === color}
                title={COLOR_NAMES[c]}
                onClick={() => tools.onColor(c)}
              />
            ))}
            <span className="pdf-tb-sep" aria-hidden="true" />
            {tools.onSize && <SizeButtons size={size} onSize={tools.onSize} />}
            {tools.onSize && <span className="pdf-tb-sep" aria-hidden="true" />}
            <button
              type="button"
              className="pdf-tb-clear"
              aria-label="No background"
              aria-pressed={clear}
              title="No background or frame"
              onClick={() => tools.onClear(!clear)}
            >
              <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                <rect x="2.5" y="2.5" width="11" height="11" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.3" strokeDasharray="2 1.8" />
                <path d="M5.5 8h5" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
              </svg>
            </button>
            <button type="button" className="pdf-tb-delete" aria-label="Delete text box" title="Delete" onClick={tools.onDelete}>
              <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                <path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          </div>
          <button
            type="button"
            className="pdf-tb-grip"
            aria-label="Move text box"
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
            className="pdf-tb-resize"
            aria-label="Resize text box"
            title="Drag to resize (or the arrow keys)"
            onPointerDown={(e) => drag(e, 'resize')}
            onKeyDown={(e) => nudge(e, 'resize')}
          />
        </>
      )}
    </div>
  );
}

/**
 * A box in practice mode (Marknest). Covered, it is painted over in its colour, opaque, with its number: its text
 * is still laid out (hidden), so the box keeps the size its text gives it and neither grows nor shrinks when it
 * is shown; nothing of the text is named, in a tooltip or aloud. A click, a tap, Enter or Space shows it, and
 * again covers it. It has no tools: nothing in it can be written, moved, resized or deleted.
 */
function PracticeBox({
  root,
  flow,
  style,
  color,
  clear,
  size,
  body,
  math,
  practice,
  onDrawn,
}: {
  root: RefObject<HTMLDivElement | null>;
  /** Its laid-out text, fitted to the box. */
  flow: RefObject<HTMLSpanElement | null>;
  style: CSSProperties;
  color: Color;
  clear: boolean;
  size: TextBoxSize;
  body: string;
  math?: MathHost;
  practice: { number: number; revealed: boolean; onToggle: () => void };
  onDrawn: () => void;
}) {
  const { number, revealed, onToggle } = practice;
  const name = revealed ? answerName(number) : hiddenAnswerName(number);
  return (
    <div
      ref={root}
      className={`pdf-tb is-${color} is-practice${revealed ? ' is-revealed' : ' is-covered'}${clear ? ' is-clear' : ''}${size !== 'medium' ? ` tb-size-${size}` : ''}`}
      style={style}
    >
      <button
        type="button"
        className="pdf-tb-text pdf-tb-answer"
        aria-label={revealed ? `${name}: ${body}` : name}
        title={revealed ? `${name} (click to hide)` : `${name} (click to show)`}
        onClick={onToggle}
      >
        <span ref={flow} className="pdf-tb-flow pdf-tb-answer-text" aria-hidden={revealed ? undefined : true}>
          <BoxText text={body} math={math} onDrawn={onDrawn} />
        </span>
        {!revealed && (
          <span className="pdf-tb-number" aria-hidden="true">
            {number}
          </span>
        )}
      </button>
    </div>
  );
}

/** A− and A+ (Marknest): the box's text a size smaller or bigger; the name of the size it has, on both. */
function SizeButtons({ size, onSize }: { size: TextBoxSize; onSize: (size: TextBoxSize) => void }) {
  const smaller = steppedSize(size, -1);
  const bigger = steppedSize(size, 1);
  const now = `Text size: ${TEXT_BOX_SIZE_NAMES[size]}`;
  return (
    <>
      <button
        type="button"
        className="pdf-tb-size is-smaller"
        aria-label={`Smaller text (${now})`}
        title={`Smaller text (${now})`}
        disabled={!smaller}
        onClick={() => smaller && onSize(smaller)}
      >
        A<span aria-hidden="true">−</span>
      </button>
      <button
        type="button"
        className="pdf-tb-size is-bigger"
        aria-label={`Bigger text (${now})`}
        title={`Bigger text (${now})`}
        disabled={!bigger}
        onClick={() => bigger && onSize(bigger)}
      >
        A<span aria-hidden="true">+</span>
      </button>
    </>
  );
}

/**
 * The text being written, as typed. It grows with its text (the box's width stays) and starts focused,
 * with the caret at the end. Its box decides when writing ends (leaving it, Esc).
 */
function TextBoxInput({
  ref,
  initial,
  isNew,
  size,
  onResize,
}: {
  ref: RefObject<HTMLTextAreaElement | null>;
  initial: string;
  isNew: boolean;
  /** Its text's size: measured again when it changes (Marknest). */
  size?: TextBoxSize;
  /** Its height was set again (it grew or shrank with its text). */
  onResize?: () => void;
}) {
  const [text, setText] = useState(initial);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
  }, [ref]);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Cleared, the stylesheet's auto height lets the box shrink before it is measured again.
    el.setCssStyles({ height: '' });
    el.setCssStyles({ height: `${el.scrollHeight}px` });
    // onResize is the box's keep, which reads refs only.
    onResize?.();
  }, [ref, text, size]);
  return (
    <textarea
      ref={ref}
      className="pdf-tb-input"
      aria-label={isNew ? 'New text box' : 'Text box'}
      placeholder={isNew ? 'Write here…' : ''}
      rows={1}
      value={text}
      onChange={(e) => setText(e.target.value)}
    />
  );
}

/**
 * A box's text as shown: as typed, its formulas drawn by the host (each as typed until it is drawn, and for
 * good if it can't be). Without a host it is the text as typed. `onDrawn`: a formula was drawn (Marknest).
 */
function BoxText({ text, math, onDrawn }: { text: string; math?: MathHost; onDrawn?: () => void }) {
  const parts = useMemo(() => (math ? textParts(text) : null), [text, math]);
  if (!math || !parts) return <>{text}</>;
  // A drawn `$$…$$` is a line of its own: the line breaks typed around it go with it, so it leaves no empty
  // line (and come back if it stays as typed).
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
          return <Formula key={`${i}:${part.raw}`} source={part.source} display={part.display} raw={`${before}${part.raw}${after}`} math={math} onDrawn={onDrawn} />;
        }
        let shown = part.text;
        if (breakAfter(i - 1)) shown = shown.slice(1);
        if (breakBefore(i + 1)) shown = shown.slice(0, -1);
        return <Fragment key={i}>{shown}</Fragment>;
      })}
    </>
  );
}

/** A formula: as typed (`raw`) until the host has drawn it, and for good if it can't. */
function Formula({ source, display, raw, math, onDrawn }: { source: string; display: boolean; raw: string; math: MathHost; onDrawn?: () => void }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [drawn, setDrawn] = useState<HTMLElement | null>(null);
  useEffect(() => {
    let alive = true;
    math.render(source, display).then(
      (el) => alive && setDrawn(el),
      () => {}, // stays as typed
    );
    return () => {
      alive = false;
    };
  }, [source, display, math]);
  // React keeps no children here once it is drawn: the drawing is the span's only child.
  useLayoutEffect(() => {
    if (!drawn) return;
    ref.current?.replaceChildren(drawn);
    // Its box is fitted again: only a new drawing changes what it holds.
    onDrawn?.();
  }, [drawn]);
  return (
    <span ref={ref} className={`pdf-tb-math${display ? ' is-display' : ''}${drawn ? ' is-drawn' : ''}`}>
      {drawn ? null : raw}
    </span>
  );
}

/** Space kept between a box being written in and the edge of what can be seen. */
const VIEW_MARGIN = 12;

/**
 * Scrolls the box's scroller (the PDF's) so the box being written in can be seen: within the scroller and
 * above an on-screen keyboard (the visual viewport's bottom), its tools above it included. A box taller than
 * that keeps its bottom (where writing goes on) in sight. Returns how far it scrolled (px; down is +).
 */
export function keepInView(box: HTMLElement, win: Window): number {
  const scroller = box.closest<HTMLElement>('.pdf-scroller') ?? scrollParent(box);
  if (!scroller) return 0;
  const s = scroller.getBoundingClientRect();
  const vv = win.visualViewport;
  const top = Math.max(s.top, vv ? vv.offsetTop : 0) + VIEW_MARGIN;
  const bottom = Math.min(s.bottom, vv ? vv.offsetTop + vv.height : win.innerHeight) - VIEW_MARGIN;
  if (bottom <= top) return 0;
  const r = box.getBoundingClientRect();
  // The bar and the grip above the box (the bar may be below it: then the grip only).
  const above = [...box.querySelectorAll<HTMLElement>('.pdf-tb-bar:not(.is-below), .pdf-tb-grip')].reduce(
    (m, el) => Math.max(m, r.top - el.getBoundingClientRect().top),
    0,
  );
  const below = Math.max(0, ...[...box.querySelectorAll<HTMLElement>('.pdf-tb-bar.is-below, .pdf-tb-resize')].map((el) => el.getBoundingClientRect().bottom - r.bottom));
  const want = { top: r.top - above, bottom: r.bottom + below };
  let delta = 0;
  if (want.bottom - want.top > bottom - top) delta = want.bottom - bottom;
  else if (want.bottom > bottom) delta = want.bottom - bottom;
  else if (want.top < top) delta = want.top - top;
  delta = Math.round(delta);
  if (delta) scroller.scrollTop += delta;
  return delta;
}

/**
 * Marknest: a box's bar starts at the box's left edge; past the right of what its scroller shows (a box near the
 * page's right edge, a zoomed page, a phone), it moves left as far as it has to, and no further than the left.
 * Returns how far it moved (px; left is +).
 */
export function placeBar(el: HTMLElement): number {
  const scroller = el.closest<HTMLElement>('.pdf-scroller');
  if (!scroller) return 0;
  el.setCssStyles({ transform: '' });
  const r = el.getBoundingClientRect();
  const s = scroller.getBoundingClientRect();
  const right = s.left + scroller.clientLeft + scroller.clientWidth - 4;
  const left = s.left + scroller.clientLeft + 4;
  const shift = Math.min(Math.max(0, r.right - right), Math.max(0, r.left - left));
  if (shift > 0) el.setCssStyles({ transform: `translateX(${-shift}px)` });
  return Math.max(0, shift);
}

/** The nearest ancestor that scrolls up and down; null when none does. */
function scrollParent(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const o = getComputedStyle(p).overflowY;
    if ((o === 'auto' || o === 'scroll') && p.scrollHeight > p.clientHeight) return p;
  }
  return null;
}
