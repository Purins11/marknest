import { describe, expect, it, vi } from 'vitest';
import { BLOCKED_CONFLICT, CLOSE, HEADER, parseNote, recordLine, writeNote } from '../src/store/format';
import { NoteStore, type NoteIO } from '../src/store/noteStore';
import { ARTICLE, highlight } from './sample';

function fakeVault(files: Record<string, string>) {
  const notices: string[] = [];
  let writes = 0;
  const io: NoteIO = {
    read: async (p) => {
      if (!(p in files)) throw new Error('missing');
      return files[p];
    },
    process: async (p, fn) => {
      const next = fn(files[p]);
      if (next !== files[p]) {
        files[p] = next;
        writes++;
      }
    },
    notice: (m) => notices.push(m),
    now: () => new Date('2026-12-26T12:00:00Z'),
  };
  return { io, files, notices, writes: () => writes };
}

describe('NoteStore', () => {
  it('writes a put soon after, into the note’s block, and the note text stays', async () => {
    vi.useFakeTimers();
    const v = fakeVault({ 'a.md': ARTICLE });
    const store = new NoteStore(v.io);
    await store.load('a.md');
    store.put('a.md', highlight('aa', 'heron'));
    expect(store.records('a.md').map((r) => r.id)).toEqual(['aa']);
    expect(v.writes()).toBe(0);
    await vi.advanceTimersByTimeAsync(300);
    expect(v.writes()).toBe(1);
    expect(v.files['a.md'].startsWith(ARTICLE)).toBe(true);
    expect(parseNote(v.files['a.md']).records.map((r) => r.id)).toEqual(['aa']);
    vi.useRealTimers();
  });

  it('a write keeps what another device put in the note meanwhile', async () => {
    const v = fakeVault({ 'a.md': ARTICLE });
    const store = new NoteStore(v.io);
    await store.load('a.md');
    // git brings the phone's highlight; this device hasn't read it yet.
    v.files['a.md'] = writeNote(parseNote(ARTICLE), [highlight('ph', 'river')]);
    store.put('a.md', highlight('pc', 'heron'));
    await store.flush('a.md');
    expect(parseNote(v.files['a.md']).records.map((r) => r.id).sort()).toEqual(['pc', 'ph']);
    expect(store.records('a.md').map((r) => r.id).sort()).toEqual(['pc', 'ph']);
  });

  it('reading a changed note tells the views; reading the same records again does not', async () => {
    const v = fakeVault({ 'a.md': ARTICLE });
    const store = new NoteStore(v.io);
    await store.load('a.md');
    const seen = vi.fn();
    store.subscribe('a.md', seen);
    v.files['a.md'] = writeNote(parseNote(ARTICLE), [highlight('ph', 'river')]);
    await store.reload('a.md');
    expect(seen).toHaveBeenCalledTimes(1);
    await store.reload('a.md');
    expect(seen).toHaveBeenCalledTimes(1);
  });

  it('a git conflict holding the note’s text: nothing is written, the change waits, and goes in once resolved', async () => {
    const text = `${ARTICLE.replace('The end of the walk.\n', '')}<<<<<<< HEAD\nThe end of the walk.\n=======\nThe end, on the phone.\n>>>>>>> phone\n\n${HEADER}\n${recordLine(highlight('aa', 'river'))}\n${CLOSE}\n`;
    // The conflict is just above the block (separated by a blank line), so it touches no block line: writable.
    expect(parseNote(text).blocked).toBeNull();
    const touching = `${ARTICLE.replace('The end of the walk.\n', '')}<<<<<<< HEAD\nThe end of the walk.\n${HEADER}\n${recordLine(highlight('aa', 'river'))}\n${CLOSE}\n=======\nThe end, on the phone.\n>>>>>>> phone\n`;
    const v = fakeVault({ 'a.md': touching });
    const store = new NoteStore(v.io);
    await store.load('a.md');
    expect(v.notices).toEqual([`Marknest: ${BLOCKED_CONFLICT}`]);
    store.put('a.md', highlight('bb', 'heron'));
    await store.flush('a.md');
    expect(v.files['a.md']).toBe(touching);
    expect(v.notices).toHaveLength(1);
    // The person resolves it (keeps the phone's sentence and the block); the waiting change is written.
    v.files['a.md'] = `${ARTICLE.replace('The end of the walk.\n', '')}The end, on the phone.\n\n${HEADER}\n${recordLine(highlight('aa', 'river'))}\n${CLOSE}\n`;
    await store.reload('a.md');
    await store.flush('a.md');
    expect(parseNote(v.files['a.md']).records.map((r) => r.id).sort()).toEqual(['aa', 'bb']);
    expect(v.files['a.md']).toContain('The end, on the phone.');
  });

  it('repair: a block git left with markers is written clean, without the note being open', async () => {
    const conflicted = `${ARTICLE}\n${HEADER}\n<<<<<<< HEAD\n${recordLine(highlight('11', 'river'))}\n=======\n${recordLine(highlight('22', 'heron'))}\n>>>>>>> phone\n${CLOSE}\n`;
    const v = fakeVault({ 'a.md': conflicted, 'b.md': ARTICLE });
    const store = new NoteStore(v.io);
    expect(await store.repair('a.md')).toBe(true);
    expect(v.files['a.md']).toBe(`${ARTICLE}\n${HEADER}\n${recordLine(highlight('11', 'river'))}\n${recordLine(highlight('22', 'heron'))}\n${CLOSE}\n`);
    expect(await store.repair('b.md')).toBe(false);
    expect(v.files['b.md']).toBe(ARTICLE);
  });
});
