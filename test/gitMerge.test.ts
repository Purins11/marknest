/*
 * Stage 1's storage check, with real git: a sample note in two clones ("pc" and "phone"), each changed the
 * way Marknest changes it (or the way a person edits the text), committed, and merged with git itself —
 * by merge and by rebase. Whatever git does, after Marknest has read the result the note's text must be
 * both sides' text and its records both sides' records (each one's newer version).
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { HEADER, parseNote, writeNote } from '../src/store/format';
import { mergeRecords, stableJson } from '../src/store/merge';
import type { StoredRecord } from '../src/store/types';
import { ARTICLE, highlight, ISO } from './sample';

const root = mkdtempSync(join(tmpdir(), 'marknest-git-'));
// Removing the clones can take more than vitest's 10 s on Windows.
afterAll(() => rmSync(root, { recursive: true, force: true }), 60_000);

function git(cwd: string, ...args: string[]): { ok: boolean; out: string } {
  try {
    return { ok: true, out: execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) };
  } catch (e) {
    const err = e as { stdout?: string; stderr?: string };
    return { ok: false, out: `${err.stdout ?? ''}${err.stderr ?? ''}` };
  }
}

const NOTE = 'note.md';
let n = 0;

/** Two clones of a repo holding `text` as note.md. */
function devices(text: string) {
  const dir = join(root, String(n++));
  const pc = join(dir, 'pc');
  const phone = join(dir, 'phone');
  execFileSync('git', ['init', '-q', '-b', 'main', pc]);
  for (const [k, v] of [
    ['user.name', 'Test'],
    ['user.email', 'test@example.invalid'],
    ['core.autocrlf', 'false'],
    ['commit.gpgsign', 'false'],
  ])
    git(pc, 'config', k, v);
  writeFileSync(join(pc, NOTE), text);
  git(pc, 'add', NOTE);
  git(pc, 'commit', '-q', '-m', 'base');
  // Checked out as written (a global core.autocrlf would turn the clone's copy into CRLF before any config).
  execFileSync('git', ['-c', 'core.autocrlf=false', 'clone', '-q', pc, phone]);
  for (const [k, v] of [
    ['user.name', 'Test'],
    ['user.email', 'test@example.invalid'],
    ['core.autocrlf', 'false'],
    ['commit.gpgsign', 'false'],
  ])
    git(phone, 'config', k, v);
  const read = (d: string) => readFileSync(join(d, NOTE), 'utf8');
  const change = (d: string, fn: (t: string) => string) => {
    writeFileSync(join(d, NOTE), fn(read(d)));
    git(d, 'commit', '-q', '-am', 'change');
  };
  /** The phone's commits brought to the pc (merge or rebase); the note as git leaves it, and whether git stopped. */
  const sync = (how: 'merge' | 'rebase') => {
    git(pc, 'fetch', '-q', phone, 'main');
    const r = how === 'merge' ? git(pc, 'merge', '--no-edit', 'FETCH_HEAD') : git(pc, 'rebase', 'FETCH_HEAD');
    return { text: read(pc), conflict: !r.ok };
  };
  /**
   * sync, then what a person does at each stop with Marknest running: Marknest heals the note (when the
   * conflict is all its block's), the person adds it and lets git go on. Returns the final note.
   */
  const syncAndHeal = (how: 'merge' | 'rebase') => {
    let r = sync(how);
    let stops = 0;
    while (r.conflict) {
      const out = afterMarknest(r.text);
      if (out.blocked) return { text: r.text, stops, blocked: true };
      stops++;
      writeFileSync(join(pc, NOTE), out.text);
      git(pc, 'add', NOTE);
      const next = how === 'rebase' ? git(pc, '-c', 'core.editor=true', 'rebase', '--continue') : git(pc, 'commit', '-q', '--no-edit');
      r = { text: read(pc), conflict: !next.ok };
      if (stops > 5) throw new Error(`git kept stopping: ${next.out}`);
    }
    return { text: read(pc), stops, blocked: false };
  };
  return { pc, phone, change, sync, syncAndHeal };
}

/** What a device's Marknest does: puts records into the note's block. */
const put = (...records: StoredRecord[]) => (text: string) => {
  const p = parseNote(text);
  return writeNote(p, mergeRecords(p.records, records));
};

/** What Marknest makes of the merged note when it reads it (a conflict at the block is healed). */
function afterMarknest(text: string): { text: string; records: StoredRecord[]; blocked: boolean } {
  const p = parseNote(text);
  if (p.blocked) return { text, records: p.records, blocked: true };
  return { text: p.untidy ? writeNote(p, p.records) : text, records: p.records, blocked: false };
}

const bodyOf = (text: string) => (text.includes(HEADER) ? text.slice(0, text.indexOf(HEADER)) : text);
const sorted = (rs: readonly StoredRecord[]) => [...rs].map(stableJson).sort();
const hasMarkers = (t: string) => /^(<{7}|={7}|>{7})( |$)/m.test(t);

const WALK = 'We walked along the bank until the path turned away from the water. The heron did not move.';

// Real git runs several times per test: on Windows that can take longer than vitest's default 5 seconds.
describe.each(['merge', 'rebase'] as const)('two devices, synced by git %s', { timeout: 60_000 }, (how) => {
  it('each adds a highlight', () => {
    const base = put(highlight('40', 'river', 0), highlight('c0', 'heron', 0))(ARTICLE);
    const d = devices(base);
    d.change(d.pc, put(highlight('5a', 'map', 1)));
    d.change(d.phone, put(highlight('5b', 'pencil', 2)));
    const out = afterMarknest(d.sync(how).text);
    expect(out.blocked).toBe(false);
    expect(hasMarkers(out.text)).toBe(false);
    expect(out.records.map((r) => r.id).sort()).toEqual(['40', '5a', '5b', 'c0']);
    expect(bodyOf(out.text)).toBe(bodyOf(base));
  });

  it('each adds the note’s first highlight (both make the block)', () => {
    const d = devices(ARTICLE);
    d.change(d.pc, put(highlight('11', 'river', 1)));
    d.change(d.phone, put(highlight('22', 'heron', 2)));
    const r = d.sync(how);
    expect(r.conflict).toBe(true);
    const out = afterMarknest(r.text);
    expect(out.blocked).toBe(false);
    expect(hasMarkers(out.text)).toBe(false);
    expect(out.records.map((x) => x.id).sort()).toEqual(['11', '22']);
    expect(bodyOf(out.text)).toBe(`${ARTICLE}\n`);
  });

  it('both change the same highlight: the later change wins', () => {
    const base = put(highlight('40', 'river', 0))(ARTICLE);
    const d = devices(base);
    d.change(d.pc, put({ ...highlight('40', 'river', 0), color: 'blue', updatedAt: ISO(5) }));
    d.change(d.phone, put({ ...highlight('40', 'river', 0), color: 'pink', updatedAt: ISO(6) }));
    const out = afterMarknest(d.sync(how).text);
    expect(out.records).toHaveLength(1);
    expect(out.records[0].color).toBe('pink');
  });

  it('one deletes a highlight, the other changes it earlier: it stays deleted', () => {
    const base = put(highlight('40', 'river', 0))(ARTICLE);
    const d = devices(base);
    d.change(d.pc, put({ ...highlight('40', 'river', 0), color: 'green', updatedAt: ISO(3) }));
    d.change(d.phone, put({ id: '40', type: 'highlight', deleted: true, updatedAt: ISO(4) }));
    const out = afterMarknest(d.sync(how).text);
    expect(out.records).toEqual([{ id: '40', type: 'highlight', deleted: true, updatedAt: ISO(4) }]);
  });

  it('the text is edited on one side, a highlight added on the other: git merges it by itself', () => {
    const base = put(highlight('40', 'river', 0))(ARTICLE);
    const d = devices(base);
    d.change(d.pc, (t) => t.replace(WALK, 'We walked along the bank, slowly.'));
    d.change(d.phone, put(highlight('90', 'map', 1)));
    const r = d.sync(how);
    expect(r.conflict).toBe(false);
    expect(r.text).toContain('We walked along the bank, slowly.');
    expect(parseNote(r.text).records.map((x) => x.id).sort()).toEqual(['40', '90']);
  });

  it('text added at the end of a note without highlights on one side, its first highlight on the other', () => {
    const d = devices(ARTICLE);
    d.change(d.phone, (t) => `${t}A line written on the phone.\n`);
    d.change(d.pc, put(highlight('11', 'river', 1)));
    const out = afterMarknest(d.sync(how).text);
    expect(out.blocked).toBe(false);
    expect(hasMarkers(out.text)).toBe(false);
    expect(out.text).toContain('A line written on the phone.');
    expect(out.records.map((x) => x.id)).toEqual(['11']);
    expect(out.text.startsWith(ARTICLE)).toBe(true);
  });

  it('both edit the same sentence: git’s conflict is left for the person, and Marknest writes nothing', () => {
    const base = put(highlight('40', 'river', 0))(ARTICLE);
    const d = devices(base);
    d.change(d.pc, (t) => t.replace('The end of the walk.', 'The end of the walk, on the pc.'));
    d.change(d.phone, (t) => put(highlight('90', 'map', 1))(t.replace('The end of the walk.', 'The end of the walk, on the phone.')));
    const r = d.sync(how);
    expect(r.conflict).toBe(true);
    const p = parseNote(r.text);
    // Both versions of the sentence are still there, for the person to choose; the highlights still read.
    expect(r.text).toContain('on the pc.');
    expect(r.text).toContain('on the phone.');
    expect(p.records.map((x) => x.id).sort()).toEqual(['40', '90']);
  });
});

/** A small seeded random generator, so a failure can be replayed. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const TRIALS = 20;

describe('many random pairs of changes', () => {
  it('ends with both sides’ text and records every time', () => {
    const tally = { clean: 0, healed: 0, blocked: 0 };
    const rand = rng(20261226);
    const hex = () => Array.from({ length: 16 }, () => Math.floor(rand() * 16).toString(16)).join('');
    for (let trial = 0; trial < TRIALS; trial++) {
      const existing = Array.from({ length: Math.floor(rand() * 7) }, (_, i) => highlight(hex(), `word${i}`, 0));
      const base = existing.length ? put(...existing)(ARTICLE) : ARTICLE;
      const d = devices(base);
      const sides: StoredRecord[][] = [[], []];
      [d.pc, d.phone].forEach((dir, side) => {
        const recs: StoredRecord[] = [];
        for (let k = 0; k < 1 + Math.floor(rand() * 2); k++) recs.push(highlight(hex(), `new${side}${k}`, 10 + side));
        if (existing.length && rand() < 0.5) {
          const e = existing[Math.floor(rand() * existing.length)];
          recs.push(rand() < 0.5 ? { ...e, color: side ? 'pink' : 'blue', updatedAt: ISO(20 + side) } : { id: e.id, type: 'highlight', deleted: true, updatedAt: ISO(20 + side) });
        }
        sides[side] = recs;
        d.change(dir, put(...recs));
      });
      // Sometimes the text changes too: the pc edits a paragraph, the phone adds one at the end.
      const editText = rand() < 0.5;
      if (editText) {
        d.change(d.pc, (t) => t.replace(WALK, 'We walked along the bank, slowly.'));
        d.change(d.phone, (t) => t.replace('The end of the walk.\n', 'The end of the walk.\n\nA line written on the phone.\n'));
      }
      const r = d.syncAndHeal(trial % 2 ? 'rebase' : 'merge');
      const out = afterMarknest(r.text);
      if (r.blocked) tally.blocked++;
      else if (r.stops) tally.healed++;
      else tally.clean++;
      expect(r.blocked, `trial ${trial}`).toBe(false);
      expect(hasMarkers(out.text), `trial ${trial}`).toBe(false);
      expect(sorted(out.records), `trial ${trial}`).toEqual(sorted(mergeRecords(existing, sides[0], sides[1])));
      if (editText) {
        expect(out.text, `trial ${trial}`).toContain('We walked along the bank, slowly.');
        expect(out.text, `trial ${trial}`).toContain('A line written on the phone.');
        expect(out.text.split('A line written on the phone.').length, `trial ${trial}`).toBe(2);
      } else expect(bodyOf(out.text), `trial ${trial}`).toBe(existing.length ? bodyOf(base) : `${ARTICLE}\n`);
      // Read again, the healed note needs nothing more.
      expect(parseNote(out.text).untidy, `trial ${trial}`).toBe(false);
    }
    console.log(`git ${tally.clean}× merged by itself, ${tally.healed}× stopped and Marknest healed it, ${tally.blocked}× left for the person`);
    expect(tally.clean + tally.healed).toBe(TRIALS);
  }, 300000);
});
