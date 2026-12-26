import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Popover } from '../src/reader/Popover';
import { ReadingSession } from '../src/reader/session';
import { parseNote } from '../src/store/format';
import { NoteStore } from '../src/store/noteStore';
import { asHighlight } from '../src/store/types';
import { ARTICLE } from './sample';

beforeAll(() => {
  // jsdom lays nothing out: every text range gets one box, so painting and hit tests have something.
  const box = () => new DOMRect(10, 20, 60, 16);
  Range.prototype.getClientRects = function () {
    return [box()] as unknown as DOMRectList;
  };
  Range.prototype.getBoundingClientRect = box;
  globalThis.ResizeObserver ??= class {
    observe() {}
    disconnect() {}
    unobserve() {}
  } as unknown as typeof ResizeObserver;
});

describe('Popover', () => {
  const rect = new DOMRect(100, 100, 50, 16);
  const root = () => document.body;

  it('a new selection: five colours and Copy; no Delete; Note, Thought and Translate wait for later stages', () => {
    render(<Popover rect={rect} mode={{ kind: 'new' }} root={root()} onColor={() => {}} onCopy={() => {}} onDelete={() => {}} onClose={() => {}} />);
    expect(screen.getAllByRole('button', { name: /^Highlight / })).toHaveLength(5);
    expect(screen.getByRole('button', { name: /Copy/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Note|Thought|Translate/ })).toBeNull();
  });

  it('keys: 1–5 colour, Esc closes; a non-Latin layout reads the key’s place', () => {
    const onColor = vi.fn();
    const onClose = vi.fn();
    render(<Popover rect={rect} mode={{ kind: 'new' }} root={root()} onColor={onColor} onCopy={() => {}} onDelete={() => {}} onClose={onClose} />);
    fireEvent.keyDown(window, { key: '3', code: 'Digit3' });
    expect(onColor).toHaveBeenLastCalledWith('blue');
    fireEvent.keyDown(window, { key: 'ぬ', code: 'Digit1' });
    expect(onColor).toHaveBeenLastCalledWith('yellow');
    fireEvent.keyDown(window, { key: 'Escape', code: 'Escape' });
    expect(onClose).toHaveBeenCalled();
  });

  it('a clicked highlight: its colour is marked, Delete is there, Ctrl+C copies it', () => {
    const onCopy = vi.fn();
    const onDelete = vi.fn();
    render(<Popover rect={rect} mode={{ kind: 'existing', color: 'pink', note: null }} root={root()} onColor={() => {}} onCopy={onCopy} onDelete={onDelete} onClose={() => {}} />);
    expect(screen.getByRole('button', { name: 'Highlight pink (4)' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Highlight yellow (1)' }).getAttribute('aria-pressed')).toBe('false');
    fireEvent.keyDown(window, { key: 'c', code: 'KeyC', ctrlKey: true });
    expect(onCopy).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(onDelete).toHaveBeenCalled();
  });
});

describe('ReadingSession in a reading view', () => {
  afterEach(() => {
    vi.useRealTimers();
    document.body.replaceChildren();
  });

  async function setup() {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame', 'Date'] });
    vi.setSystemTime(new Date('2026-12-26T12:00:00Z'));
    const files: Record<string, string> = { 'walk.md': ARTICLE };
    const store = new NoteStore({
      read: async (p) => files[p],
      process: async (p, fn) => {
        files[p] = fn(files[p]);
      },
      notice: () => {},
      now: () => new Date(),
    });
    const leaf = document.createElement('div');
    leaf.innerHTML = `<div class="markdown-reading-view"><div class="markdown-preview-view"><div class="markdown-preview-sizer">
      <div class="mod-header"></div>
      <div class="el-p"><p>The river was low that morning, and the stones showed their backs to the sky.</p></div>
      <div class="el-p"><p>We walked along the bank. The heron did not move.</p></div>
      <div class="mod-footer"></div></div></div></div>`;
    document.body.appendChild(leaf);
    const readingEl = leaf.querySelector<HTMLElement>('.markdown-reading-view')!;
    const session = new ReadingSession(store, { readingEl, uiParent: leaf });
    await act(async () => {
      session.bind('walk.md');
      await vi.runAllTimersAsync();
    });
    const para = (i: number) => leaf.querySelectorAll('.el-p p')[i].firstChild as Text;
    const selectText = async (node: Text, from: string, to: string) => {
      const r = document.createRange();
      r.setStart(node, node.data.indexOf(from));
      r.setEnd(node, node.data.indexOf(to) + to.length);
      const sel = document.getSelection()!;
      sel.removeAllRanges();
      sel.addRange(r);
      await act(async () => {
        fireEvent.mouseUp(readingEl, { button: 0 });
        await vi.advanceTimersByTimeAsync(1);
      });
    };
    const settle = () =>
      act(async () => {
        await vi.advanceTimersByTimeAsync(2000);
      });
    const saved = () => parseNote(files['walk.md']).records;
    return { files, store, session, leaf, readingEl, para, selectText, settle, saved };
  }

  it('select → menu → colour: the highlight is painted and saved in the note’s block, the text unchanged', async () => {
    const t = await setup();
    await t.selectText(t.para(0), 'stones', 'backs');
    expect(screen.getByRole('dialog', { name: 'Highlight actions' })).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Highlight green (2)' }));
    });
    await t.settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    const [h] = t.saved().map(asHighlight);
    expect(h).toMatchObject({ color: 'green', parts: [{ quote: 'stones showed their backs', before: expect.stringContaining('morning, and the '), after: ' to the sky.' }] });
    expect(t.files['walk.md'].startsWith(ARTICLE)).toBe(true);
    expect(t.leaf.querySelectorAll('.mn-layer .mn-hl.mn-hl-green').length).toBeGreaterThan(0);
  });

  it('click a highlight → Delete → Undo: gone, then back as it was', async () => {
    const t = await setup();
    await t.selectText(t.para(1), 'heron', 'move');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Highlight pink (4)' }));
    });
    await t.settle();
    const id = t.saved()[0].id;
    document.getSelection()!.removeAllRanges();
    await act(async () => {
      fireEvent.click(t.readingEl.querySelector('.el-p')!, { clientX: 30, clientY: 25 });
    });
    expect(screen.getByRole('button', { name: 'Highlight pink (4)' }).getAttribute('aria-pressed')).toBe('true');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    });
    await t.settle();
    expect(t.saved()).toEqual([{ id, type: 'highlight', deleted: true, updatedAt: expect.any(String) }]);
    expect(t.leaf.querySelectorAll('.mn-hl').length).toBe(0);
    expect(screen.getByText('Highlight deleted')).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Undo/ }));
    });
    await t.settle();
    const back = asHighlight(t.saved()[0]);
    expect(back).toMatchObject({ id, color: 'pink', parts: [{ quote: 'heron did not move' }] });
    expect(t.leaf.querySelectorAll('.mn-hl').length).toBeGreaterThan(0);
  });

  it('the undo toast goes after 6 seconds, and Ctrl+Z undoes while it shows', async () => {
    const t = await setup();
    await t.selectText(t.para(0), 'river', 'low');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Highlight yellow (1)' }));
    });
    await t.settle();
    await act(async () => {
      fireEvent.click(t.readingEl.querySelector('.el-p')!, { clientX: 30, clientY: 25 });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    });
    await act(async () => {
      fireEvent.keyDown(window, { key: 'z', code: 'KeyZ', ctrlKey: true });
    });
    await t.settle();
    expect(asHighlight(t.saved()[0])).not.toBeNull();
    await act(async () => {
      fireEvent.click(t.readingEl.querySelector('.el-p')!, { clientX: 30, clientY: 25 });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    });
    expect(screen.getByText('Highlight deleted')).toBeTruthy();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6100);
    });
    expect(screen.queryByText('Highlight deleted')).toBeNull();
  });

  it('a selection over a highlight and past it: one highlight over both (no stacking)', async () => {
    const t = await setup();
    await t.selectText(t.para(0), 'river', 'low');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Highlight yellow (1)' }));
    });
    await t.settle();
    await t.selectText(t.para(0), 'was', 'morning');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Highlight blue (3)' }));
    });
    await t.settle();
    const live = t.saved().map(asHighlight).filter(Boolean);
    expect(live).toHaveLength(1);
    expect(live[0]).toMatchObject({ color: 'blue', parts: [{ quote: 'river was low that morning' }] });
  });

  it('Copy copies the selected text', async () => {
    const t = await setup();
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await t.selectText(t.para(1), 'walked', 'bank');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Copy/ }));
    });
    expect(writeText).toHaveBeenCalledWith('walked along the bank');
    expect(t.saved()).toEqual([]);
  });
});
