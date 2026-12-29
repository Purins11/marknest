// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: obsidian/test/scheduler.test.ts.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: the names, run is told whether only synced changes were waiting, and the tests of those. The stand-in run takes its two arguments.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NOTE_DELAY_MS, NOTE_SYNCED_DELAY_MS, NoteScheduler } from '../../src/books/notes/scheduler';

afterEach(() => vi.useRealTimers());

describe('NoteScheduler', () => {
  it('runs once, NOTE_DELAY_MS after the last change to a book', async () => {
    vi.useFakeTimers();
    const run = vi.fn(async (_bookId: string, _synced: boolean) => {});
    const s = new NoteScheduler(run);
    s.touch('b1');
    vi.advanceTimersByTime(1000);
    s.touch('b1');
    vi.advanceTimersByTime(NOTE_DELAY_MS - 1);
    expect(run).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith('b1', false);
  });

  it('schedules books separately', async () => {
    vi.useFakeTimers();
    const run = vi.fn(async (_bookId: string, _synced: boolean) => {});
    const s = new NoteScheduler(run);
    s.touch('b1');
    s.touch('b2');
    await vi.advanceTimersByTimeAsync(NOTE_DELAY_MS);
    expect(run.mock.calls.map((c) => c[0]).sort()).toEqual(['b1', 'b2']);
  });

  it('flush runs a book now, pending or not; flushAll runs the pending ones only', async () => {
    vi.useFakeTimers();
    const run = vi.fn(async (_bookId: string, _synced: boolean) => {});
    const s = new NoteScheduler(run);
    s.touch('b1');
    s.touch('b2');
    await s.flush('b1');
    expect(run.mock.calls).toEqual([['b1', false]]);
    await s.flushAll();
    expect(run.mock.calls).toEqual([['b1', false], ['b2', false]]);
    await s.flushAll();
    expect(run).toHaveBeenCalledTimes(2);
    await s.flush('b3');
    expect(run).toHaveBeenLastCalledWith('b3', false);
    await vi.advanceTimersByTimeAsync(NOTE_DELAY_MS * 2);
    expect(run).toHaveBeenCalledTimes(3);
  });

  it('a failing run is reported and does not stop later runs', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const run = vi.fn(async (_bookId: string, _synced: boolean) => {}).mockRejectedValueOnce(new Error('disk full'));
    const s = new NoteScheduler(run, 0);
    await s.flush('b1');
    expect(error).toHaveBeenCalled();
    await s.flush('b1');
    expect(run).toHaveBeenCalledTimes(2);
    error.mockRestore();
  });

  it('dispose cancels pending runs', async () => {
    vi.useFakeTimers();
    const run = vi.fn(async (_bookId: string, _synced: boolean) => {});
    const s = new NoteScheduler(run);
    s.touch('b1');
    s.dispose();
    await vi.advanceTimersByTimeAsync(NOTE_DELAY_MS);
    expect(run).not.toHaveBeenCalled();
  });
});

describe('NoteScheduler: a change synced from another device (Marknest)', () => {
  it('waits NOTE_SYNCED_DELAY_MS, and run is told it was synced', async () => {
    vi.useFakeTimers();
    const run = vi.fn(async (_bookId: string, _synced: boolean) => {});
    const s = new NoteScheduler(run);
    s.touch('b1', true);
    await vi.advanceTimersByTimeAsync(NOTE_SYNCED_DELAY_MS - 1);
    expect(run).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(run.mock.calls).toEqual([['b1', true]]);
  });

  it('does not put off a write waiting for a change made here; a change made here takes over a synced wait', async () => {
    vi.useFakeTimers();
    const run = vi.fn(async (_bookId: string, _synced: boolean) => {});
    const s = new NoteScheduler(run);
    s.touch('b1');
    s.touch('b1', true);
    await vi.advanceTimersByTimeAsync(NOTE_DELAY_MS);
    expect(run.mock.calls).toEqual([['b1', false]]);
    s.touch('b2', true);
    await vi.advanceTimersByTimeAsync(1000);
    s.touch('b2');
    await vi.advanceTimersByTimeAsync(NOTE_DELAY_MS);
    expect(run.mock.calls).toEqual([['b1', false], ['b2', false]]);
    await vi.advanceTimersByTimeAsync(NOTE_SYNCED_DELAY_MS);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('flush of a synced wait says it was synced; flush with nothing waiting does not', async () => {
    const run = vi.fn(async (_bookId: string, _synced: boolean) => {});
    const s = new NoteScheduler(run);
    s.touch('b1', true);
    await s.flush('b1');
    await s.flush('b1');
    expect(run.mock.calls).toEqual([['b1', true], ['b1', false]]);
    s.dispose();
  });
});
