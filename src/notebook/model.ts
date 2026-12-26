// The notebook's order is Readside's (https://github.com/bilskyi/obsidian-readside),
// src/features/notebook/notebookModel.ts. Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
import type { Highlight, Thought } from '../store/types';

/** Where a highlight or thought is in the rendered note: its block (paragraph) and offset there. */
export interface Placed {
  block: number;
  start: number;
}

export interface NotebookInput {
  highlights: readonly Highlight[];
  thoughts: readonly Thought[];
  /** Where each one was found, by id; null when the note is not open in a reading view (no places known). */
  place: ReadonlyMap<string, Placed> | null;
  /** The heading each block is under ('' before the first heading), by block index. */
  sections: readonly string[];
}

export type Entry =
  | { kind: 'highlight'; h: Highlight; placed: boolean }
  /** `anchor`: the highlight it hangs off, when that highlight is still there. */
  | { kind: 'thought'; t: Thought; anchor: Highlight | null; placed: boolean };

export interface Group {
  key: string;
  label: string;
  entries: Entry[];
}

const byCreated = <T extends { createdAt: string; id: string }>(a: T, b: T) =>
  a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

export const isGeneral = (t: Thought) => !t.on && !t.at;

/**
 * The notebook in reading order (as in Readside): general thoughts first; then one group per section of
 * the note, in order, with each highlight followed by its thoughts and a paragraph's own thoughts after
 * that paragraph's highlights; then "Unanchored": what is no longer found in the text (its words were
 * edited away), kept and shown, not lost. With no places known (the note is not in a reading view):
 * everything else in the order it was made.
 */
export function notebookGroups({ highlights, thoughts, place, sections }: NotebookInput): Group[] {
  const live = new Map(highlights.map((h) => [h.id, h]));
  const general = thoughts.filter(isGeneral).sort(byCreated);
  const onHighlight = new Map<string, Thought[]>();
  const standalone: Thought[] = [];
  for (const t of thoughts) {
    if (isGeneral(t)) continue;
    if (t.on && live.has(t.on)) {
      const list = onHighlight.get(t.on) ?? [];
      list.push(t);
      onHighlight.set(t.on, list);
    } else standalone.push(t);
  }
  const withThoughts = (h: Highlight, placed: boolean): Entry[] => [
    { kind: 'highlight', h, placed },
    ...(onHighlight.get(h.id) ?? []).sort(byCreated).map((t): Entry => ({ kind: 'thought', t, anchor: h, placed })),
  ];

  const groups: Group[] = [];
  const push = (key: string, label: string, entries: Entry[]) => {
    if (entries.length) groups.push({ key, label, entries });
  };
  push('general', 'General', general.map((t) => ({ kind: 'thought', t, anchor: null, placed: false })));

  if (!place) {
    const items = [...highlights.map((h) => ({ h })), ...standalone.map((t) => ({ t }))].sort((a, b) =>
      byCreated('h' in a ? a.h : a.t, 'h' in b ? b.h : b.t),
    );
    push(
      'all',
      'In this note',
      items.flatMap((x): Entry[] => ('h' in x ? withThoughts(x.h, false) : [{ kind: 'thought', t: x.t, anchor: null, placed: false }])),
    );
    return groups;
  }

  type Item = { at: Placed; order: number; entries: Entry[] };
  const placed: Item[] = [];
  const unanchored: Entry[] = [];
  for (const h of [...highlights].sort(byCreated)) {
    const at = place.get(h.id);
    if (at) placed.push({ at, order: 0, entries: withThoughts(h, true) });
    else unanchored.push(...withThoughts(h, false));
  }
  for (const t of [...standalone].sort(byCreated)) {
    const at = place.get(t.id);
    // A paragraph's thought goes after that paragraph's highlights.
    if (at) placed.push({ at: t.on ? at : { block: at.block, start: Number.POSITIVE_INFINITY }, order: 1, entries: [{ kind: 'thought', t, anchor: null, placed: true }] });
    else unanchored.push({ kind: 'thought', t, anchor: null, placed: false });
  }
  placed.sort((a, b) => a.at.block - b.at.block || a.at.start - b.at.start || a.order - b.order);

  let current: Group | null = null;
  for (const item of placed) {
    const label = sections[item.at.block] ?? '';
    if (!current || current.label !== label) {
      current = { key: `s${item.at.block}:${label}`, label, entries: [] };
      groups.push(current);
    }
    current.entries.push(...item.entries);
  }
  push('unanchored', 'Unanchored', unanchored);
  return groups;
}

/** How many highlights and thoughts the groups hold. */
export function entryCount(groups: readonly Group[]): number {
  return groups.reduce((n, g) => n + g.entries.length, 0);
}
