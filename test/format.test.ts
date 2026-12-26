import { describe, expect, it } from 'vitest';
import { BLOCKED_CONFLICT, CLOSE, HEADER, parseNote, pruneTombstones, recordLine, writeNote } from '../src/store/format';
import { mergeRecords, pickRecord } from '../src/store/merge';
import { ARTICLE, highlight, ISO } from './sample';

const body = (text: string) => text.slice(0, text.indexOf(HEADER));

describe('the block', () => {
  it('a note without one reads as empty, and gets one at its end after a blank line', () => {
    const p = parseNote(ARTICLE);
    expect(p.region).toBeNull();
    expect(p.records).toEqual([]);
    const out = writeNote(p, [highlight('b1', 'heron')]);
    expect(out.startsWith(ARTICLE)).toBe(true);
    expect(out.slice(ARTICLE.length)).toBe(`\n${HEADER}\n${recordLine(highlight('b1', 'heron'))}\n${CLOSE}\n`);
  });

  it('reads back what was written; lines are sorted by id; the note text is kept byte for byte', () => {
    const recs = [highlight('f0', 'river'), highlight('0a', 'heron'), highlight('77', 'map')];
    const out = writeNote(parseNote(ARTICLE), recs);
    const p = parseNote(out);
    expect(p.untidy).toBe(false);
    expect(p.records.map((r) => r.id).sort()).toEqual(['0a', '77', 'f0']);
    const lines = out.split('\n');
    const ids = lines.filter((l) => l.startsWith('{')).map((l) => JSON.parse(l).id);
    expect(ids).toEqual(['0a', '77', 'f0']);
    expect(body(out)).toBe(`${ARTICLE}\n`);
    // Written again with the same records: the same text.
    expect(writeNote(p, p.records)).toBe(out);
  });

  it('a note’s own %% comment, before or after the block, is not the block', () => {
    const withTail = `${writeNote(parseNote(ARTICLE), [highlight('aa', 'heron')])}\n%%\nMine, after it.\n%%\n\nMore text.\n`;
    const p = parseNote(withTail);
    expect(p.records.map((r) => r.id)).toEqual(['aa']);
    const out = writeNote(p, [...p.records, highlight('bb', 'map')]);
    expect(out.endsWith('\n%%\nMine, after it.\n%%\n\nMore text.\n')).toBe(true);
    expect(out.startsWith(ARTICLE)).toBe(true);
  });

  it('% in a record is escaped, so the comment cannot close early', () => {
    const r = { ...highlight('c1', '100%%'), note: 'note with %% inside\nand a second line' };
    const line = recordLine(r);
    expect(line).not.toContain('%');
    expect(line).not.toContain('\n');
    const p = parseNote(writeNote(parseNote('Text 100%% sure.\n'), [r]));
    expect(p.records[0]).toEqual(r);
  });

  it('keeps CRLF notes CRLF', () => {
    const crlf = ARTICLE.replace(/\n/g, '\r\n');
    const out = writeNote(parseNote(crlf), [highlight('d1', 'heron')]);
    expect(out.startsWith(crlf)).toBe(true);
    expect(out.replace(/\r\n/g, '')).not.toContain('\n');
  });

  it('a block with nothing left goes, with the blank line before it', () => {
    const out = writeNote(parseNote(ARTICLE), [highlight('e1', 'heron')]);
    expect(writeNote(parseNote(out), [])).toBe(ARTICLE);
  });

  it('a line typed inside the block is kept', () => {
    const out = writeNote(parseNote(ARTICLE), [highlight('e1', 'heron')]).replace(/%%\n$/, 'typed by hand\n%%\n');
    const p = parseNote(out);
    expect(p.extra).toEqual(['typed by hand']);
    expect(writeNote(p, [...p.records, highlight('e2', 'map')])).toContain('typed by hand');
  });

  it('a note ending without a newline gets the block after one', () => {
    const out = writeNote(parseNote('Just a line'), [highlight('z1', 'line')]);
    expect(out).toBe(`Just a line\n\n${HEADER}\n${recordLine(highlight('z1', 'line'))}\n${CLOSE}\n`);
  });
});

describe('versions and deletions', () => {
  it('the newer version of a record wins, whichever side has it', () => {
    const old = highlight('a', 'heron', 1);
    const recolored = { ...old, color: 'blue', updatedAt: ISO(2) };
    expect(pickRecord(old, recolored)).toBe(recolored);
    expect(pickRecord(recolored, old)).toBe(recolored);
  });

  it('a deletion newer than a change wins; an undo newer than the deletion wins back', () => {
    const h = highlight('a', 'heron', 1);
    const del = { id: 'a', type: 'highlight', deleted: true as const, updatedAt: ISO(3) };
    expect(mergeRecords([{ ...h, updatedAt: ISO(2) }], [del])).toEqual([del]);
    const undo = { ...h, updatedAt: ISO(4) };
    expect(mergeRecords([del], [undo])).toEqual([undo]);
  });

  it('a tie is broken the same way on both sides', () => {
    const a = { ...highlight('a', 'heron', 1), color: 'green' };
    const b = { ...highlight('a', 'heron', 1), color: 'pink' };
    expect(pickRecord(a, b)).toBe(pickRecord(b, a));
  });

  it('deletions older than 60 days are dropped when written', () => {
    const now = new Date(ISO(0));
    const old = { id: 'o', deleted: true as const, updatedAt: new Date(now.getTime() - 61 * 86400000).toISOString() };
    const recent = { id: 'r', deleted: true as const, updatedAt: new Date(now.getTime() - 59 * 86400000).toISOString() };
    expect(pruneTombstones([old, recent, highlight('h', 'x')], now).map((r) => r.id)).toEqual(['r', 'h']);
  });
});

describe('git conflicts', () => {
  const base = writeNote(parseNote(ARTICLE), [highlight('40', 'river', 1), highlight('c0', 'heron', 1)]);
  const [head, block] = [body(base), base.slice(body(base).length)];
  const line = (r: object) => recordLine(r as never);

  it('inside the block: both sides are kept, the markers go, the note text stays', () => {
    const conflicted = `${head}${HEADER}\n${line(highlight('40', 'river', 1))}\n<<<<<<< HEAD\n${line(highlight('80', 'map', 2))}\n=======\n${line(highlight('90', 'pencil', 3))}\n>>>>>>> phone\n${line(highlight('c0', 'heron', 1))}\n${CLOSE}\n`;
    const p = parseNote(conflicted);
    expect(p.blocked).toBeNull();
    expect(p.untidy).toBe(true);
    expect(p.records.map((r) => r.id).sort()).toEqual(['40', '80', '90', 'c0']);
    const out = writeNote(p, p.records);
    expect(out).not.toMatch(/^(<{7}|={7}|>{7})/m);
    expect(body(out)).toBe(head);
  });

  it('the same record changed on both sides: the newer change wins', () => {
    const conflicted = `${head}${HEADER}\n<<<<<<< HEAD\n${line({ ...highlight('40', 'river', 1), color: 'blue', updatedAt: ISO(5) })}\n=======\n${line({ ...highlight('40', 'river', 1), color: 'pink', updatedAt: ISO(6) })}\n>>>>>>> phone\n${line(highlight('c0', 'heron', 1))}\n${CLOSE}\n`;
    const p = parseNote(conflicted);
    expect(p.records.find((r) => r.id === '40')?.color).toBe('pink');
  });

  it('both sides made the block (the first highlight on each device): one block with both', () => {
    const a = line(highlight('11', 'river', 1));
    const b = line(highlight('22', 'heron', 2));
    const conflicted = `${ARTICLE}\n<<<<<<< HEAD\n${HEADER}\n${a}\n${CLOSE}\n=======\n${HEADER}\n${b}\n${CLOSE}\n>>>>>>> phone\n`;
    const p = parseNote(conflicted);
    expect(p.blocked).toBeNull();
    expect(p.records.map((r) => r.id).sort()).toEqual(['11', '22']);
    const out = writeNote(p, p.records);
    expect(out).toBe(`${ARTICLE}\n${HEADER}\n${a}\n${b}\n${CLOSE}\n`);
  });

  it('diff3 style: the common base’s lines are neither side’s', () => {
    const conflicted = `${head}${HEADER}\n<<<<<<< HEAD\n${line(highlight('80', 'map', 2))}\n||||||| base\n${line(highlight('70', 'gone', 0))}\n=======\n${line(highlight('90', 'pencil', 3))}\n>>>>>>> phone\n${CLOSE}\n`;
    expect(parseNote(conflicted).records.map((r) => r.id).sort()).toEqual(['80', '90']);
  });

  it('a conflict that holds the note’s own text: read, but never written, until it is resolved', () => {
    const conflicted = `${ARTICLE.replace('The end of the walk.\n', '')}<<<<<<< HEAD\nThe end of the walk.\n${block}=======\nThe end of the walk, edited on the phone.\n>>>>>>> phone\n`;
    const p = parseNote(conflicted);
    expect(p.blocked).toBe(BLOCKED_CONFLICT);
    expect(p.records.map((r) => r.id).sort()).toEqual(['40', 'c0']);
    expect(() => writeNote(p, p.records)).toThrow(BLOCKED_CONFLICT);
  });

  it('text added at the end on one side, the first highlight on the other: both kept, text first', () => {
    const rec = line(highlight('11', 'river', 1));
    const conflicted = `${ARTICLE}<<<<<<< HEAD\n\n${HEADER}\n${rec}\n${CLOSE}\n=======\nA line written on the phone.\n>>>>>>> phone\n`;
    const p = parseNote(conflicted);
    expect(p.blocked).toBeNull();
    expect(p.untidy).toBe(true);
    expect(writeNote(p, p.records)).toBe(`${ARTICLE}A line written on the phone.\n\n${HEADER}\n${rec}\n${CLOSE}\n`);
  });

  it('a conflict elsewhere in the note text doesn’t stop the block from being written', () => {
    const walk = 'We walked along the bank until the path turned away from the water. The heron did not move.';
    const conflicted = base.replace(walk, `<<<<<<< HEAD\n${walk}\n=======\nThe heron never moved.\n>>>>>>> phone`);
    const p = parseNote(conflicted);
    expect(p.blocked).toBeNull();
    const out = writeNote(p, [...p.records, highlight('ff', 'map')]);
    expect(out).toContain(`<<<<<<< HEAD\n${walk}\n=======\nThe heron never moved.\n>>>>>>> phone`);
    expect(parseNote(out).records).toHaveLength(3);
  });
});

describe('marker-like lines in the note text', () => {
  it('a nested quote or a lone marker far from the block blocks nothing', () => {
    const text = `${ARTICLE}\n>>>>>>> a quote seven deep\n\n\u0060\u0060\u0060\n<<<<<<< HEAD\n\u0060\u0060\u0060\n`;
    const out = writeNote(parseNote(text), [highlight('a1', 'heron')]);
    const p = parseNote(out);
    expect(p.blocked).toBeNull();
    expect(p.records.map((r) => r.id)).toEqual(['a1']);
    expect(out.startsWith(text)).toBe(true);
  });

  it('a lone marker inside the block (a hand edit gone wrong) blocks writing', () => {
    const out = writeNote(parseNote(ARTICLE), [highlight('a1', 'heron')]).replace(/%%\n$/, '>>>>>>> stray\n%%\n');
    expect(parseNote(out).blocked).toBe(BLOCKED_CONFLICT);
  });
});

describe('thoughts (free text) in the block', () => {
  it('any text round-trips, one line per record, and cannot end the comment or look like a git conflict', () => {
    const body = 'First line.\n%%\nNot the end of the block.\n<<<<<<< HEAD\n=======\n>>>>>>> phone\n\u2028 **bold** and [[a link]] and #tag\n';
    const t = { id: 'tt', type: 'thought', body, at: { quote: 'The river', before: '', after: ' was low' }, createdAt: ISO(1), updatedAt: ISO(1) };
    const text = writeNote(parseNote(ARTICLE), [t]);
    const block = text.slice(text.indexOf(HEADER));
    expect(block.split('\n').filter(Boolean)).toHaveLength(3);
    expect(block.slice(HEADER.length)).not.toContain('%%\n%%');
    expect(block).not.toMatch(/^(<{7}|={7}|>{7})/m);
    const back = parseNote(text);
    expect(back.blocked).toBeNull();
    expect(back.untidy).toBe(false);
    expect(back.records).toEqual([t]);
    expect(text.startsWith(ARTICLE)).toBe(true);
  });
});
