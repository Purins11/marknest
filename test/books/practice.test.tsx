// Marknest: practice mode on a PDF's text boxes (lib/practice.ts).
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/books/renderers/pdf/PdfRenderer', async () => ({ PdfRenderer: (await import('./fakeRenderer')).FakePdfRenderer }));

import { __setPdfJs, type App, type TFile } from 'obsidian';
import * as bodySaves from '../../src/books/features/notebook/bodySaves';
import { backend, setBackend } from '../../src/books/lib/backend';
import { answerNumbers } from '../../src/books/lib/practice';
import { pdfLocation } from '../../src/books/model/location';
import { fake } from './fakeRenderer';
import { BooksPlugin } from './plugin';
import { MarginView, VIEW_TYPE } from '../../src/books/view/MarginView';
import { makeApp, manifest, pdfBytes } from './helpers';

const fakePdfjs = {
  getDocument: () => ({
    promise: Promise.resolve({
      numPages: 3,
      getOutline: async () => [],
      getDestination: async () => null,
      getPageIndex: async () => 0,
      destroy: async () => {},
    }),
  }),
};

let app: App;
let plugin: BooksPlugin | null = null;

const viewOf = (file: TFile) => app.workspace.getLeavesOfType(VIEW_TYPE).map((l) => l.view as MarginView).find((v) => v.file === file)!;
const idOf = (view: MarginView) => (view as unknown as { book: { id: string } }).book.id;
const layer = (page: number) => document.querySelector<HTMLElement>(`.tb-layer[data-page="${page}"]`);

const BOX2 = { x: 0.55, y: 0.1, w: 0.4, h: 0.06 };
const AT2 = pdfLocation({ page: 2, start: 14, end: 14, y: BOX2.y, box: BOX2 });
const BOX1 = { x: 0.1, y: 0.5, w: 0.2, h: 0.03 };
const AT1 = pdfLocation({ page: 1, start: 3, end: 3, y: BOX1.y, box: BOX1 });

/** Opens Walden with two saved boxes (page 2 first, page 1 second) and an ordinary thought. */
async function openWithBoxes(): Promise<{ view: MarginView; file: TFile; bookId: string }> {
  __setPdfJs(fakePdfjs);
  app = makeApp();
  const file = app.vault.addBinary('Books/Walden.pdf', pdfBytes('walden'));
  plugin = new BooksPlugin(app, manifest);
  plugin.savedData = {};
  await plugin.onload();
  await plugin.ready;
  await plugin.openInMarknest(file);
  await screen.findByRole('heading', { name: 'Walden' });
  let view = viewOf(file);
  await waitFor(() => expect(view.location.current).not.toBeNull());
  const bookId = idOf(view);
  await backend().createThought({ bookId, body: 'mitochondria', location: AT2, textBox: { color: 'green' } });
  await backend().createThought({ bookId, body: 'ATP synthase', location: AT1, textBox: { color: 'yellow', background: 'none' } });
  await backend().createThought({ bookId, body: 'an ordinary thought', location: null });
  await view.leaf.detach();
  await plugin.openInMarknest(file);
  await screen.findByRole('heading', { name: 'Walden' });
  view = viewOf(file);
  await screen.findByRole('button', { name: 'Text box: mitochondria' });
  return { view, file, bookId };
}

const practiceButton = () => screen.getByRole('button', { name: 'Practice' });
const startPractice = async () => {
  fireEvent.click(practiceButton());
  await screen.findByRole('group', { name: 'Practice' });
};
/** Every place a box's text could be named: labels, tooltips. */
const names = () =>
  [...document.querySelectorAll('[aria-label], [title]')].flatMap((el) => [el.getAttribute('aria-label') ?? '', el.getAttribute('title') ?? '']).join('\n');
const run = (cmd: Parameters<BooksPlugin['reader']['inBook']>[0]) =>
  act(() => {
    plugin!.reader.inBook(cmd, false);
  });

afterEach(async () => {
  fake.textMode = false;
  fake.boxMode = false;
  if (plugin) {
    plugin.unload();
    await plugin.unloading;
    await app.workspace.viewsClosing;
  }
  plugin = null;
  vi.restoreAllMocks();
  setBackend(null);
  bodySaves.resetBodySavesForTests();
  document.body.replaceChildren();
  localStorage.clear();
});

describe('answerNumbers', () => {
  it('numbers the boxes in reading order: page, then top to bottom, then left to right', () => {
    const n = answerNumbers([
      { id: 'c', page: 2, box: { x: 0.5, y: 0.1, w: 0.1, h: 0.1 } },
      { id: 'a', page: 1, box: { x: 0.5, y: 0.5, w: 0.1, h: 0.1 } },
      { id: 'b', page: 2, box: { x: 0.1, y: 0.1, w: 0.1, h: 0.1 } },
      { id: 'd', page: 2, box: { x: 0.1, y: 0.4, w: 0.1, h: 0.1 } },
    ]);
    expect([...n]).toEqual([
      ['a', 1],
      ['b', 2],
      ['c', 3],
      ['d', 4],
    ]);
  });
});

describe('practice mode (PDF, Marknest)', () => {
  it('the toolbar’s Practice button covers every saved box, numbered in reading order, with no text named anywhere', async () => {
    await openWithBoxes();
    expect(practiceButton().getAttribute('aria-pressed')).toBe('false');
    await startPractice();
    expect(practiceButton().getAttribute('aria-pressed')).toBe('true');
    const one = within(layer(1)!).getByRole('button', { name: 'Hidden answer 1' });
    const two = within(layer(2)!).getByRole('button', { name: 'Hidden answer 2' });
    for (const b of [one, two]) {
      const box = b.closest<HTMLElement>('.pdf-tb')!;
      expect(box.classList.contains('is-covered')).toBe(true);
      expect(b.querySelector('.pdf-tb-answer-text')!.getAttribute('aria-hidden')).toBe('true');
    }
    // A box with no background is covered too; place and size stay as they were.
    expect(one.closest('.pdf-tb')!.classList.contains('is-clear')).toBe(true);
    const box2 = two.closest<HTMLElement>('.pdf-tb')!;
    expect([box2.style.left, box2.style.top, box2.style.width]).toEqual(['55%', '10%', '40%']);
    expect(one.textContent).toContain('1');
    expect(names()).not.toMatch(/mitochondria|ATP/);
    expect(screen.getByRole('group', { name: 'Practice' }).textContent).toContain('2 of 2 hidden');
  });

  it('a tap shows a box’s answer and another covers it; Enter works the same (a button)', async () => {
    await openWithBoxes();
    await startPractice();
    const two = screen.getByRole('button', { name: 'Hidden answer 2' });
    expect(two.tagName).toBe('BUTTON');
    expect(two.getAttribute('type')).toBe('button');
    fireEvent.click(two);
    const shown = screen.getByRole('button', { name: 'Answer 2: mitochondria' });
    expect(shown.closest('.pdf-tb')!.classList.contains('is-revealed')).toBe(true);
    expect(screen.getByRole('group', { name: 'Practice' }).textContent).toContain('1 of 2 hidden');
    expect(names()).not.toMatch(/ATP/);
    fireEvent.click(shown);
    expect(screen.getByRole('button', { name: 'Hidden answer 2' })).toBeTruthy();
    expect(names()).not.toMatch(/mitochondria/);
  });

  it('Show all and Hide all, on the bar and as commands; the commands are there only while practising', async () => {
    await openWithBoxes();
    expect(plugin!.reader.inBook('showAllAnswers', true)).toBe(false);
    expect(plugin!.reader.inBook('togglePractice', true)).toBe(true);
    run('togglePractice');
    const bar = await screen.findByRole('group', { name: 'Practice' });
    fireEvent.click(within(bar).getByRole('button', { name: 'Show all' }));
    expect(screen.getByRole('button', { name: 'Answer 1: ATP synthase' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Answer 2: mitochondria' })).toBeTruthy();
    fireEvent.click(within(bar).getByRole('button', { name: 'Hide all' }));
    expect(screen.getAllByRole('button', { name: /^Hidden answer/ })).toHaveLength(2);
    run('showAllAnswers');
    expect(screen.queryAllByRole('button', { name: /^Hidden answer/ })).toHaveLength(0);
    run('hideAllAnswers');
    expect(screen.getAllByRole('button', { name: /^Hidden answer/ })).toHaveLength(2);
    // × on the bar stops it.
    fireEvent.click(within(bar).getByRole('button', { name: 'Stop practice' }));
    expect(screen.queryByRole('group', { name: 'Practice' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Text box: mitochondria' })).toBeTruthy();
  });

  it('nothing in a box changes while practising: taps, a long press, drags, the arrows, Delete; no box is placed', async () => {
    const { bookId } = await openWithBoxes();
    const before = await backend().listThoughts(bookId);
    const update = vi.spyOn(backend(), 'updateThought');
    const remove = vi.spyOn(backend(), 'deleteThought');
    const create = vi.spyOn(backend(), 'createThought');
    await startPractice();
    const b = screen.getByRole('button', { name: 'Hidden answer 2' });
    const box = b.closest<HTMLElement>('.pdf-tb')!;
    // A long press and a drag on it.
    fireEvent.pointerDown(b, { button: 0, isPrimary: true, pointerId: 1, clientX: 10, clientY: 10 });
    await new Promise((r) => setTimeout(r, 700));
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 80, clientY: 90 });
    fireEvent.pointerUp(window, { pointerId: 1, clientX: 80, clientY: 90 });
    for (const key of ['ArrowRight', 'ArrowDown', 'Delete', 'Backspace', 'Enter']) {
      fireEvent.keyDown(box.querySelector('button')!, { key });
      fireEvent.keyDown(box.querySelector('button')!, { key, shiftKey: true });
    }
    // Taps only show and hide.
    fireEvent.click(box.querySelector('button')!);
    fireEvent.click(box.querySelector('button')!);
    fireEvent.doubleClick(box.querySelector('button')!);
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(document.querySelector('.pdf-tb-bar, .pdf-tb-grip, .pdf-tb-resize')).toBeNull();
    expect([box.style.left, box.style.top, box.style.width]).toEqual(['55%', '10%', '40%']);
    // Text mode can't start, and a placing reported anyway makes no box.
    const text = screen.getByRole('button', { name: 'Write on the Page' }) as HTMLButtonElement;
    expect(text.disabled).toBe(true);
    expect(fake.textMode).toBe(false);
    act(() => fake.emitText({ location: AT2, rect: new DOMRect(300, 80, 240, 48) }));
    expect(screen.queryByRole('textbox', { name: 'New text box' })).toBeNull();
    await new Promise((r) => setTimeout(r, 50));
    expect(update).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    expect(await backend().listThoughts(bookId)).toEqual(before);
  });

  it('turned off, the boxes are as before: their text, and a click writes in one', async () => {
    await openWithBoxes();
    await startPractice();
    fireEvent.click(screen.getByRole('button', { name: 'Hidden answer 1' }));
    fireEvent.click(practiceButton());
    expect(screen.queryByRole('group', { name: 'Practice' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Text box: ATP synthase' })).toBeTruthy();
    // On again, every box starts covered: what was shown before is forgotten.
    await startPractice();
    expect(screen.getAllByRole('button', { name: /^Hidden answer/ })).toHaveLength(2);
    fireEvent.click(practiceButton());
    fireEvent.click(screen.getByRole('button', { name: 'Text box: mitochondria' }));
    expect(await screen.findByRole('textbox', { name: 'Text box' })).toBeTruthy();
  });

  it('started while a saved box is written in: what was written is saved first, then the box is covered', async () => {
    const { bookId } = await openWithBoxes();
    fireEvent.click(screen.getByRole('button', { name: 'Text box: mitochondria' }));
    const input = await screen.findByRole('textbox', { name: 'Text box' });
    fireEvent.change(input, { target: { value: 'mitochondrion' } });
    run('togglePractice');
    await waitFor(async () => expect((await backend().listThoughts(bookId)).find((t) => t.textBox?.color === 'green')?.body).toBe('mitochondrion'));
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(await screen.findByRole('button', { name: 'Hidden answer 2' })).toBeTruthy();
  });

  it('started while a new box is written in: it is saved first, and covered with the rest', async () => {
    const { bookId } = await openWithBoxes();
    fireEvent.click(screen.getByRole('button', { name: 'Write on the Page' }));
    await waitFor(() => expect(fake.textMode).toBe(true));
    const at3 = pdfLocation({ page: 3, start: 0, end: 0, y: 0.2, box: { x: 0.1, y: 0.2, w: 0.3, h: 0.05 } });
    act(() => fake.emitText({ location: at3, rect: new DOMRect(30, 80, 240, 48) }));
    const input = await screen.findByRole('textbox', { name: 'New text box' });
    fireEvent.change(input, { target: { value: 'ribosome' } });
    run('togglePractice');
    await waitFor(async () => expect((await backend().listThoughts(bookId)).map((t) => t.body)).toContain('ribosome'));
    expect(await within(layer(3)!).findByRole('button', { name: 'Hidden answer 3' })).toBeTruthy();
    expect(names()).not.toMatch(/ribosome/);
  });

  it('covered boxes stay covered, and shown ones shown, through a zoom and a page turned there and back', async () => {
    await openWithBoxes();
    await startPractice();
    fireEvent.click(screen.getByRole('button', { name: 'Hidden answer 1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Zoom In' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next Page' }));
    fireEvent.click(screen.getByRole('button', { name: 'Previous Page' }));
    fireEvent.click(screen.getByRole('button', { name: 'Zoom Out' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Hidden answer 2' })).toBeTruthy());
    expect(screen.getByRole('button', { name: 'Answer 1: ATP synthase' })).toBeTruthy();
  });

  it('the notebook lists a covered box by its number, with no name, menu, editor or text; shown, its text', async () => {
    await openWithBoxes();
    const button = screen.getByRole('button', { name: 'Notebook' });
    if (button.getAttribute('aria-pressed') !== 'true') fireEvent.click(button);
    const notebook = await screen.findByRole('complementary', { name: 'Notebook' });
    await waitFor(() => expect(notebook.textContent).toContain('mitochondria'));
    await startPractice();
    await waitFor(() => expect(notebook.textContent).not.toMatch(/mitochondria|ATP/));
    expect(within(notebook).getByRole('button', { name: 'Go to hidden answer 2' }).textContent).toBe('TextHidden answer 2');
    const entry = notebook.querySelector<HTMLElement>('.nb-thought.is-practice')!;
    expect(entry.querySelector('.nb-menu-btn, [contenteditable], textarea')).toBeNull();
    // The ordinary thought is as ever.
    expect(notebook.textContent).toContain('an ordinary thought');
    expect(names()).not.toMatch(/mitochondria|ATP/);
    fireEvent.click(screen.getByRole('button', { name: 'Hidden answer 2' }));
    await waitFor(() => expect(notebook.textContent).toContain('mitochondria'));
    expect(notebook.textContent).not.toContain('ATP');
  });

  it('in focus mode the bar stays and the margin and its dots show no box', async () => {
    await openWithBoxes();
    await startPractice();
    run('toggleFocus');
    await waitFor(() => expect(document.querySelector('.reader[data-focus]')).toBeTruthy());
    expect(screen.getByRole('group', { name: 'Practice' })).toBeTruthy();
    expect(document.querySelector('.pdf-margin')!.textContent).not.toMatch(/mitochondria|ATP/);
    expect(names()).not.toMatch(/mitochondria|ATP/);
  });

  it('is not saved: the book opened again shows its boxes as ever', async () => {
    const { view, file } = await openWithBoxes();
    await startPractice();
    await view.leaf.detach();
    await plugin!.openInMarknest(file);
    await screen.findByRole('heading', { name: 'Walden' });
    expect(await screen.findByRole('button', { name: 'Text box: mitochondria' })).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'Practice' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Practice' }).getAttribute('aria-pressed')).toBe('false');
  });
});
