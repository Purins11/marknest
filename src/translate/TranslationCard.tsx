// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), src/features/translate/TranslationCard.tsx
// and useTranslation.ts. Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
//
// The translation card: it takes the selection menu's place, placed the same way, and shows one state at a
// time: translating, the translation (Copy, Save translation, Swap, More ▾), "already in …", or a fixed
// error message (with Retry when trying again can help).
//
// Keyboard: focus moves into the card and to each state's main control; Esc closes it (or just More ▾);
// Ctrl/⌘+C with nothing selected copies the translation.
import { asNode } from '../lib/dom';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { coarsePointer, fixedOrigin, floatBounds, FLOAT_INSET, placeOver, TOUCH_HANDLE_GAP } from '../lib/floating';
import { isEditable, modChord, modHint } from '../lib/keys';
import { TranslateError, type TranslateHost } from './types';

/** Input above this many characters is cut, and the card says so (Google's recommended request size). */
export const MAX_INPUT = 5000;
const GAP = 8;
const COPIED_MS = 1400;
const UNKNOWN_FAILURE = "Couldn't translate this.";

export type CardState =
  | { kind: 'working' }
  | { kind: 'done'; text: string; from: string | null; to: string; detected: boolean }
  | { kind: 'same'; lang: string; suggest: string | null }
  | { kind: 'error'; message: string; retry: boolean };

/** This session's targets, newest first ("Translate to …" offers the latest other one). */
const recentTargets: string[] = [];
function noteTarget(code: string): void {
  const i = recentTargets.indexOf(code);
  if (i >= 0) recentTargets.splice(i, 1);
  recentTargets.unshift(code);
  recentTargets.length = Math.min(recentTargets.length, 8);
}

/** A target other than `lang`, for text already in the target language: the latest other one, else English. */
export function otherTarget(lang: string): string | null {
  return recentTargets.find((c) => c !== lang) ?? (lang !== 'en' ? 'en' : null);
}

const isAbort = (e: unknown) => typeof e === 'object' && e !== null && (e as { name?: unknown }).name === 'AbortError';

export interface TranslationCardProps {
  rect: DOMRect;
  host: TranslateHost;
  text: string;
  /** Save translation: a thought, marked as a translation, on the highlight (made first from a selection). */
  onSave: (translation: string) => void;
  onClose: () => void;
}

export function TranslationCard({ rect, host, text, onSave, onClose }: TranslationCardProps) {
  const [from, setFrom] = useState('auto');
  const [to, setTo] = useState(() => host.target());
  const [round, setRound] = useState(0);
  const [state, setState] = useState<CardState>({ kind: 'working' });
  const [menuOpen, setMenuOpen] = useState(false);
  const [copied, setCopied] = useState<'ok' | 'failed' | null>(null);
  const [defaultTo, setDefaultTo] = useState(() => host.target());
  const ref = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);

  const languages = host.languages();
  const names = useMemo(() => new Map(languages.map((l) => [l.code, l.name])), [languages]);
  const name = useCallback((code: string) => names.get(code) ?? code, [names]);

  const truncated = text.length > MAX_INPUT;
  const input = truncated ? text.slice(0, MAX_INPUT) : text;

  // ---- translating ----
  useEffect(() => {
    if (from !== 'auto' && from === to) {
      setState({ kind: 'same', lang: to, suggest: otherTarget(to) });
      return;
    }
    const ctl = new AbortController();
    setState({ kind: 'working' });
    host.translate(input, from === 'auto' ? null : from, to, ctl.signal).then(
      (res) => {
        if (ctl.signal.aborted) return;
        noteTarget(to);
        if (res.from === to) setState({ kind: 'same', lang: to, suggest: otherTarget(to) });
        else setState({ kind: 'done', text: res.text, from: res.from, to, detected: from === 'auto' });
      },
      (e: unknown) => {
        if (ctl.signal.aborted || isAbort(e)) return;
        if (e instanceof TranslateError) setState({ kind: 'error', message: e.message, retry: e.kind !== 'noKey' });
        else setState({ kind: 'error', message: UNKNOWN_FAILURE, retry: true });
      },
    );
    return () => ctl.abort();
  }, [host, input, from, to, round]);

  const copy = useCallback(async () => {
    if (state.kind !== 'done') return;
    try {
      await navigator.clipboard.writeText(state.text);
      setCopied('ok');
    } catch {
      setCopied('failed');
    }
  }, [state]);
  useEffect(() => {
    if (!copied) return;
    const t = window.setTimeout(() => setCopied(null), COPIED_MS);
    return () => window.clearTimeout(t);
  }, [copied]);

  // ---- keyboard ----
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const inCard = !!ref.current?.contains(asNode(e.target));
      if (!inCard && isEditable(e.target)) return;
      if (e.key === 'Escape' && !e.isComposing) {
        e.preventDefault();
        e.stopPropagation();
        if (menuOpen) {
          setMenuOpen(false);
          moreRef.current?.focus();
        } else onClose();
      } else if (state.kind === 'done' && modChord(e) && e.key.toLowerCase() === 'c') {
        const sel = ref.current?.ownerDocument.getSelection();
        if (sel && !sel.isCollapsed) return; // the reader's own copy of what they selected
        e.preventDefault();
        void copy();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [menuOpen, state.kind, copy, onClose]);

  // Focus: into the card, onto each state's main control.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    (el.querySelector<HTMLElement>('[data-autofocus]') ?? el).focus({ preventScroll: true });
  }, [state.kind]);

  // ---- placement: like the selection menu ----
  const [pos, setPos] = useState<{ top: number; left: number; below: boolean } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const bounds = floatBounds(el);
    el.style.maxWidth = `${Math.max(0, bounds.right - bounds.left - 2 * FLOAT_INSET)}px`;
    const touch = coarsePointer(el);
    const placed = placeOver(rect, { width: el.offsetWidth, height: el.offsetHeight }, bounds, touch ? TOUCH_HANDLE_GAP : GAP, undefined, touch);
    const origin = fixedOrigin(el);
    const top = placed.top - origin.y;
    const left = placed.left - origin.x;
    setPos((p) => (p && p.top === top && p.left === left && p.below === placed.below ? p : { top, left, below: placed.below }));
  }, [rect, state, menuOpen]);
  const style: CSSProperties = pos
    ? { position: 'fixed', top: pos.top, left: pos.left }
    : { position: 'fixed', top: rect.bottom + GAP, left: rect.left, visibility: 'hidden' };

  // ---- what the head says: "English (detected) → 日本語" ----
  const shownFrom = state.kind === 'done' && state.from ? state.from : from === 'auto' ? null : from;
  const detected = state.kind === 'done' && state.detected && !!state.from;

  const more = (
    <button
      ref={moreRef}
      type="button"
      className="mn-tc-btn"
      aria-haspopup="true"
      aria-expanded={menuOpen}
      onClick={() => setMenuOpen((o) => !o)}
    >
      More <span aria-hidden="true">▾</span>
    </button>
  );

  let body: React.ReactNode;
  switch (state.kind) {
    case 'working':
      body = (
        <div className="mn-tc-working">
          <span className="mn-tc-bar" aria-hidden="true" />
          <span className="mn-tc-dim">Translating…</span>
        </div>
      );
      break;
    case 'done': {
      // A blank result has nothing to copy or keep.
      const blank = !state.text.trim();
      body = (
        <>
          {blank ? (
            <p className="mn-tc-message mn-tc-dim" tabIndex={-1} data-autofocus>
              No translation
            </p>
          ) : (
            <div className="mn-tc-text" lang={state.to} tabIndex={-1} data-autofocus aria-label={`Translation in ${name(state.to)}`}>
              {state.text}
            </div>
          )}
          {truncated && <p className="mn-tc-dim mn-tc-small">Only the first 5,000 characters were translated.</p>}
          <div className="mn-tc-actions">
            {!blank && (
              <button type="button" className="mn-tc-btn" aria-keyshortcuts="Control+C Meta+C" title={modHint('C')} onClick={() => void copy()}>
                {copied === 'ok' ? 'Copied' : copied === 'failed' ? "Couldn't copy" : 'Copy'}
              </button>
            )}
            {!blank && (
              <button type="button" className="mn-tc-btn" onClick={() => onSave(state.text)}>
                Save translation
              </button>
            )}
            {state.from && (
              <button
                type="button"
                className="mn-tc-btn"
                aria-label={`Swap: translate from ${name(state.to)} to ${name(state.from)}`}
                onClick={() => {
                  const was = state.from!;
                  setFrom(state.to);
                  setTo(was);
                }}
              >
                <span aria-hidden="true">⇄</span> Swap
              </button>
            )}
            <span className="mn-tc-spacer" />
            {more}
          </div>
        </>
      );
      break;
    }
    case 'same':
      body = (
        <>
          <p className="mn-tc-message" tabIndex={-1} data-autofocus={state.suggest ? undefined : true}>
            Already in {name(state.lang)}.
          </p>
          <div className="mn-tc-actions">
            {state.suggest && (
              <button
                type="button"
                className="mn-tc-btn mn-tc-primary"
                data-autofocus
                onClick={() => {
                  setFrom('auto');
                  setTo(state.suggest!);
                }}
              >
                Translate to {name(state.suggest)}
              </button>
            )}
            <span className="mn-tc-spacer" />
            {more}
          </div>
        </>
      );
      break;
    case 'error':
      body = (
        <>
          <p className="mn-tc-message mn-tc-error" role="alert" tabIndex={-1} data-autofocus={state.retry ? undefined : true}>
            {state.message}
          </p>
          <div className="mn-tc-actions">
            {state.retry && (
              <button type="button" className="mn-tc-btn mn-tc-primary" data-autofocus onClick={() => setRound((n) => n + 1)}>
                Retry
              </button>
            )}
            <span className="mn-tc-spacer" />
            {more}
          </div>
        </>
      );
      break;
  }

  return (
    <div
      ref={ref}
      className={pos?.below ? 'mn-tc below' : 'mn-tc'}
      style={style}
      role="dialog"
      aria-label="Translation"
      tabIndex={-1}
    >
      <div className="mn-tc-head">
        <h2 className="mn-tc-langs">
          {shownFrom ? name(shownFrom) : 'Auto'}
          {detected && <span className="mn-tc-detected"> (detected)</span>}
          <span aria-hidden="true"> → </span>
          <span className="mn-tc-sr"> to </span>
          {name(to)}
        </h2>
        <button type="button" className="mn-tc-close" aria-label="Close translation" onClick={onClose}>
          ×
        </button>
      </div>
      {body}
      {menuOpen && (
        <div className="mn-tc-menu">
          <label className="mn-tc-field">
            <span>From</span>
            <select className="dropdown" value={from} onChange={(e) => setFrom(e.target.value)}>
              <option value="auto">Auto</option>
              {languages.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.name}
                </option>
              ))}
            </select>
          </label>
          <label className="mn-tc-field">
            <span>To</span>
            <select className="dropdown" value={to} onChange={(e) => setTo(e.target.value)}>
              {languages.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.name}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="mn-tc-btn"
            disabled={to === defaultTo}
            onClick={() => {
              host.setTarget(to);
              setDefaultTo(to);
            }}
          >
            {to === defaultTo ? `${name(to)} is the default` : `Make ${name(to)} the default`}
          </button>
        </div>
      )}
      <p className="mn-tc-sr" role="status">
        {state.kind === 'working' ? 'Translating…' : state.kind === 'done' ? `Translated to ${name(state.to)}` : ''}
      </p>
    </div>
  );
}
