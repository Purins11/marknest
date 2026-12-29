// Marknest's own: a press on a margin note (or a button) never adds a thought, even when the note moves away
// before the click lands; and pressing a button in a note's bar doesn't focus the note (so it doesn't move).
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { MarginPlus } from '../../src/books/features/marginalia/MarginPlus';
import { keepPlaceOnPress, MarginNote, type MarginNoteActions } from '../../src/books/features/marginalia/MarginNote';
import type { MarginEntry } from '../../src/books/features/marginalia/marginModel';
import type { Location, Thought } from '../../src/books/model/types';
import type { PageLayout } from '../../src/books/renderers/types';

const layout: PageLayout = { scale: 1, pages: [{ page: 1, top: 0, left: 0, width: 600, height: 800, ready: true }] };
const line: Location = { kind: 'pdf', value: { page: 1, start: 0, end: 0, y: 0.1 }, label: 'p. 1' };

/** A scroller holding a note and a button in the margin, with the "+" listening on it (jsdom: the box is at 0,0). */
function setup() {
  const scroller = document.createElement('div');
  scroller.innerHTML = '<div class="margin-note"><div class="margin-note-bar"><button type="button">⋯</button></div></div><button type="button" class="other">x</button>';
  document.body.append(scroller);
  const onAdd = vi.fn();
  render(<MarginPlus scroller={scroller} layout={layout} columnRight={900} pointAt={() => line} onAdd={onAdd} />);
  const at = { clientX: 700, clientY: 100, button: 0, detail: 1 };
  return { scroller, onAdd, at, note: scroller.querySelector('.margin-note')!, menu: scroller.querySelector('.margin-note button')!, other: scroller.querySelector('.other')! };
}

describe('MarginPlus (Marknest): where the press began', () => {
  it('a click on empty margin adds a thought at the line', () => {
    const { scroller, onAdd, at } = setup();
    fireEvent.mouseDown(scroller, at);
    fireEvent.click(scroller, at);
    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(onAdd).toHaveBeenCalledWith(line);
    scroller.remove();
  });

  it('a press on a note’s ⋯ whose release lands on empty margin (the note moved to its line) adds nothing', () => {
    const { scroller, onAdd, at, menu } = setup();
    fireEvent.mouseDown(menu, at);
    // The note has moved away: the click goes to what the two targets share, the margin itself.
    fireEvent.click(scroller, at);
    expect(onAdd).not.toHaveBeenCalled();
    scroller.remove();
  });

  it('a press on a note’s body, or on any button in the margin, adds nothing either', () => {
    const { scroller, onAdd, at, note, other } = setup();
    fireEvent.mouseDown(note, at);
    fireEvent.click(scroller, at);
    fireEvent.mouseDown(other, at);
    fireEvent.click(scroller, at);
    expect(onAdd).not.toHaveBeenCalled();
    // The next press on empty margin adds as before.
    fireEvent.mouseDown(scroller, at);
    fireEvent.click(scroller, at);
    expect(onAdd).toHaveBeenCalledTimes(1);
    scroller.remove();
  });
});

describe('MarginNote (Marknest): a press in the bar keeps the note where it is', () => {
  it('keepPlaceOnPress: a left press on a button (or inside one) keeps focus; elsewhere, or another button, it doesn’t', () => {
    const bar = document.createElement('div');
    bar.innerHTML = '<button type="button"><span>⋯</span></button><span class="text">x</span>';
    const press = (target: Element, button = 0) => {
      const e = { target, button, preventDefault: vi.fn() };
      keepPlaceOnPress(e);
      return e.preventDefault.mock.calls.length > 0;
    };
    expect(press(bar.querySelector('button')!)).toBe(true);
    expect(press(bar.querySelector('button span')!)).toBe(true);
    expect(press(bar.querySelector('.text')!)).toBe(false);
    expect(press(bar.querySelector('button')!, 2)).toBe(false);
  });

  it('in a note: pressing ⋯ is default-prevented and doesn’t focus the note; the click still opens the menu', () => {
    const thought: Thought = {
      id: 't1', bookId: 'b1', body: 'A thought', anchorId: null, location: JSON.stringify(line), position: 0,
      createdAt: '2026-12-29T00:00:00.000Z', updatedAt: '2026-12-29T00:00:00.000Z',
      labelSection: null, labelSnippet: 'p. 1', labelCustom: null,
    };
    const entry: MarginEntry = { thought, location: line, page: 1, anchor: null, color: null };
    const actions = new Proxy({}, { get: () => () => Promise.resolve() }) as unknown as MarginNoteActions;
    const onFocusChange = vi.fn();
    render(<MarginNote entry={entry} actions={actions} onFocusChange={onFocusChange} />);
    const menu = screen.getByRole('button', { name: /^Actions for thought/ });
    expect(fireEvent.mouseDown(menu, { button: 0 })).toBe(false);
    expect(onFocusChange).not.toHaveBeenCalled();
    fireEvent.click(menu);
    expect(screen.getByRole('menu')).toBeTruthy();
  });
});
