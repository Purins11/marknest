// The notes hub's Inbox marks, kept a book a file in the book data folder's hub/ (src/books/shelf/inboxMarks.ts):
// what a file holds, how two devices' marks merge, and how a file is written and read.
import { describe, expect, it, vi } from 'vitest';
import { hubDirOf, InboxMarks, marksText, mergeMarks, parseMarks, type InboxMark } from '../../src/books/shelf/inboxMarks';
import { MemoryAdapter } from './memoryAdapter';

const T1 = '2026-03-01T10:00:00.000Z';
const T2 = '2026-03-02T10:00:00.000Z';
const file = (bookId: string, marks: Record<string, InboxMark>) => JSON.stringify({ version: 1, bookId, marks });

describe('a book’s marks file', () => {
  it('reads back what it holds; another book’s, another version’s or a broken one is not read', () => {
    const marks = new Map([['h1', { done: true, at: T1 }]]);
    expect(parseMarks(marksText('b1', marks), 'b1')).toEqual(marks);
    expect(parseMarks(marksText('b1', marks), 'b2')).toBeUndefined();
    expect(parseMarks(JSON.stringify({ version: 2, bookId: 'b1', marks: {} }), 'b1')).toBeUndefined();
    expect(parseMarks('{', 'b1')).toBeUndefined();
    // A mark that isn't one is left out; the others stay.
    expect(parseMarks(file('b1', { h1: { done: true, at: T1 }, '../x': { done: true, at: T1 }, h2: { done: 'yes', at: T1 } as never }), 'b1')).toEqual(marks);
  });

  it('two devices’ marks merge: each highlight takes the newer', () => {
    const mine = new Map([
      ['h1', { done: true, at: T2 }],
      ['h2', { done: true, at: T1 }],
    ]);
    const theirs = new Map([
      ['h1', { done: false, at: T1 }],
      ['h2', { done: false, at: T2 }],
      ['h3', { done: true, at: T1 }],
    ]);
    expect(mergeMarks(mine, theirs)).toBe(true);
    expect(Object.fromEntries(mine)).toEqual({ h1: { done: true, at: T2 }, h2: { done: false, at: T2 }, h3: { done: true, at: T1 } });
    expect(mergeMarks(mine, theirs)).toBe(false);
  });
});

describe('InboxMarks', () => {
  const setup = (adapter = new MemoryAdapter(), now = () => new Date(T2)) => {
    const marks = new InboxMarks(adapter, () => 'Data/books', now);
    return { adapter, marks };
  };

  it('lives beside the books folder; a file is found by its path', () => {
    const { marks } = setup();
    expect(hubDirOf('Data/books')).toBe('Data/hub');
    expect(marks.dir).toBe('Data/hub');
    expect(marks.idOf('Data/hub/b-1.json')).toBe('b-1');
    expect(marks.idOf('Data/hub/b-1.json.tmp')).toBeNull();
    expect(marks.idOf('Data/covers/b-1.json')).toBeNull();
  });

  it('a mark is saved as the store writes (tmp → rename), with what the file has gained meanwhile', async () => {
    const { adapter, marks } = setup();
    const changed = vi.fn();
    marks.onChange(changed);
    adapter.folders.add('Data/hub');
    // Another device's mark, already in the file.
    adapter.files.set('Data/hub/b1.json', file('b1', { h9: { done: true, at: T1 } }));
    await marks.mark('b1', 'h1', true);
    expect(adapter.calls.filter((c) => c.startsWith('write') || c.startsWith('rename'))).toEqual(['write Data/hub/b1.json.tmp', 'rename Data/hub/b1.json.tmp']);
    expect(parseMarks(adapter.files.get('Data/hub/b1.json') as string, 'b1')).toEqual(
      new Map([
        ['h1', { done: true, at: T2 }],
        ['h9', { done: true, at: T1 }],
      ]),
    );
    expect(marks.doneIds().sort()).toEqual(['h1', 'h9']);
    expect(changed).toHaveBeenCalled();
    await expect(marks.mark('../b', 'h1', true)).rejects.toThrow(/not a book id/);
  });

  it('makes the folder when there is none; marks of one book are written one after another', async () => {
    const { adapter, marks } = setup();
    await Promise.all([marks.mark('b1', 'h1', true), marks.mark('b1', 'h2', true)]);
    expect(adapter.folders.has('Data/hub')).toBe(true);
    expect([...parseMarks(adapter.files.get('Data/hub/b1.json') as string, 'b1')!.keys()]).toEqual(['h1', 'h2']);
  });

  it('load reads every book’s file; a file that arrives is merged, and only a change tells the listeners', async () => {
    const { adapter, marks } = setup();
    adapter.folders.add('Data/hub');
    adapter.files.set('Data/hub/b1.json', file('b1', { h1: { done: true, at: T1 } }));
    adapter.files.set('Data/hub/b2.json', file('b2', { h2: { done: false, at: T1 } }));
    adapter.files.set('Data/hub/b3.json.tmp', 'half');
    await marks.load();
    expect(marks.doneIds()).toEqual(['h1']);
    const changed = vi.fn();
    marks.onChange(changed);
    adapter.files.set('Data/hub/b2.json', file('b2', { h2: { done: true, at: T2 } }));
    await marks.arrived('b2');
    expect(marks.doneIds().sort()).toEqual(['h1', 'h2']);
    expect(changed).toHaveBeenCalledTimes(1);
    await marks.arrived('b2');
    expect(changed).toHaveBeenCalledTimes(1);
  });
});
