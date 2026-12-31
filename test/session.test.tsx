import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Popover } from '../src/reader/Popover';
import { ReadingSession } from '../src/reader/session';
import { parseNote } from '../src/store/format';
import { NoteStore } from '../src/store/noteStore';
import { asHighlight, asThought } from '../src/store/types';
import { languages } from '../src/translate/languages';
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

  async function setup(phone = false, body?: string, dates = false) {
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
      ${body ?? `<div class="el-p"><p>The river was low that morning, and the stones showed their backs to the sky.</p></div>
      <div class="el-p"><p>We walked along the bank. The heron did not move.</p></div>`}
      <div class="mod-footer"></div></div></div></div>`;
    document.body.appendChild(leaf);
    const readingEl = leaf.querySelector<HTMLElement>('.markdown-reading-view')!;
    const translator = {
      translate: vi.fn(async (text: string) => ({ text: `訳：${text}`, from: 'en' })),
      target: () => 'ja',
      setTarget: vi.fn(),
      languages,
    };
    const host = { openThought: vi.fn(), openNotebook: vi.fn(), phone, translator, showDates: () => dates };
    const session = new ReadingSession(store, { readingEl, uiParent: leaf }, host);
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
    return { files, store, session, leaf, readingEl, para, selectText, settle, saved, host };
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

  describe('a paragraph with a formula in it', () => {
    const formula = (tex: string) =>
      `<span class="math math-inline is-loaded"><mjx-container class="MathJax" jax="CHTML"><mjx-math data-latex="${tex}"><mjx-c>N</mjx-c></mjx-math></mjx-container></span>`;
    const body = `<div class="el-p"><p>The river was low that morning, and each ${formula('N_j')} stone showed its back to the sky.</p></div>`;
    const select = async (t: Awaited<ReturnType<typeof setup>>, to: Node, toOffset: number) => {
      const r = document.createRange();
      const first = t.leaf.querySelector('.el-p p')!.firstChild as Text;
      r.setStart(first, first.data.indexOf('each'));
      r.setEnd(to, toOffset);
      const sel = document.getSelection()!;
      sel.removeAllRanges();
      sel.addRange(r);
      await act(async () => {
        fireEvent.mouseUp(t.readingEl, { button: 0 });
        await vi.advanceTimersByTimeAsync(1);
      });
    };
    const after = (t: Awaited<ReturnType<typeof setup>>) => t.leaf.querySelector('.el-p p')!.lastChild as Text;

    it('one highlight runs through it: saved with the formula kept apart, painted over it, copied as typed', async () => {
      const t = await setup(false, body);
      const writeText = vi.fn(async () => {});
      Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
      await select(t, after(t), ' stone'.length);
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Copy/ }));
      });
      // A new selection is copied with its formula as typed, not MathJax's glyphs.
      expect(writeText).toHaveBeenLastCalledWith('each $N_j$ stone');
      await select(t, after(t), ' stone'.length);
      const container = t.leaf.querySelector('mjx-container')!;
      container.getBoundingClientRect = () => new DOMRect(70, 13, 20, 30);
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Highlight green (2)' }));
      });
      await t.settle();
      const [h] = t.saved().map(asHighlight);
      expect(h!.parts).toEqual([{ quote: 'each stone', before: expect.stringContaining('that morning, and '), after: ' showed its back to the sky.', math: [{ at: 5, tex: 'N_j', space: 'both' }] }]);
      // The text is the note's own, unchanged.
      expect(t.files['walk.md'].startsWith(ARTICLE)).toBe(true);
      // The formula (taller than the line) joins the words' box (every text range is one box at 10..70, 20..36 here):
      // one band, as high as the text.
      const bands = Array.from(t.leaf.querySelectorAll<HTMLElement>('.mn-layer .mn-hl.mn-hl-green'));
      expect(bands.some((d) => d.style.width === '80px' && d.style.top.startsWith('20') && d.style.height === '16px')).toBe(true);
      document.getSelection()!.removeAllRanges();
      await act(async () => {
        fireEvent.click(t.readingEl.querySelector('.el-p')!, { clientX: 30, clientY: 25 });
      });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Copy/ }));
      });
      expect(writeText).toHaveBeenLastCalledWith('each $N_j$ stone');
    });

    it('a selection ending in the formula takes it in; Translate sends it as typed', async () => {
      const t = await setup(false, body);
      await select(t, t.leaf.querySelector('mjx-c')!.firstChild!, 1);
      await act(async () => {
        fireEvent.keyDown(window, { key: 'l', code: 'KeyL' });
        await vi.advanceTimersByTimeAsync(1);
      });
      expect(t.host.translator.translate).toHaveBeenCalledWith('each $N_j$', null, 'ja', expect.anything());
    });
  });

  it('a tap on a formula on a line of its own selects it: colour, Note and Thought work on it', async () => {
    const display = `<div class="el-p"><p>We walked along the bank.</p></div>
      <div class="el-div"><div class="math math-block is-loaded"><mjx-container class="MathJax" jax="CHTML" display="true"><mjx-math data-latex="E = mc^2"><mjx-c>E</mjx-c></mjx-math></mjx-container></div></div>
      <div class="el-p"><p>The heron did not move.</p></div>`;
    const t = await setup(false, display);
    // jsdom lays nothing out: the formula's drawing gets a box.
    t.leaf.querySelector('mjx-math')!.getBoundingClientRect = () => new DOMRect(10, 20, 60, 30);
    document.getSelection()!.removeAllRanges();
    await act(async () => {
      fireEvent.click(t.leaf.querySelector('mjx-c')!, { clientX: 300, clientY: 300 });
    });
    expect(screen.getByRole('dialog', { name: 'Highlight actions' })).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Highlight purple (5)' }));
    });
    await t.settle();
    const [h] = t.saved().map(asHighlight);
    expect(h).toMatchObject({
      color: 'purple',
      parts: [{ quote: '', before: 'We walked along the bank.', after: 'The heron did not move.', math: [{ at: 0, tex: 'E = mc^2', display: true }] }],
    });
    expect(t.leaf.querySelectorAll('.mn-layer .mn-hl.mn-hl-purple').length).toBeGreaterThan(0);
    // A thought on it hangs off the highlight; with no words, it keeps no place of words (an older Marknest
    // would not read one).
    await act(async () => {
      fireEvent.click(t.leaf.querySelector('mjx-c')!, { clientX: 30, clientY: 25 });
    });
    await act(async () => {
      fireEvent.keyDown(window, { key: 't', code: 'KeyT' });
    });
    await t.settle();
    const thought = t.saved().map(asThought).find(Boolean)!;
    expect(thought).toMatchObject({ on: h!.id });
    expect('at' in thought).toBe(false);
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

  it('Note (N): the highlight gets the note; the menu shows it, and Edit Note', async () => {
    const t = await setup();
    await t.selectText(t.para(0), 'stones', 'backs');
    fireEvent.keyDown(window, { key: 'n', code: 'KeyN' });
    const area = screen.getByRole('textbox', { name: 'Note' });
    fireEvent.change(area, { target: { value: 'Low water.' } });
    await act(async () => {
      fireEvent.keyDown(area, { key: 'Enter' });
    });
    await t.settle();
    expect(asHighlight(t.saved()[0])).toMatchObject({ color: 'yellow', note: 'Low water.' });
    document.getSelection()!.removeAllRanges();
    await act(async () => {
      fireEvent.click(t.readingEl.querySelector('.el-p')!, { clientX: 30, clientY: 25 });
    });
    expect(screen.getByText('Low water.')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Edit Note/ })).toBeTruthy();
    // A mark beside it in the margin opens the notebook there.
    const mark = t.leaf.querySelector<HTMLButtonElement>('.mn-marks .mn-mark')!;
    expect(mark.getAttribute('aria-label')).toBe('Note: open in the notebook');
    fireEvent.click(mark);
    expect(t.host.openNotebook).toHaveBeenCalledWith('walk.md', t.saved()[0].id);
  });

  it('Thought (T): a yellow highlight with a thought on it, opened in the notebook as a new one', async () => {
    const t = await setup();
    await t.selectText(t.para(1), 'heron', 'move');
    await act(async () => {
      fireEvent.keyDown(window, { key: 't', code: 'KeyT' });
    });
    await t.settle();
    const h = t.saved().map(asHighlight).find(Boolean)!;
    const th = t.saved().map(asThought).find(Boolean)!;
    expect(h).toMatchObject({ color: 'yellow', parts: [{ quote: 'heron did not move' }] });
    expect(th).toMatchObject({ body: '', on: h.id, at: h.parts[0] });
    expect(t.host.openThought).toHaveBeenCalledWith('walk.md', th.id, { thoughtId: th.id, highlight: expect.objectContaining({ id: h.id }) });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('Thought on a highlight that was already there: it is no draft’s highlight (it stays if the thought is left empty)', async () => {
    const t = await setup();
    await t.selectText(t.para(1), 'heron', 'move');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Highlight blue (3)' }));
    });
    await t.settle();
    await t.selectText(t.para(1), 'heron', 'not');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Thought/ }));
    });
    const th = t.saved().map(asThought).find(Boolean) ?? t.store.records('walk.md').map(asThought).find(Boolean)!;
    expect(t.host.openThought).toHaveBeenCalledWith('walk.md', th.id, { thoughtId: th.id });
    expect(t.store.records('walk.md').map(asHighlight).filter(Boolean)).toHaveLength(1);
  });

  it('the margin "+" on the paragraph under the mouse: a thought on that paragraph', async () => {
    const t = await setup();
    const p = t.readingEl.querySelectorAll('.el-p')[1] as HTMLElement;
    p.getBoundingClientRect = () => new DOMRect(10, 100, 600, 40);
    fireEvent.pointerMove(t.readingEl, { pointerType: 'mouse', buttons: 0, clientX: 50, clientY: 110 });
    const plus = t.leaf.querySelector<HTMLButtonElement>('.mn-plus')!;
    expect(plus.hidden).toBe(false);
    await act(async () => {
      fireEvent.click(plus);
    });
    await t.settle();
    const th = t.saved().map(asThought).find(Boolean)!;
    expect(th.at).toMatchObject({ quote: 'We walked along the bank. The heron did', before: '' });
    expect(th.on).toBeUndefined();
    expect(t.host.openThought).toHaveBeenCalledWith('walk.md', th.id, { thoughtId: th.id });
    // Its paragraph now has a mark, in ink blue.
    expect(t.leaf.querySelector('.mn-marks .mn-mark.mn-mark-ink')).toBeTruthy();
  });

  it('on a phone: no "+" (no hover), no notebook button of its own (the header’s has the count), and the count', async () => {
    const t = await setup(true);
    const p = t.readingEl.querySelectorAll('.el-p')[1] as HTMLElement;
    p.getBoundingClientRect = () => new DOMRect(10, 100, 600, 40);
    fireEvent.pointerMove(t.readingEl, { pointerType: 'mouse', buttons: 0, clientX: 50, clientY: 110 });
    expect(t.leaf.querySelector<HTMLButtonElement>('.mn-plus')!.hidden).toBe(true);
    await t.selectText(t.para(0), 'river', 'low');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Highlight yellow (1)' }));
    });
    await t.settle();
    expect(screen.queryByRole('button', { name: /Open the notebook/ })).toBeNull();
    expect(t.leaf.querySelector('.mn-fab')).toBeNull();
    expect(t.session.getUi().count).toBe(1);
  });

  it('places for the notebook: each highlight and thought, and the section it is under', async () => {
    const t = await setup();
    await t.selectText(t.para(1), 'heron', 'move');
    await act(async () => {
      fireEvent.keyDown(window, { key: 't', code: 'KeyT' });
    });
    await t.settle();
    const places = t.session.places()!;
    const ids = t.saved().map((r) => r.id);
    expect(ids.every((id) => places.place.get(id)?.block === 1)).toBe(true);
    expect(places.sections).toEqual(['', '']);
  });

  it('a heading put back into the page after it was filled out of it is read again (the notebook’s section names)', async () => {
    const t = await setup();
    const sizer = t.leaf.querySelector('.markdown-preview-sizer')!;
    const head = document.createElement('div');
    head.className = 'el-h2';
    sizer.insertBefore(head, sizer.querySelectorAll('.el-p')[1]);
    await t.settle();
    expect(t.session.places()!.sections).toEqual(['', '', '']);
    // Taken out, filled by the renderer while out (unseen), put back.
    head.remove();
    await t.settle();
    head.innerHTML = '<h2>Evening</h2>';
    sizer.insertBefore(head, sizer.querySelectorAll('.el-p')[1]);
    await t.settle();
    expect(t.session.places()!.sections).toEqual(['', 'Evening', 'Evening']);
  });

  it('Translate (L): the card in the menu’s place; Save translation: a yellow highlight and a translation on it', async () => {
    const t = await setup();
    await t.selectText(t.para(1), 'heron', 'move');
    await act(async () => {
      fireEvent.keyDown(window, { key: 'l', code: 'KeyL' });
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(screen.queryByRole('dialog', { name: 'Highlight actions' })).toBeNull();
    expect(t.host.translator.translate).toHaveBeenCalledWith('heron did not move', null, 'ja', expect.anything());
    expect(screen.getByLabelText('Translation in 日本語').textContent).toBe('訳：heron did not move');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save translation' }));
    });
    await t.settle();
    expect(screen.queryByRole('dialog', { name: 'Translation' })).toBeNull();
    const h = t.saved().map(asHighlight).find(Boolean)!;
    const th = t.saved().map(asThought).find(Boolean)!;
    expect(h).toMatchObject({ color: 'yellow', parts: [{ quote: 'heron did not move' }] });
    expect(th).toMatchObject({ body: '訳：heron did not move', source: 'translation', on: h.id });
    expect(t.host.openThought).toHaveBeenCalledWith('walk.md', th.id, { thoughtId: th.id, highlight: expect.objectContaining({ id: h.id }) });
  });

  it('Translate on a highlight: its text; the translation goes on that highlight; a press elsewhere closes the card', async () => {
    const t = await setup();
    await t.selectText(t.para(0), 'stones', 'backs');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Highlight green (2)' }));
    });
    await t.settle();
    const h = t.saved().map(asHighlight).find(Boolean)!;
    document.getSelection()!.removeAllRanges();
    await act(async () => {
      fireEvent.click(t.readingEl.querySelector('.el-p')!, { clientX: 30, clientY: 25 });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Translate/ }));
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(t.host.translator.translate).toHaveBeenLastCalledWith('stones showed their backs', null, 'ja', expect.anything());
    fireEvent.pointerDown(t.readingEl);
    expect(screen.queryByRole('dialog', { name: 'Translation' })).toBeNull();
    // Again, and saved: on the same highlight, which stays as it was.
    await act(async () => {
      fireEvent.click(t.readingEl.querySelector('.el-p')!, { clientX: 30, clientY: 25 });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Translate/ }));
      await vi.advanceTimersByTimeAsync(1);
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save translation' }));
    });
    await t.settle();
    expect(t.saved().map(asThought).find(Boolean)).toMatchObject({ on: h.id, source: 'translation' });
    expect(t.saved().map(asHighlight).filter(Boolean)).toEqual([h]);
    expect(t.host.openThought).toHaveBeenLastCalledWith('walk.md', expect.any(String), { thoughtId: expect.any(String) });
  });

  describe('dates (Settings → Show dates)', () => {
    let tz: string | undefined;
    beforeAll(() => {
      tz = process.env.TZ;
      process.env.TZ = 'Asia/Tokyo';
    });
    afterAll(() => {
      if (tz === undefined) delete process.env.TZ;
      else process.env.TZ = tz;
    });

    async function noted(t: Awaited<ReturnType<typeof setup>>) {
      // Just after midnight in Tokyo: 15:05 UTC on the 29th.
      vi.setSystemTime(new Date('2026-12-29T15:05:00Z'));
      await t.selectText(t.para(0), 'stones', 'backs');
      fireEvent.keyDown(window, { key: 'n', code: 'KeyN' });
      const area = screen.getByRole('textbox', { name: 'Note' });
      fireEvent.change(area, { target: { value: 'Low water.' } });
      await act(async () => {
        fireEvent.keyDown(area, { key: 'Enter' });
      });
      await t.settle();
      document.getSelection()!.removeAllRanges();
    }
    const openPopover = (t: Awaited<ReturnType<typeof setup>>) =>
      act(async () => {
        fireEvent.click(t.readingEl.querySelector('.el-p')!, { clientX: 30, clientY: 25 });
      });

    it('a note: its day (the highlight’s) under it in the popover, the time on hover, and on its mark’s tooltip', async () => {
      const t = await setup(false, undefined, true);
      await noted(t);
      // Changed days later (a new colour): still dated the day it was made.
      vi.setSystemTime(new Date('2027-01-15T03:00:00Z'));
      await openPopover(t);
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Highlight green/ }));
      });
      await t.settle();
      expect(asHighlight(t.saved()[0])).toMatchObject({ color: 'green', updatedAt: '2027-01-15T03:00:00.000Z' });
      await openPopover(t);
      const date = t.leaf.ownerDocument.querySelector('.mn-popover-date time')!;
      expect(date.textContent).toBe('2026-12-30');
      expect(date.getAttribute('title')).toBe('2026-12-30 00:05');
      const mark = t.leaf.querySelector<HTMLButtonElement>('.mn-marks .mn-mark')!;
      expect(mark.title).toBe('Note · 2026-12-30 00:05');
      expect(mark.getAttribute('aria-label')).toBe('Note: open in the notebook');
      // Nothing about the dates is written into the note.
      expect(t.files['walk.md']).not.toMatch(/2026-12-30 00:05|showDates/);
    });

    it('a highlight without a note: no date in the popover, and no mark beside the text', async () => {
      const t = await setup(false, undefined, true);
      await t.selectText(t.para(0), 'stones', 'backs');
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Highlight yellow/ }));
      });
      await t.settle();
      document.getSelection()!.removeAllRanges();
      await openPopover(t);
      expect(screen.getByRole('button', { name: /^Note/ })).toBeTruthy();
      expect(document.querySelector('.mn-popover-date')).toBeNull();
      expect(t.leaf.querySelector('.mn-marks .mn-mark')).toBeNull();
    });

    it('turned off: no date in the popover or on the mark', async () => {
      const t = await setup(false, undefined, false);
      await noted(t);
      await openPopover(t);
      expect(document.querySelector('.mn-popover-date')).toBeNull();
      expect(t.leaf.querySelector<HTMLButtonElement>('.mn-marks .mn-mark')!.title).toBe('Note');
    });
  });
});
