import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { discardIfEmpty } from '../src/notebook/drafts';
import { NOTEBOOK_BUTTON, showNotebookCount } from '../src/notebook/headerButton';
import { notebookGroups, type Placed } from '../src/notebook/model';
import { NotebookPanel, NEW_THOUGHT_PLACEHOLDER, type NotebookActions } from '../src/notebook/NotebookPanel';
import { CLOSE, HEADER, parseNote, recordLine } from '../src/store/format';
import { NoteStore } from '../src/store/noteStore';
import { asThought, type Highlight, type Thought } from '../src/store/types';
import { ARTICLE, highlight, ISO } from './sample';

const thought = (id: string, min: number, place: { on?: string; at?: Thought['at'] } = {}, body = ''): Thought => ({
  id,
  type: 'thought',
  body,
  ...place,
  createdAt: ISO(min),
  updatedAt: ISO(min),
});
const P = (q: string) => ({ quote: q, before: '', after: '' });

describe('the notebook’s order (as in Readside)', () => {
  const h1 = highlight('h1', 'river', 1) as Highlight;
  const h2 = highlight('h2', 'heron', 2) as Highlight;
  const place = new Map<string, Placed>([
    ['h1', { block: 3, start: 10 }],
    ['h2', { block: 1, start: 4 }],
    ['p1', { block: 1, start: 0 }],
    ['on1', { block: 3, start: 10 }],
  ]);
  const sections = ['', 'Morning', 'Morning', 'Evening'];
  const thoughts = [thought('g2', 9), thought('on1', 5, { on: 'h1', at: P('river') }), thought('p1', 4, { at: P('We walked') }), thought('g1', 3), thought('lost', 6, { at: P('gone') })];

  it('general thoughts first, then each section in reading order, then what is no longer in the text', () => {
    const groups = notebookGroups({ highlights: [h1, h2], thoughts, place, sections });
    expect(groups.map((g) => g.label)).toEqual(['General', 'Morning', 'Evening', 'Unanchored']);
    const ids = groups.map((g) => g.entries.map((e) => (e.kind === 'highlight' ? e.h.id : e.t.id)));
    // A paragraph's own thought after that paragraph's highlights; a highlight's thoughts right after it.
    expect(ids).toEqual([['g1', 'g2'], ['h2', 'p1'], ['h1', 'on1'], ['lost']]);
  });

  it('a highlight not found any more is kept, with its thoughts, under Unanchored', () => {
    const groups = notebookGroups({ highlights: [h1, h2], thoughts, place: new Map([['h2', { block: 1, start: 4 }]]), sections });
    const un = groups.find((g) => g.label === 'Unanchored')!;
    expect(un.entries.map((e) => (e.kind === 'highlight' ? e.h.id : e.t.id))).toEqual(['h1', 'on1', 'p1', 'lost']);
    expect(un.entries.every((e) => !e.placed)).toBe(true);
  });

  it('a thought whose highlight was deleted stands on its own, where the highlight was', () => {
    const groups = notebookGroups({ highlights: [h2], thoughts: [thought('on1', 5, { on: 'h1', at: P('river') })], place: new Map([['on1', { block: 3, start: 10 }]]), sections });
    expect(groups).toMatchObject([{ label: 'Evening', entries: [{ kind: 'thought', anchor: null, placed: true }] }, { label: 'Unanchored' }]);
  });

  it('not in a reading view: everything in the order it was made', () => {
    const groups = notebookGroups({ highlights: [h1, h2], thoughts, place: null, sections: [] });
    expect(groups.map((g) => g.label)).toEqual(['General', 'In this note']);
    expect(groups[1].entries.map((e) => (e.kind === 'highlight' ? e.h.id : e.t.id))).toEqual(['h1', 'on1', 'h2', 'p1', 'lost']);
  });
});

function storeWith(text: string) {
  const files: Record<string, string> = { 'a.md': text };
  const store = new NoteStore({
    read: async (p) => files[p],
    process: async (p, fn) => {
      files[p] = fn(files[p]);
    },
    notice: () => {},
    now: () => new Date(),
  });
  return { store, files };
}

describe('an empty new thought removes itself (as in Readside)', () => {
  it('with the highlight made only for it, when nobody changed that highlight; undo brings both back', async () => {
    const { store, files } = storeWith(ARTICLE);
    await store.load('a.md');
    const h = highlight('hh', 'heron', 1) as Highlight;
    store.put('a.md', h, thought('tt', 1, { on: 'hh', at: h.parts[0] }));
    const undo = discardIfEmpty(store, 'a.md', { thoughtId: 'tt', highlight: h })!;
    expect(store.records('a.md').every((r) => r.deleted)).toBe(true);
    undo();
    await store.flush('a.md');
    expect(parseNote(files['a.md']).records.filter((r) => !r.deleted).map((r) => r.id).sort()).toEqual(['hh', 'tt']);
  });

  it('a recoloured highlight stays (it was wanted); a thought with text stays', async () => {
    const { store } = storeWith(ARTICLE);
    await store.load('a.md');
    const h = highlight('hh', 'heron', 1) as Highlight;
    store.put('a.md', { ...h, color: 'pink', updatedAt: ISO(2) }, thought('tt', 1, { on: 'hh' }), thought('t2', 1, {}, 'words'));
    discardIfEmpty(store, 'a.md', { thoughtId: 'tt', highlight: h });
    expect(store.records('a.md').filter((r) => !r.deleted).map((r) => r.id).sort()).toEqual(['hh', 't2']);
    expect(discardIfEmpty(store, 'a.md', { thoughtId: 't2' })).toBeNull();
  });
});

describe('NotebookPanel', () => {
  function setup(overrides: Partial<NotebookActions> = {}, drafts: string[] = [], focusId: string | null = null, phone = false) {
    const h = { ...(highlight('h1', 'The river was low', 1) as Highlight), note: 'Remember this.' };
    const t1 = thought('t1', 2, { on: 'h1', at: h.parts[0] }, 'A **thought**.');
    const t2 = thought('t2', 3, { at: P('We walked along') });
    const actions: NotebookActions = {
      navigate: vi.fn(),
      setBody: vi.fn(),
      done: vi.fn(() => null),
      deleteThought: vi.fn(() => vi.fn()),
      deleteHighlight: vi.fn(() => vi.fn()),
      addHere: vi.fn(),
      addGeneral: vi.fn(),
      renderMarkdown: (el, md) => {
        el.textContent = md;
      },
      ...overrides,
    };
    const groups = notebookGroups({
      highlights: [h],
      thoughts: [t1, t2],
      place: new Map([
        ['h1', { block: 1, start: 0 }],
        ['t1', { block: 1, start: 0 }],
        ['t2', { block: 2, start: 0 }],
      ]),
      sections: ['', 'Morning', 'Morning'],
    });
    const utils = render(
      <NotebookPanel title="walk" groups={groups} placesKnown focusId={focusId} focusSeq={1} fresh={new Set()} drafts={new Set(drafts)} phone={phone} actions={actions} />,
    );
    return { actions, h, t1, t2, ...utils };
  }

  it('shows the highlight with its note, its thought, and a paragraph’s thought with its opening words', () => {
    setup();
    expect(screen.getByText('3 entries')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Morning' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'The river was low' })).toBeTruthy();
    expect(screen.getByText('Remember this.')).toBeTruthy();
    expect(screen.getByText('A **thought**.')).toBeTruthy();
    expect(screen.getByText('“We walked along”')).toBeTruthy();
  });

  it('a click on a quote or a thought’s head goes to it in the text', () => {
    const { actions } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'The river was low' }));
    expect(actions.navigate).toHaveBeenLastCalledWith('h1');
    fireEvent.click(screen.getByRole('button', { name: /Thought.*We walked along/ }));
    expect(actions.navigate).toHaveBeenLastCalledWith('t2');
  });

  it('writing: a click on the text opens it for writing; it is saved as typed; Esc ends', () => {
    const { actions, t1 } = setup();
    fireEvent.click(screen.getByText('A **thought**.'));
    const entry = document.querySelector<HTMLElement>('[data-thought-id="t1"]')!;
    const area = within(entry).getByRole('textbox', { name: 'Thought' }) as HTMLTextAreaElement;
    fireEvent.change(area, { target: { value: 'A **thought**, longer.' } });
    expect(actions.setBody).toHaveBeenLastCalledWith(t1, 'A **thought**, longer.');
    fireEvent.keyDown(area, { key: 'Escape' });
    fireEvent.blur(area);
    expect(actions.done).toHaveBeenCalled();
    expect(screen.getByText('A **thought**, longer.')).toBeTruthy();
  });

  it('a new thought: its field has focus and Readside’s prompt; left empty, it goes with an Undo', async () => {
    const undo = vi.fn();
    const { actions } = setup({ done: vi.fn(() => undo) }, ['t2'], 't2');
    await act(async () => {
      await new Promise((r) => requestAnimationFrame(r));
    });
    const area = screen.getByPlaceholderText(NEW_THOUGHT_PLACEHOLDER);
    expect(document.activeElement).toBe(area);
    fireEvent.blur(area);
    expect(actions.done).toHaveBeenCalled();
    expect(screen.getByText('Empty thought removed')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Undo/ }));
    expect(undo).toHaveBeenCalled();
  });

  it('⋯ → Delete Thought, with Undo', () => {
    const undo = vi.fn();
    const { actions, t1 } = setup({ deleteThought: vi.fn(() => undo) });
    fireEvent.click(screen.getAllByRole('button', { name: 'Actions for this thought' })[0]);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete Thought' }));
    expect(actions.deleteThought).toHaveBeenCalledWith(t1);
    expect(screen.getByText('Thought deleted')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Undo/ }));
    expect(undo).toHaveBeenCalled();
  });

  it('one + for a thought: on the paragraph being read or on the whole note; the paragraph waits for a reading view', () => {
    const { actions, unmount } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Add a thought' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'On the paragraph you’re reading' }));
    expect(actions.addHere).toHaveBeenCalled();
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Add a thought' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'On the whole note' }));
    expect(actions.addGeneral).toHaveBeenCalled();
    unmount();
    setup({ addHere: undefined });
    fireEvent.click(screen.getByRole('button', { name: 'Add a thought' }));
    const here = screen.getByRole('menuitem', { name: /^On the paragraph you’re reading/ }) as HTMLButtonElement;
    expect(here.disabled).toBe(true);
    expect(here.textContent).toContain('Open the note in reading view first');
    expect(screen.queryByRole('button', { name: /\+ Here|\+ General/ })).toBeNull();
  });

  it('is called Marknest; on a phone its back button goes back to the note', () => {
    const back = vi.fn();
    const { unmount } = setup({ back });
    expect(screen.getByRole('heading', { name: 'Marknest' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Back to note/ })).toBeNull();
    unmount();
    setup({ back }, [], null, true);
    fireEvent.click(screen.getByRole('button', { name: 'Back to note' }));
    expect(back).toHaveBeenCalled();
  });

  it('the header’s notebook button counts the note’s highlights and thoughts, none at 0', () => {
    const button = document.createElement('div');
    button.setAttribute('aria-label', NOTEBOOK_BUTTON);
    showNotebookCount(button, 3);
    expect(button.querySelector('.mn-action-count')?.textContent).toBe('3');
    expect(button.getAttribute('aria-label')).toBe('Marknest notebook (3)');
    showNotebookCount(button, 12);
    expect(button.querySelectorAll('.mn-action-count')).toHaveLength(1);
    expect(button.querySelector('.mn-action-count')?.textContent).toBe('12');
    showNotebookCount(button, 0);
    expect(button.querySelector('.mn-action-count')).toBeNull();
    expect(button.getAttribute('aria-label')).toBe('Marknest notebook');
  });

  it('a stored thought reads back as one', () => {
    expect(asThought(thought('x', 1, { at: P('abc') }, 'b'))).not.toBeNull();
    expect(asThought({ ...thought('x', 1), at: { quote: 1 } as never })).toBeNull();
  });

  it('a saved translation is called one', () => {
    const h = highlight('h9', 'heron', 1) as Highlight;
    const tr = { ...thought('tr', 2, { on: 'h9', at: h.parts[0] }, 'サギ'), source: 'translation' };
    const groups = notebookGroups({ highlights: [h], thoughts: [tr], place: new Map([['h9', { block: 1, start: 0 }], ['tr', { block: 1, start: 0 }]]), sections: ['', ''] });
    render(<NotebookPanel title="walk" groups={groups} placesKnown focusId={null} focusSeq={0} fresh={new Set()} drafts={new Set()} phone={false} actions={{ navigate: vi.fn(), setBody: vi.fn(), done: vi.fn(() => null), deleteThought: vi.fn(() => vi.fn()), deleteHighlight: vi.fn(() => vi.fn()), addGeneral: vi.fn(), renderMarkdown: (el, md) => { el.textContent = md; } }} />);
    const entry = document.querySelector('[data-thought-id="tr"]')!;
    expect(entry.classList.contains('is-translation')).toBe(true);
    expect(within(entry as HTMLElement).getByRole('button', { name: /^Translation/ })).toBeTruthy();
  });
});


describe('the notebook’s dates (Settings → Show dates)', () => {
  let tz: string | undefined;
  beforeAll(() => {
    tz = process.env.TZ;
    process.env.TZ = 'Asia/Tokyo';
  });
  afterAll(() => {
    if (tz === undefined) delete process.env.TZ;
    else process.env.TZ = tz;
  });

  // Made just after midnight in Tokyo (15:05 UTC the day before).
  const MADE = '2026-12-29T15:05:00.000Z';
  const acts: NotebookActions = {
    navigate: vi.fn(), setBody: vi.fn(), done: vi.fn(() => null), deleteThought: vi.fn(() => vi.fn()), deleteHighlight: vi.fn(() => vi.fn()),
    addGeneral: vi.fn(), renderMarkdown: (el, md) => { el.textContent = md; },
  };
  function show(records: { highlights: Highlight[]; thoughts: Thought[] }, opts: { dates?: boolean; phone?: boolean } = {}) {
    const groups = notebookGroups({ ...records, place: null, sections: [] });
    return render(<NotebookPanel title="walk" groups={groups} placesKnown={false} focusId={null} focusSeq={0} fresh={new Set()} drafts={new Set()} phone={opts.phone ?? false} dates={opts.dates ?? true} actions={acts} />);
  }
  const dated = (container: HTMLElement) => [...container.querySelectorAll('time.mn-nb-date')].map((t) => ({ day: t.textContent, title: t.getAttribute('title') }));

  it('every highlight and thought shows the day it was made on this device’s calendar; the time on hover', () => {
    const h = highlight('h1', 'river', 0, { createdAt: MADE, updatedAt: MADE }) as Highlight;
    const bare = highlight('h2', 'heron', 0, { createdAt: '2026-12-30T01:00:00.000Z', updatedAt: '2026-12-30T01:00:00.000Z' }) as Highlight;
    const t = { ...thought('t1', 0, { on: 'h1', at: P('river') }, 'A word.'), createdAt: MADE, updatedAt: MADE };
    const { container } = show({ highlights: [{ ...h, note: 'Low water.' }, bare], thoughts: [t] });
    // The highlight without a note is listed with its date too.
    expect(dated(container)).toEqual([
      { day: '2026-12-30', title: '2026-12-30 00:05' },
      { day: '2026-12-30', title: '2026-12-30 00:05' },
      { day: '2026-12-30', title: '2026-12-30 10:00' },
    ]);
    expect(container.querySelector('time.mn-nb-date')!.getAttribute('dateTime')).toBe(MADE);
  });

  it('a change on the same day or a later one shows only the day it was made (no “edited” this version)', () => {
    const same = { ...thought('t1', 0, {}, 'A.'), createdAt: MADE, updatedAt: '2026-12-30T05:00:00.000Z' };
    const later = { ...thought('t2', 0, {}, 'B.'), createdAt: MADE, updatedAt: '2027-01-15T03:00:00.000Z' };
    const { container } = show({ highlights: [], thoughts: [same, later] });
    expect(dated(container).map((d) => d.day)).toEqual(['2026-12-30', '2026-12-30']);
    expect(container.textContent).not.toMatch(/edited|編集|2027-01-15/);
  });

  it('a highlight read from a note written before this version is dated by the time already in it', () => {
    const before = `${ARTICLE}\n${HEADER}\n${recordLine(highlight('old', 'river', 3))}\n${CLOSE}\n`;
    const h = parseNote(before).records.map((r) => r as Highlight).find((r) => r.id === 'old');
    expect(h).toBeTruthy();
    const { container } = show({ highlights: [h!], thoughts: [] });
    expect(dated(container)).toHaveLength(1);
  });

  it('a time that can’t be read shows no date and breaks nothing', () => {
    const h = highlight('h1', 'river', 0, { createdAt: 'yesterday' }) as Highlight;
    const { container } = show({ highlights: [h], thoughts: [] });
    expect(screen.getByText('river')).toBeTruthy();
    expect(dated(container)).toEqual([]);
  });

  it('a phone: the day alone (no hover); turned off: no dates', () => {
    const h = highlight('h1', 'river', 0, { createdAt: MADE, updatedAt: MADE }) as Highlight;
    const phone = show({ highlights: [h], thoughts: [] }, { phone: true });
    expect(dated(phone.container)).toEqual([{ day: '2026-12-30', title: null }]);
    phone.unmount();
    const off = show({ highlights: [h], thoughts: [] }, { dates: false });
    expect(dated(off.container)).toEqual([]);
  });
});
