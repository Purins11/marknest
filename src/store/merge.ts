// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), a personal fork's
// obsidian/src/store/mergeBook.ts: stableJson and the symmetric choice between two versions.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
import type { StoredRecord } from './types';

/** JSON with object keys sorted: equal content gives equal text whatever the key order. */
export function stableJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableJson(o[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v) ?? 'null';
}

const timeOf = (r: StoredRecord) => (typeof r.updatedAt === 'string' ? r.updatedAt : '');

/**
 * Of two versions of one record, the one to keep: the later `updatedAt`; on a tie the one with more in it,
 * then the larger text. Symmetric, so both devices pick the same and nothing goes back and forth.
 */
export function pickRecord(a: StoredRecord, b: StoredRecord): StoredRecord {
  const ta = timeOf(a);
  const tb = timeOf(b);
  if (ta !== tb) return ta > tb ? a : b;
  const ja = stableJson(a);
  const jb = stableJson(b);
  if (ja.length !== jb.length) return ja.length > jb.length ? a : b;
  return ja >= jb ? a : b;
}

/** All records of every list, one per id: for an id in several, the version pickRecord keeps. */
export function mergeRecords(...lists: readonly (readonly StoredRecord[])[]): StoredRecord[] {
  const byId = new Map<string, StoredRecord>();
  for (const list of lists) {
    for (const r of list) {
      const had = byId.get(r.id);
      byId.set(r.id, had ? pickRecord(had, r) : r);
    }
  }
  return [...byId.values()];
}

/** A fresh record id: 16 random hex digits. Random, so new records land all over the sorted block. */
export function newId(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}
