// The empty-thought clean-up is Readside's (https://github.com/bilskyi/obsidian-readside),
// src/features/reader/useNewThoughts.ts. Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
import type { Draft } from '../reader/session';
import type { NoteStore } from '../store/noteStore';
import { asHighlight, asThought, type Highlight, type Thought } from '../store/types';

const nowIso = () => new Date().toISOString();

/**
 * A thought just made, left empty: it is removed, and the highlight made only for it goes too when nobody
 * changed that highlight since (one that was already there, or was recoloured, was made on purpose and
 * stays). Returns the undo, or null when nothing was removed (the thought has text, or is gone already).
 */
export function discardIfEmpty(store: NoteStore, path: string, draft: Draft): (() => void) | null {
  const records = store.records(path);
  const t = records.map(asThought).find((x): x is Thought => x?.id === draft.thoughtId);
  if (!t || t.body.trim() !== '') return null;
  const now = nowIso();
  const h = draft.highlight
    ? records.map(asHighlight).find((x): x is Highlight => x?.id === draft.highlight!.id && x.updatedAt === draft.highlight!.updatedAt)
    : undefined;
  store.put(path, { id: t.id, type: 'thought', deleted: true, updatedAt: now }, ...(h ? [{ id: h.id, type: 'highlight', deleted: true as const, updatedAt: now }] : []));
  return () => {
    const back = nowIso();
    store.put(path, { ...t, updatedAt: back }, ...(h ? [{ ...h, updatedAt: back }] : []));
  };
}

/** Deletes a thought; returns its undo. */
export function deleteThought(store: NoteStore, path: string, t: Thought): () => void {
  store.put(path, { id: t.id, type: 'thought', deleted: true, updatedAt: nowIso() });
  return () => store.put(path, { ...t, updatedAt: nowIso() });
}

/** Deletes a highlight (its thoughts stay, in its place); returns its undo. */
export function deleteHighlight(store: NoteStore, path: string, h: Highlight): () => void {
  store.put(path, { id: h.id, type: 'highlight', deleted: true, updatedAt: nowIso() });
  return () => store.put(path, { ...h, updatedAt: nowIso() });
}
