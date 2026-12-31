// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), src/features/notebook/NotebookPanel.tsx.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
import { asNode, asElement } from '../lib/dom';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { isEditable, modChord, modHint } from '../lib/keys';
import { quotePieces, partText } from '../anchor/anchor';
import { localDate, localDateTime } from '../lib/dates';
import { MathParts, MathText } from '../lib/MathText';
import { useUndoToast } from '../lib/useUndoToast';
import { isTranslation, type Highlight, type Thought } from '../store/types';
import { entryCount, type Entry, type Group } from './model';

export const NEW_THOUGHT_PLACEHOLDER = 'Write a thought — Esc when done';

export interface NotebookActions {
  /** Goes to a highlight or thought in the text. */
  navigate(id: string): void;
  setBody(t: Thought, body: string): void;
  /** Its editor lost focus: an empty new thought removes itself (the undo is returned then). */
  done(t: Thought): (() => void) | null;
  deleteThought(t: Thought): () => void;
  deleteHighlight(h: Highlight): () => void;
  /** A thought on the paragraph at the reading line. None: the note is not in a reading view. */
  addHere?: () => void;
  addGeneral(): void;
  /** A phone: back to the note. */
  back?: () => void;
  /** Esc in an editor: the keyboard goes back to the text. */
  escape?: () => void;
  renderMarkdown(el: HTMLElement, markdown: string): void;
}

export interface NotebookProps {
  /** The note shown (its name); null when no note is open. */
  title: string | null;
  groups: readonly Group[];
  /** The note is in a reading view: entries are in reading order and can be gone to. */
  placesKnown: boolean;
  /** An entry to bring into view (a new thought: its editor gets focus); `focusSeq` changes on every request. */
  focusId: string | null;
  focusSeq: number;
  /** Thoughts made moments ago (they pulse once) and new thoughts that remove themselves if left empty. */
  fresh: ReadonlySet<string>;
  drafts: ReadonlySet<string>;
  phone: boolean;
  /** Settings → Show dates: each entry shows the day it was made. */
  dates?: boolean;
  actions: NotebookActions;
}

type ToastValue = { label: string; undo: () => void };

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

export function NotebookPanel({ title, groups, placesKnown, focusId, focusSeq, fresh, drafts, phone, dates = false, actions }: NotebookProps) {
  const dated = dates ? { phone } : null;
  const toast = useUndoToast<ToastValue>();
  const count = entryCount(groups);
  const show = toast.show;

  // ⌘Z / Ctrl+Z while the toast shows (not in a text field, which keeps its own undo).
  const value = toast.value;
  const dismiss = toast.dismiss;
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!value) return;
    const onKey = (e: KeyboardEvent) => {
      if (isEditable(e.target) || !modChord(e) || e.key.toLowerCase() !== 'z') return;
      if (!rootRef.current?.contains(asNode(e.target))) return;
      e.preventDefault();
      value.undo();
      dismiss();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [value, dismiss]);

  return (
    <div className="mn-notebook" ref={rootRef}>
      <header className="mn-nb-bar">
        {phone && actions.back && (
          <button type="button" className="mn-nb-back" onClick={actions.back}>
            <span aria-hidden="true">‹ </span>Back to note
          </button>
        )}
        <h2 className="mn-nb-title">Marknest</h2>
        {title && <span className="mn-nb-count">{count === 1 ? '1 entry' : `${count} entries`}</span>}
        {title && (
          // One +: a thought on the paragraph at the top of the text (in a reading view), or on the whole note.
          <EntryMenu
            label="Add a thought"
            glyph="+"
            buttonClass="mn-nb-add"
            items={[
              { label: 'On the paragraph you’re reading', disabled: !actions.addHere, hint: actions.addHere ? undefined : 'Open the note in reading view first', onSelect: () => actions.addHere?.() },
              { label: 'On the whole note', onSelect: actions.addGeneral },
            ]}
          />
        )}
      </header>
      {title && <p className="mn-nb-note-name">{title}</p>}
      <div className="mn-nb-scroll">
        {!title ? (
          <p className="mn-nb-empty">Open a note to see its highlights and thoughts.</p>
        ) : count === 0 ? (
          <p className="mn-nb-empty">
            {phone
              ? 'Highlights and thoughts for this note appear here. Select text and tap a colour or Thought, or tap +, to add one.'
              : 'Highlights and thoughts for this note appear here. Select text and press T, or click + beside a paragraph, to add a thought.'}
          </p>
        ) : (
          <>
            {!placesKnown && <p className="mn-nb-hint">Open the note in reading view to see these in reading order.</p>}
            {groups.map((g) => (
              <section key={g.key} className="mn-nb-group">
                {g.label && <h3 className="mn-nb-group-label">{g.label}</h3>}
                <ul className="mn-nb-entries">
                  {g.entries.map((e) =>
                    e.kind === 'highlight' ? (
                      <HighlightEntry key={e.h.id} entry={e} actions={actions} onUndoable={show} focus={focusId === e.h.id} focusSeq={focusSeq} dated={dated} />
                    ) : (
                      <ThoughtEntry
                        key={e.t.id}
                        entry={e}
                        actions={actions}
                        onUndoable={show}
                        focus={focusId === e.t.id}
                        focusSeq={focusSeq}
                        isNew={fresh.has(e.t.id)}
                        isDraft={drafts.has(e.t.id)}
                        dated={dated}
                      />
                    ),
                  )}
                </ul>
              </section>
            ))}
          </>
        )}
      </div>
      {/* Always mounted, so screen readers announce the text when it appears. */}
      <div className="mn-nb-toasts" role="status">
        {toast.value && (
          <p
            className="mn-toast mn-toast-undo"
            onMouseEnter={() => toast.hold('hover', true)}
            onMouseLeave={() => toast.hold('hover', false)}
            onFocus={() => toast.hold('focus', true)}
            onBlur={() => toast.hold('focus', false)}
          >
            {toast.value.label}
            <span aria-hidden="true">·</span>
            <button
              type="button"
              className="mn-toast-undo-btn"
              onClick={() => {
                toast.value?.undo();
                toast.dismiss();
              }}
            >
              Undo
              <span className="mn-key-hint" aria-hidden="true">
                ({modHint('Z')})
              </span>
            </button>
          </p>
        )}
      </div>
    </div>
  );
}

/** How entries are dated: null, not at all; on a phone, the day alone (no hover to show the time). */
type Dated = { phone: boolean } | null;

/**
 * The day it was made, on this device's calendar ("2026-12-30"); the time of day too, on hover. Nothing when
 * the record's time can't be read.
 */
function MadeOn({ iso, dated, className }: { iso: string; dated: Dated; className: string }) {
  const day = dated ? localDate(iso) : null;
  if (!day) return null;
  return (
    <time className={cx('mn-nb-date', className)} dateTime={iso} title={dated!.phone ? undefined : (localDateTime(iso) ?? undefined)}>
      {day}
    </time>
  );
}

/** Scrolls an entry into view when it is asked for (a mark in the margin, a new thought); it pulses once. */
function useFocusScroll(focus: boolean, focusSeq: number) {
  const ref = useRef<HTMLLIElement>(null);
  const [pulse, setPulse] = useState(false);
  useEffect(() => {
    if (!focus) return;
    ref.current?.scrollIntoView?.({ block: 'nearest' });
    setPulse(true);
    const t = window.setTimeout(() => setPulse(false), 1600);
    return () => window.clearTimeout(t);
  }, [focus, focusSeq]);
  return { ref, pulse };
}

function HighlightEntry({
  entry,
  actions,
  onUndoable,
  focus,
  focusSeq,
  dated,
}: {
  entry: Extract<Entry, { kind: 'highlight' }>;
  actions: NotebookActions;
  onUndoable: (v: ToastValue) => void;
  focus: boolean;
  focusSeq: number;
  dated: Dated;
}) {
  const { h, placed } = entry;
  const { ref, pulse } = useFocusScroll(focus, focusSeq);
  // Its words, its formulas drawn.
  const quote = <MathParts parts={quotePieces(h.parts, ' … ')} />;
  return (
    <li ref={ref} className={cx('mn-nb-entry mn-nb-highlight', `mn-nb-color-${h.color}`, pulse && 'is-pulse')}>
      {placed ? (
        <button type="button" className="mn-nb-quote" title="Go to this highlight" onClick={() => actions.navigate(h.id)}>
          {quote}
        </button>
      ) : (
        <div className="mn-nb-quote">{quote}</div>
      )}
      {h.note?.trim() && <p className="mn-nb-note">
          <MathText text={h.note} />
        </p>}
      <MadeOn iso={h.createdAt} dated={dated} className="mn-nb-date-line" />
      <EntryMenu
        label={h.note?.trim() ? 'Actions for this note' : 'Actions for this highlight'}
        items={[{ label: 'Delete Highlight', danger: true, onSelect: () => onUndoable({ label: 'Highlight deleted', undo: actions.deleteHighlight(h) }) }]}
      />
    </li>
  );
}

function ThoughtEntry({
  entry,
  actions,
  onUndoable,
  focus,
  focusSeq,
  isNew,
  isDraft,
  dated,
}: {
  entry: Extract<Entry, { kind: 'thought' }>;
  actions: NotebookActions;
  onUndoable: (v: ToastValue) => void;
  focus: boolean;
  focusSeq: number;
  isNew: boolean;
  isDraft: boolean;
  dated: Dated;
}) {
  const { t, anchor, placed } = entry;
  const { ref, pulse } = useFocusScroll(focus, focusSeq);
  // A thought on a paragraph (or on a highlight deleted since) says where it is: its opening words.
  const where = !anchor && t.at ? `“${partText(t.at)}${t.at.after ? '…' : ''}”` : null;
  // A saved translation is called one, as in Readside, and its text is quieter than the reader's own.
  const word = isTranslation(t) ? 'Translation' : 'Thought';
  return (
    <li
      ref={ref}
      className={cx('mn-nb-entry mn-nb-thought', anchor && 'is-anchored', isTranslation(t) && 'is-translation', (isNew || pulse) && 'is-pulse')}
      data-thought-id={t.id}
    >
      <div className="mn-nb-thought-bar">
        {placed ? (
          <button type="button" className="mn-nb-thought-head" title="Go to this thought in the text" onClick={() => actions.navigate(t.id)}>
            {word}
            {where && <span className="mn-nb-where">{where}</span>}
          </button>
        ) : (
          <span className="mn-nb-thought-head">
            {word}
            {where && <span className="mn-nb-where">{where}</span>}
          </span>
        )}
        <MadeOn iso={t.createdAt} dated={dated} className="mn-nb-date-bar" />
        <EntryMenu
          label="Actions for this thought"
          items={[{ label: 'Delete Thought', danger: true, onSelect: () => onUndoable({ label: 'Thought deleted', undo: actions.deleteThought(t) }) }]}
        />
      </div>
      <ThoughtEditor
        thought={t}
        autoFocus={focus}
        focusSeq={focusSeq}
        placeholder={isDraft ? NEW_THOUGHT_PLACEHOLDER : 'Write a thought'}
        actions={actions}
        onRemoved={(undo) => onUndoable({ label: 'Empty thought removed', undo })}
      />
    </li>
  );
}

/**
 * A thought's text: its Markdown shown rendered, and a plain text field while it is written (a click on
 * the rendered text, or a new thought). It is saved as it is typed. Esc ends the writing.
 */
function ThoughtEditor({
  thought,
  autoFocus,
  focusSeq,
  placeholder,
  actions,
  onRemoved,
}: {
  thought: Thought;
  autoFocus: boolean;
  focusSeq: number;
  placeholder: string;
  actions: NotebookActions;
  onRemoved: (undo: () => void) => void;
}) {
  const [editing, setEditing] = useState(autoFocus || thought.body.trim() === '');
  const [text, setText] = useState(thought.body);
  const area = useRef<HTMLTextAreaElement>(null);
  const preview = useRef<HTMLDivElement>(null);

  // Changed elsewhere (the other device, through git) while not being written here: shown as it is now.
  // Only a change of the stored text counts: not the end of writing here (whose text is the newest).
  const seen = useRef(thought.body);
  useEffect(() => {
    if (thought.body === seen.current) return;
    seen.current = thought.body;
    if (!editing) setText(thought.body);
  }, [thought.body, editing]);

  useEffect(() => {
    if (!autoFocus) return;
    setEditing(true);
    window.requestAnimationFrame(() => area.current?.focus());
  }, [autoFocus, focusSeq]);

  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    // Cleared, the stylesheet's auto height lets the box shrink before it is measured again.
    el.setCssStyles({ height: '' });
    el.setCssStyles({ height: `${el.scrollHeight}px` });
  }, [text, editing]);

  useEffect(() => {
    const el = preview.current;
    if (!el || editing) return;
    el.replaceChildren();
    actions.renderMarkdown(el, text);
  }, [text, editing, actions]);

  if (!editing) {
    return (
      <div
        ref={preview}
        className="mn-nb-preview markdown-rendered"
        role="button"
        tabIndex={0}
        aria-label="Edit this thought"
        onClick={(e) => {
          // A link in the thought is followed, not edited.
          if (asElement(e.target)?.closest('a')) return;
          setEditing(true);
          window.requestAnimationFrame(() => area.current?.focus());
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            setEditing(true);
            window.requestAnimationFrame(() => area.current?.focus());
          }
        }}
      />
    );
  }
  return (
    <textarea
      ref={area}
      className="mn-nb-editor"
      aria-label="Thought"
      rows={2}
      value={text}
      placeholder={placeholder}
      onChange={(e) => {
        setText(e.target.value);
        actions.setBody(thought, e.target.value);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          area.current?.blur();
          actions.escape?.();
        }
      }}
      onBlur={() => {
        if (text.trim() !== '') setEditing(false);
        const undo = actions.done(thought);
        if (undo) onRemoved(undo);
      }}
    />
  );
}

interface MenuItem {
  label: string;
  danger?: boolean;
  /** Shown, but can't be chosen; `hint` says why. */
  disabled?: boolean;
  hint?: string;
  onSelect: () => void;
}

/** The ⋯ button and its small menu (as in Readside's notebook entries); the bar's + is one too. */
function EntryMenu({ label, items, glyph = '⋯', buttonClass = 'mn-nb-menu-btn' }: { label: string; items: MenuItem[]; glyph?: string; buttonClass?: string }) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const doc = wrap.current?.ownerDocument ?? activeDocument;
    const onDown = (e: PointerEvent) => {
      if (!wrap.current?.contains(asNode(e.target))) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    doc.addEventListener('pointerdown', onDown, true);
    doc.addEventListener('keydown', onKey, true);
    return () => {
      doc.removeEventListener('pointerdown', onDown, true);
      doc.removeEventListener('keydown', onKey, true);
    };
  }, [open]);
  return (
    <span className="mn-nb-menu-wrap" ref={wrap}>
      <button type="button" className={buttonClass} aria-label={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {glyph}
      </button>
      {open && (
        <span className="mn-nb-menu" role="menu">
          {items.map((it) => (
            <button
              key={it.label}
              type="button"
              role="menuitem"
              className={cx('mn-nb-menu-item', it.danger && 'danger')}
              disabled={it.disabled}
              onClick={() => {
                setOpen(false);
                it.onSelect();
              }}
            >
              {it.label}
              {it.disabled && it.hint && <span className="mn-nb-menu-hint">{it.hint}</span>}
            </button>
          ))}
        </span>
      )}
    </span>
  );
}
