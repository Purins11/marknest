import { mergeRecords, stableJson } from './merge';
import type { StoredRecord } from './types';

/*
 * Marknest keeps a note's highlights and notes in one block at the end of the note, inside an Obsidian
 * comment, so the note reads the same with or without the plugin:
 *
 *   %% marknest v1 · Highlights and notes by the Marknest plugin. Deleting this block deletes them.
 *   {"id":"0f3a…","type":"highlight",…}
 *   {"id":"7c1e…","type":"highlight",…}
 *   %%
 *
 * - The note's own text is never changed: only this block is written.
 * - One record per line, sorted by its random id: two devices that each add one usually change different
 *   lines, so git merges them by itself. The header and the closing line keep the block's edits apart from
 *   edits to the text above or below it.
 * - When git does stop with conflict markers and every conflict touches only this block, the block is
 *   rebuilt from both sides (each record's newer version wins) and the markers go. A conflict that also
 *   holds the note's own text is left for the person to resolve, and nothing is written until then.
 * - A deletion stays as a short record (id, time, `deleted`) for TOMBSTONE_DAYS, so the deleted record
 *   doesn't come back from an older copy.
 * - `%` is written as \u0025 inside the JSON, so a record can never close the comment early.
 */

export const HEADER = '%% marknest v1 · Highlights and notes by the Marknest plugin. Deleting this block deletes them.';
export const CLOSE = '%%';
export const TOMBSTONE_DAYS = 60;

const HEADER_RE = /^%% marknest v\d+(?:\s|$)/;
const CLOSE_RE = /^%%\s*$/;
const RECORD_RE = /^\{.*\}\s*$/;
const START_RE = /^<{7}(?: |$)/;
const BASE_RE = /^\|{7}(?: |$)/;
const SEP_RE = /^={7}\s*$/;
const END_RE = /^>{7}(?: |$)/;

type Kind = 'header' | 'close' | 'record' | 'blank' | 'marker' | 'other';

function kindOf(line: string): Kind {
  if (HEADER_RE.test(line)) return 'header';
  if (CLOSE_RE.test(line)) return 'close';
  if (RECORD_RE.test(line)) return 'record';
  if (line.trim() === '') return 'blank';
  if (START_RE.test(line) || BASE_RE.test(line) || SEP_RE.test(line) || END_RE.test(line)) return 'marker';
  return 'other';
}

/** A git conflict: line indexes of its markers (base and sep are -1 when absent). */
interface Hunk {
  start: number;
  base: number;
  sep: number;
  end: number;
}

/**
 * The note's git conflicts (complete ones: git always writes all three markers), and the marker-like lines
 * that are part of none (a nested quote `>>>>>>> …`, an example in a code block). Only the ones at the
 * block count for anything.
 */
function hunksOf(lines: readonly string[]): { hunks: Hunk[]; stray: number[] } {
  const hunks: Hunk[] = [];
  const stray: number[] = [];
  let open: Hunk | null = null;
  lines.forEach((line, i) => {
    if (START_RE.test(line)) {
      if (open) stray.push(open.start);
      open = { start: i, base: -1, sep: -1, end: -1 };
    } else if (open && BASE_RE.test(line)) open.base = i;
    else if (open && SEP_RE.test(line)) open.sep = i;
    else if (open && END_RE.test(line)) {
      if ((open as Hunk).sep >= 0) hunks.push({ ...(open as Hunk), end: i });
      else stray.push((open as Hunk).start, i);
      open = null;
    } else if (BASE_RE.test(line) || END_RE.test(line)) stray.push(i);
  });
  if (open) stray.push((open as Hunk).start);
  return { hunks, stray };
}

export interface ParsedNote {
  /** The note's lines, without line endings (and without the empty string after a final newline). */
  lines: string[];
  eol: '\n' | '\r\n';
  finalNewline: boolean;
  /** Every record of the block, one per id (both sides of a conflict merged). */
  records: StoredRecord[];
  /** Lines inside the block that aren't records (a person typed there): kept as they are. */
  extra: string[];
  /** The block's first and last line, or null when the note has none. */
  region: { start: number; end: number } | null;
  /** The block held conflict markers, more than one header, or the same id twice: worth rewriting. */
  untidy: boolean;
  /** Why the note must not be written now (a git conflict that holds the note's own text), or null. */
  blocked: string | null;
}

export const BLOCKED_CONFLICT = 'This note has a git conflict next to its highlights. Resolve it, and Marknest saves again.';

function parseRecord(line: string): StoredRecord | null {
  try {
    const v = JSON.parse(line) as unknown;
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
    const r = v as StoredRecord;
    return typeof r.id === 'string' && r.id.length > 0 ? r : null;
  } catch {
    return null;
  }
}

const OURS: ReadonlySet<Kind> = new Set(['header', 'close', 'record', 'blank']);
const isBlockLine = (l: string) => ['header', 'record'].includes(kindOf(l));

/** A conflict side as the note's text followed by Marknest's block lines (either may be empty), or null. */
function splitSide(side: readonly string[]): { text: string[]; block: string[] } | null {
  let j = side.length;
  while (j > 0 && OURS.has(kindOf(side[j - 1]))) j--;
  let block = side.slice(j);
  if (!block.some(isBlockLine)) {
    j = side.length;
    block = [];
  }
  const text = side.slice(0, j);
  if (text.some((l) => ['header', 'record', 'close', 'marker'].includes(kindOf(l)))) return null;
  return { text, block };
}

/**
 * A conflict between the note's text added on one side only and Marknest's block lines (one device added
 * text at the end, the other its first highlight, say) keeps everything: that text, then the block lines of
 * both sides (merged by the reading that follows). A side whose text part is blank changed no text of the
 * note: a non-blank line there would be the base's text, unchanged. Conflicts with text on both sides are
 * the person's to resolve and are left alone.
 */
function resolveSplitConflicts(input: string[]): { lines: string[]; resolved: boolean } {
  const { hunks } = hunksOf(input);
  if (hunks.length === 0) return { lines: input, resolved: false };
  const lines = [...input];
  let resolved = false;
  for (const h of [...hunks].reverse()) {
    const a = splitSide(lines.slice(h.start + 1, h.base >= 0 ? h.base : h.sep));
    const b = splitSide(lines.slice(h.sep + 1, h.end));
    if (!a || !b) continue;
    const textA = a.text.some((l) => l.trim() !== '');
    const textB = b.text.some((l) => l.trim() !== '');
    // Text on both sides: the person's. Text on neither: only block lines, which the reading merges.
    if (textA === textB) continue;
    if (!a.block.length && !b.block.length) continue;
    lines.splice(h.start, h.end - h.start + 1, ...(textA ? a.text : b.text), ...a.block, ...b.block);
    resolved = true;
  }
  return { lines, resolved };
}

/** Reads a note's Marknest block (if any). Never throws: a malformed line is kept as an extra line. */
export function parseNote(text: string): ParsedNote {
  const eol: '\n' | '\r\n' = text.includes('\r\n') ? '\r\n' : '\n';
  const split = text.split(/\r?\n/);
  const finalNewline = split.length > 1 && split[split.length - 1] === '';
  if (finalNewline) split.pop();
  const { lines, resolved } = resolveSplitConflicts(split);
  const empty: ParsedNote = { lines, eol, finalNewline, records: [], extra: [], region: null, untidy: resolved, blocked: null };

  const first = lines.findIndex((l) => HEADER_RE.test(l));
  if (first < 0) return empty;
  const kinds = lines.map(kindOf);

  // Back from the first header over the markers of a conflict that begins just above it (not over the end
  // of one that closes there: that conflict is the note's text, above the block).
  let start = first;
  for (let i = first - 1; i >= 0 && (kinds[i] === 'blank' || (kinds[i] === 'marker' && !END_RE.test(lines[i]))); i--) {
    if (kinds[i] === 'marker') start = i;
  }

  // Forward: inside a block everything is the block's; after its closing line only blank lines, markers
  // and another header (the other side of a conflict) continue it.
  let end = first;
  let inside = true;
  for (let i = first + 1; i < lines.length; i++) {
    const k = kinds[i];
    if (inside) {
      if (k === 'close') inside = false;
      if (k !== 'blank') end = i;
    } else if (k === 'header') {
      inside = true;
      end = i;
    } else if (k === 'marker') end = i;
    else if (k !== 'blank') break;
  }

  const { hunks, stray } = hunksOf(lines);
  const touching = hunks.filter((h) => h.end >= start && h.start <= end);
  const contained = touching.every((h) => h.start >= start && h.end <= end);
  const strayInside = stray.some((i) => i >= start && i <= end);
  const blocked = !contained || strayInside ? BLOCKED_CONFLICT : null;

  // Lines of a conflict's common base (diff3 style) are neither side's: skipped.
  const inBase = (i: number) => touching.some((h) => h.base >= 0 && i > h.base && i < (h.sep >= 0 ? h.sep : h.end));
  const found: StoredRecord[] = [];
  const extra: string[] = [];
  let headers = 0;
  let markers = 0;
  for (let i = start; i <= end; i++) {
    const k = kinds[i];
    if (k === 'header') headers++;
    else if (k === 'marker') markers++;
    if (inBase(i) || k === 'header' || k === 'close' || k === 'blank' || k === 'marker') continue;
    const r = k === 'record' ? parseRecord(lines[i]) : null;
    if (r) found.push(r);
    else if (!extra.includes(lines[i])) extra.push(lines[i]);
  }
  const records = mergeRecords(found);
  const untidy = resolved || markers > 0 || headers > 1 || records.length !== found.length;
  return { lines, eol, finalNewline, records, extra, region: { start, end }, untidy, blocked };
}

/** One record as its line: id first, then type, then the rest by name; `%` and line separators escaped. */
export function recordLine(r: StoredRecord): string {
  const { id, type, ...rest } = r;
  const ordered: Record<string, unknown> = { id };
  if (type !== undefined) ordered.type = type;
  for (const k of Object.keys(rest).sort()) if (rest[k] !== undefined) ordered[k] = rest[k];
  return JSON.stringify(ordered).replace(/%/g, '\\u0025').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

const byId = (a: StoredRecord, b: StoredRecord) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** Records worth keeping: deletions older than TOMBSTONE_DAYS before `now` are dropped. */
export function pruneTombstones(records: readonly StoredRecord[], now: Date): StoredRecord[] {
  const cutoff = new Date(now.getTime() - TOMBSTONE_DAYS * 86400000).toISOString();
  return records.filter((r) => !r.deleted || (typeof r.updatedAt === 'string' && r.updatedAt >= cutoff));
}

/** The block's lines for these records (sorted by id), or none when there is nothing to keep. */
export function blockLines(records: readonly StoredRecord[], extra: readonly string[] = []): string[] {
  if (records.length === 0 && extra.length === 0) return [];
  return [HEADER, ...[...records].sort(byId).map(recordLine), ...extra, CLOSE];
}

/**
 * The note's text with its block holding `records` (and the extra lines it had). The note's own lines are
 * kept byte for byte. A note without a block gets one at its end, after a blank line; a block with nothing
 * left in it goes, with the blank line before it when the block was the note's end.
 */
export function writeNote(parsed: ParsedNote, records: readonly StoredRecord[]): string {
  if (parsed.blocked) throw new Error(parsed.blocked);
  const block = blockLines(records, parsed.extra);
  let lines: string[];
  let finalNewline = parsed.finalNewline;
  if (parsed.region) {
    const before = parsed.lines.slice(0, parsed.region.start);
    const after = parsed.lines.slice(parsed.region.end + 1);
    if (block.length === 0 && after.every((l) => l.trim() === '')) {
      while (before.length && before[before.length - 1].trim() === '') before.pop();
      lines = before;
    } else {
      lines = [...before, ...block, ...after];
    }
  } else if (block.length === 0) {
    return parsed.lines.join(parsed.eol) + (parsed.finalNewline ? parsed.eol : '');
  } else {
    const body = [...parsed.lines];
    const lastBlank = body.length === 0 || body[body.length - 1].trim() === '';
    lines = lastBlank ? [...body, ...block] : [...body, '', ...block];
    finalNewline = true;
  }
  if (lines.length === 0) return '';
  return lines.join(parsed.eol) + (finalNewline ? parsed.eol : '');
}

/** True when two record lists hold the same records (order aside). */
export function sameRecords(a: readonly StoredRecord[], b: readonly StoredRecord[]): boolean {
  if (a.length !== b.length) return false;
  const key = (l: readonly StoredRecord[]) => [...l].sort(byId).map(stableJson).join('\n');
  return key(a) === key(b);
}

/** Quick test: the text has a Marknest block and git conflict markers (worth a full read). */
export function mayNeedRepair(text: string): boolean {
  return text.includes('%% marknest v') && /^(<{7}|={7}|>{7})( |$)/m.test(text);
}
