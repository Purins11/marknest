// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: obsidian/test/textBoxMode.test.tsx.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: import paths, Marknest’s test plugin (plugin.ts), and a box being written in that looks again
// when its scroller shrinks (Obsidian on a phone), and a box's text size (A− and A+), the last one chosen for the next box.
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/books/renderers/pdf/PdfRenderer', async () => ({ PdfRenderer: (await import('./fakeRenderer')).FakePdfRenderer }));

import { __math, __setPdfJs, type App, type TFile } from 'obsidian';
import { keepInView, placeBar } from '../../src/books/features/reader/textBox/TextBoxLayer';
import * as bodySaves from '../../src/books/features/notebook/bodySaves';
import { backend, setBackend } from '../../src/books/lib/backend';
import { pdfLocation, serializeLocation } from '../../src/books/model/location';
import { fake } from './fakeRenderer';
import { BooksPlugin } from './plugin';
import { MarginView, VIEW_TYPE } from '../../src/books/view/MarginView';
import { makeApp, manifest, pdfBytes } from './helpers';

/** Text boxes on PDF pages (fork), stage 1: place one, write in it, save it, see it again. */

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

async function openWalden(): Promise<{ view: MarginView; file: TFile }> {
  __setPdfJs(fakePdfjs);
  app = makeApp();
  const file = app.vault.addBinary('Books/Walden.pdf', pdfBytes('walden'));
  plugin = new BooksPlugin(app, manifest);
  plugin.savedData = {};
  await plugin.onload();
  await plugin.ready;
  await plugin.openInMarknest(file);
  await screen.findByRole('heading', { name: 'Walden' });
  const view = viewOf(file);
  await waitFor(() => expect(view.location.current).not.toBeNull());
  return { view, file };
}

const viewOf = (file: TFile) => app.workspace.getLeavesOfType(VIEW_TYPE).map((l) => l.view as MarginView).find((v) => v.file === file)!;
const idOf = (view: MarginView) => (view as unknown as { book: { id: string } }).book.id;

async function reopen(view: MarginView, file: TFile) {
  await view.leaf.detach();
  await plugin!.openInMarknest(file);
  await screen.findByRole('heading', { name: 'Walden' });
  return viewOf(file);
}

const layer = (page: number) => document.querySelector<HTMLElement>(`.tb-layer[data-page="${page}"]`);
const BOX = { x: 0.55, y: 0.1, w: 0.4, h: 0.06 };
const AT = pdfLocation({ page: 2, start: 14, end: 14, y: BOX.y, box: BOX });

/** Turns Text mode on with its button and places a text box (the renderer's report). */
async function place(location = AT) {
  fireEvent.click(await screen.findByRole('button', { name: 'Write on the Page' }));
  await waitFor(() => expect(fake.textMode).toBe(true));
  act(() => fake.emitText({ location, rect: new DOMRect(300, 80, 240, 48) }));
  return screen.findByRole('textbox', { name: 'New text box' });
}

/** Writing in a box, then leaving it for somewhere else in the window. */
function write(input: HTMLElement, text: string) {
  fireEvent.change(input, { target: { value: text } });
  act(() => {
    input.blur();
  });
}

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

describe('Text mode (PDF, fork)', () => {
  it('the toolbar’s Text button turns it on and off; Esc stops it; Box and Text are never on together', async () => {
    await openWalden();
    const text = await screen.findByRole('button', { name: 'Write on the Page' });
    const box = screen.getByRole('button', { name: 'Box an Area' });
    expect(text.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(text);
    await waitFor(() => expect(fake.textMode).toBe(true));
    expect(text.getAttribute('aria-pressed')).toBe('true');
    fireEvent.keyDown(text, { key: 'Escape' });
    await waitFor(() => expect(fake.textMode).toBe(false));
    fireEvent.click(text);
    await waitFor(() => expect(fake.textMode).toBe(true));
    fireEvent.click(box);
    await waitFor(() => expect(fake.boxMode).toBe(true));
    expect(fake.textMode).toBe(false);
    fireEvent.click(text);
    await waitFor(() => expect(fake.textMode).toBe(true));
    expect(fake.boxMode).toBe(false);
  });

  it('a placed box is written in at once, on its page, where it was placed; Text mode ends', async () => {
    await openWalden();
    const input = await place();
    expect(document.activeElement).toBe(input);
    expect(layer(2)!.contains(input)).toBe(true);
    const el = input.closest<HTMLElement>('.pdf-tb')!;
    expect(el.style.left).toBe('55%');
    expect(el.style.top).toBe('10%');
    expect(el.style.width).toBe('40%');
    expect(parseFloat(el.style.minHeight)).toBeCloseTo(6, 5);
    await waitFor(() => expect(fake.textMode).toBe(false));
  });

  it('left with text in it, it is saved as a thought with a textBox, at the box; then it shows its text', async () => {
    const { view } = await openWalden();
    const bookId = idOf(view);
    write(await place(), 'ここが要点\n二行目');
    await waitFor(async () => expect(await backend().listThoughts(bookId)).toHaveLength(1));
    const [t] = await backend().listThoughts(bookId);
    expect(t).toMatchObject({ body: 'ここが要点\n二行目', anchorId: null, location: serializeLocation(AT), textBox: { color: 'yellow' } });
    const shown = await within(layer(2)!).findByRole('button', { name: 'Text box: ここが要点\n二行目' });
    expect(shown.textContent).toBe('ここが要点\n二行目');
    expect(screen.queryByRole('textbox', { name: 'New text box' })).toBeNull();
  });

  it('Esc in a new box, or leaving it blank, saves nothing and the box is gone', async () => {
    const { view } = await openWalden();
    const bookId = idOf(view);
    const first = await place();
    fireEvent.change(first, { target: { value: 'never mind' } });
    fireEvent.keyDown(first, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('textbox', { name: 'New text box' })).toBeNull());
    write(await place(), '   \n ');
    await waitFor(() => expect(screen.queryByRole('textbox', { name: 'New text box' })).toBeNull());
    expect(await backend().listThoughts(bookId)).toHaveLength(0);
    expect(layer(2)!.querySelector('.pdf-tb')).toBeNull();
  });

  it('Esc in a new box is the box’s: the reader’s own Esc (focus mode) is left alone', async () => {
    await openWalden();
    const input = await place();
    const seen = vi.fn();
    window.addEventListener('keydown', seen);
    fireEvent.keyDown(input, { key: 'Escape' });
    window.removeEventListener('keydown', seen);
    expect(seen).not.toHaveBeenCalled();
  });

  it('saved boxes show again when the book opens, each on its page; the margin shows none of them', async () => {
    const first = await openWalden();
    const bookId = idOf(first.view);
    await backend().createThought({ bookId, body: 'on page two', location: AT, textBox: { color: 'green' } });
    const third = pdfLocation({ page: 3, start: 0, end: 0, y: 0.5, box: { x: 0.1, y: 0.5, w: 0.3, h: 0.04 } });
    await backend().createThought({ bookId, body: 'on page three', location: third, textBox: { color: 'blue' } });
    await reopen(first.view, first.file);
    // The layers are the new reader's: made once its boxes render.
    const two = await screen.findByRole('button', { name: 'Text box: on page two' });
    expect(layer(2)!.contains(two)).toBe(true);
    expect(two.closest('.pdf-tb')!.classList.contains('is-green')).toBe(true);
    const three = await screen.findByRole('button', { name: 'Text box: on page three' });
    expect(layer(3)!.contains(three)).toBe(true);
    expect(three.closest<HTMLElement>('.pdf-tb')!.style.left).toBe('10%');
    expect(document.querySelector('.pdf-margin')!.textContent).not.toContain('on page');
  });

  it('a click writes in a saved box; leaving it saves the new text, and Esc does too', async () => {
    const first = await openWalden();
    const bookId = idOf(first.view);
    await backend().createThought({ bookId, body: 'before', location: AT, textBox: { color: 'yellow' } });
    await reopen(first.view, first.file);
    fireEvent.click(await screen.findByRole('button', { name: 'Text box: before' }));
    const input = await screen.findByRole('textbox', { name: 'Text box' });
    expect((input as HTMLTextAreaElement).value).toBe('before');
    expect(document.activeElement).toBe(input);
    write(input, 'after');
    await waitFor(async () => expect((await backend().listThoughts(bookId))[0].body).toBe('after'));
    fireEvent.click(await screen.findByRole('button', { name: 'Text box: after' }));
    const again = await screen.findByRole('textbox', { name: 'Text box' });
    fireEvent.change(again, { target: { value: 'after Esc' } });
    fireEvent.keyDown(again, { key: 'Escape' });
    await waitFor(async () => expect((await backend().listThoughts(bookId))[0].body).toBe('after Esc'));
    // The keyboard stays on the box.
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Text box: after Esc' })));
    const [t] = await backend().listThoughts(bookId);
    expect(t).toMatchObject({ location: serializeLocation(AT), textBox: { color: 'yellow' } });
  });

  it('emptied and left, a box is deleted with Undo; Undo brings it back as a text box, where it was', async () => {
    const first = await openWalden();
    const bookId = idOf(first.view);
    await backend().createThought({ bookId, body: 'to delete', location: AT, textBox: { color: 'pink' } });
    await reopen(first.view, first.file);
    fireEvent.click(await screen.findByRole('button', { name: 'Text box: to delete' }));
    write(await screen.findByRole('textbox', { name: 'Text box' }), '');
    await waitFor(async () => expect(await backend().listThoughts(bookId)).toHaveLength(0));
    await waitFor(() => expect(layer(2)!.querySelector('.pdf-tb')).toBeNull());
    fireEvent.click(await screen.findByRole('button', { name: /^Undo/ }));
    await waitFor(async () => expect(await backend().listThoughts(bookId)).toHaveLength(1));
    const [back] = await backend().listThoughts(bookId);
    expect(back).toMatchObject({ body: 'to delete', location: serializeLocation(AT), textBox: { color: 'pink' } });
    await within(layer(2)!).findByRole('button', { name: 'Text box: to delete' });
  });

  it('the notebook lists a text box as Text', async () => {
    const first = await openWalden();
    const bookId = idOf(first.view);
    await backend().createThought({ bookId, body: 'in the notebook', location: AT, textBox: { color: 'yellow' } });
    await reopen(first.view, first.file);
    const button = screen.getByRole('button', { name: 'Notebook' });
    if (button.getAttribute('aria-pressed') !== 'true') fireEvent.click(button);
    const notebook = await screen.findByRole('complementary', { name: 'Notebook' });
    await waitFor(() => expect(notebook.querySelector('.nb-thought')).toBeTruthy());
    expect(notebook.querySelector('.nb-thought .nb-thought-head')?.firstChild?.textContent).toBe('Text');
  });
});

describe('a saved text box’s tools (PDF, fork, stage 2)', () => {
  /** Opens the book with one saved box, and starts writing in it. */
  async function writing(color: 'yellow' | 'green' | 'blue' | 'pink' | 'purple' = 'yellow', at = AT) {
    const first = await openWalden();
    const bookId = idOf(first.view);
    await backend().createThought({ bookId, body: 'a box', location: at, textBox: { color } });
    await reopen(first.view, first.file);
    fireEvent.click(await screen.findByRole('button', { name: 'Text box: a box' }));
    const input = await screen.findByRole('textbox', { name: 'Text box' });
    const box = input.closest<HTMLElement>('.pdf-tb')!;
    return { bookId, input, box, bar: within(box).getByRole('toolbar', { name: 'Text box' }) };
  }
  const saved = async (bookId: string) => (await backend().listThoughts(bookId))[0];

  it('writing shows a bar of the five colours (its own pressed) and Delete, a grip and a corner; a new box has none', async () => {
    const { bar, box } = await writing('green');
    const colors = within(bar).getAllByRole('button').filter((b) => b.classList.contains('pdf-tb-color'));
    expect(colors.map((b) => [b.getAttribute('aria-label'), b.getAttribute('aria-pressed')])).toEqual([
      ['Yellow', 'false'],
      ['Green', 'true'],
      ['Blue', 'false'],
      ['Pink', 'false'],
      ['Purple', 'false'],
    ]);
    expect(within(bar).getByRole('button', { name: 'Delete text box' })).toBeTruthy();
    expect(within(box).getByRole('button', { name: 'Move text box' })).toBeTruthy();
    expect(within(box).getByRole('button', { name: 'Resize text box' })).toBeTruthy();
    // Marknest: named without aria-label, which Obsidian would show as a tooltip over the box.
    expect(bar.hasAttribute('aria-label')).toBe(false);
    act(() => (document.activeElement as HTMLElement).blur());
    expect(within(box).queryByRole('toolbar')).toBeNull();
    const input = await place(pdfLocation({ page: 1, start: 0, end: 0, y: 0.5, box: { x: 0.1, y: 0.5, w: 0.3, h: 0.03 } }));
    expect(within(input.closest<HTMLElement>('.pdf-tb')!).queryByRole('toolbar')).toBeNull();
  });

  it('the bar is placed again when its scroller scrolls or changes size, not only when the box is drawn (Marknest)', async () => {
    const first = await openWalden();
    await backend().createThought({ bookId: idOf(first.view), body: 'a box', location: AT, textBox: { color: 'yellow' } });
    await reopen(first.view, first.file);
    const saved = await screen.findByRole('button', { name: 'Text box: a box' });
    // The reader's scroller (the fake renderer has none): the layer's parent.
    const scroller = saved.closest<HTMLElement>('.tb-layer')!.parentElement!;
    scroller.classList.add('pdf-scroller');
    fireEvent.click(saved);
    const input = await screen.findByRole('textbox', { name: 'Text box' });
    const bar = within(input.closest<HTMLElement>('.pdf-tb')!).getByRole('toolbar', { name: 'Text box' });
    let left = 100;
    vi.spyOn(scroller, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 800, 600));
    Object.defineProperty(scroller, 'clientWidth', { configurable: true, value: 800 });
    vi.spyOn(bar, 'getBoundingClientRect').mockImplementation(() => new DOMRect(left, 0, 300, 30));
    fireEvent.scroll(scroller);
    expect(bar.style.transform).toBe('');
    // Scrolled (or the pane narrowed) so the bar's right is 100 px past the scroller's: it moves left.
    left = 600;
    fireEvent.scroll(scroller);
    expect(bar.style.transform).toBe('translateX(-104px)');
  });

  it('a colour on the bar recolours the box and is saved; writing goes on', async () => {
    const { bookId, bar, box, input } = await writing();
    fireEvent.pointerDown(within(bar).getByRole('button', { name: 'Blue' }), { button: 0, isPrimary: true });
    fireEvent.click(within(bar).getByRole('button', { name: 'Blue' }));
    await waitFor(async () => expect((await saved(bookId)).textBox).toEqual({ color: 'blue' }));
    await waitFor(() => expect(box.classList.contains('is-blue')).toBe(true));
    expect(within(bar).getByRole('button', { name: 'Blue' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('textbox', { name: 'Text box' })).toBe(input);
  });

  it('No background (fork): the box loses its ground and frame and is saved so; a colour keeps it; pressed again, both come back', async () => {
    const { bookId, bar, box, input } = await writing('green');
    const clear = within(bar).getByRole('button', { name: 'No background' });
    expect(clear.getAttribute('aria-pressed')).toBe('false');
    expect(box.classList.contains('is-clear')).toBe(false);
    fireEvent.click(clear);
    await waitFor(async () => expect((await saved(bookId)).textBox).toEqual({ color: 'green', background: 'none' }));
    await waitFor(() => expect(box.classList.contains('is-clear')).toBe(true));
    expect(within(bar).getByRole('button', { name: 'No background' }).getAttribute('aria-pressed')).toBe('true');
    // Still writing, in the writing look (is-editing): the frameless look is for the finished box.
    expect(screen.getByRole('textbox', { name: 'Text box' })).toBe(input);
    expect(box.classList.contains('is-editing')).toBe(true);
    // A colour keeps it without a ground.
    fireEvent.click(within(bar).getByRole('button', { name: 'Blue' }));
    await waitFor(async () => expect((await saved(bookId)).textBox).toEqual({ color: 'blue', background: 'none' }));
    fireEvent.click(within(bar).getByRole('button', { name: 'No background' }));
    await waitFor(async () => expect((await saved(bookId)).textBox).toEqual({ color: 'blue' }));
    await waitFor(() => expect(box.classList.contains('is-clear')).toBe(false));
  });

  it('a box saved without a ground opens without one, and Undo after Delete brings it back so', async () => {
    const first = await openWalden();
    const bookId = idOf(first.view);
    await backend().createThought({ bookId, body: 'clear box', location: AT, textBox: { color: 'pink', background: 'none' } });
    await reopen(first.view, first.file);
    const shown = await screen.findByRole('button', { name: 'Text box: clear box' });
    const box = shown.closest<HTMLElement>('.pdf-tb')!;
    expect([...box.classList]).toEqual(expect.arrayContaining(['is-pink', 'is-clear']));
    expect(box.classList.contains('is-editing')).toBe(false);
    fireEvent.click(shown);
    const bar = within(await waitFor(() => box.querySelector<HTMLElement>('[role="toolbar"]')!)).getByRole('button', { name: 'Delete text box' });
    fireEvent.click(bar);
    await waitFor(async () => expect(await backend().listThoughts(bookId)).toHaveLength(0));
    fireEvent.click(await screen.findByRole('button', { name: /^Undo/ }));
    await waitFor(async () => expect((await backend().listThoughts(bookId))[0]?.textBox).toEqual({ color: 'pink', background: 'none' }));
    const back = await screen.findByRole('button', { name: 'Text box: clear box' });
    expect(back.closest('.pdf-tb')!.classList.contains('is-clear')).toBe(true);
  });

  it('focus moving onto its tools is still writing; Tab past them, or Esc on them, ends it and saves', async () => {
    const { bookId, bar, input } = await writing();
    fireEvent.change(input, { target: { value: 'a box, edited' } });
    const pink = within(bar).getByRole('button', { name: 'Pink' });
    fireEvent.blur(input, { relatedTarget: pink });
    act(() => pink.focus());
    expect(screen.getByRole('textbox', { name: 'Text box' })).toBe(input);
    fireEvent.keyDown(pink, { key: 'Escape' });
    await waitFor(async () => expect((await saved(bookId)).body).toBe('a box, edited'));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Text box: a box, edited' })));
  });

  it('Delete on the bar deletes it: "Text deleted · Undo" brings it back with its text, colour and place', async () => {
    const { bookId, bar } = await writing('purple');
    fireEvent.click(within(bar).getByRole('button', { name: 'Delete text box' }));
    await waitFor(async () => expect(await backend().listThoughts(bookId)).toHaveLength(0));
    await screen.findByText('Text deleted');
    await waitFor(() => expect(layer(2)!.querySelector('.pdf-tb')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: /^Undo/ }));
    await waitFor(async () => expect(await backend().listThoughts(bookId)).toHaveLength(1));
    expect(await saved(bookId)).toMatchObject({ body: 'a box', textBox: { color: 'purple' }, location: serializeLocation(AT) });
    await screen.findByRole('button', { name: 'Text box: a box' });
  });

  it('dragging the grip moves it within its page; the new place is saved with the text nearest its top left', async () => {
    const { bookId, box } = await writing();
    vi.spyOn(layer(2)!, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 600, 800));
    const grip = within(box).getByRole('button', { name: 'Move text box' });
    fireEvent.pointerDown(grip, { button: 0, isPrimary: true, pointerId: 3, clientX: 300, clientY: 100 });
    act(() => {
      window.dispatchEvent(new PointerEvent('pointermove', { pointerId: 3, clientX: 240, clientY: 180 }));
    });
    // While dragged the box follows (-60px of 600, +80px of 800).
    expect(box.style.left).toBe('45%');
    expect(box.style.top).toBe('20%');
    act(() => {
      window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 3, clientX: 240, clientY: 180 }));
    });
    const moved = { x: 0.45, y: 0.2, w: BOX.w, h: BOX.h };
    await waitFor(async () => expect((await saved(bookId)).location).toBe(serializeLocation(pdfLocation({ page: 2, start: 42, end: 42, y: 0.2, box: moved }))));
    expect((await saved(bookId)).textBox).toEqual({ color: 'yellow' });
    // Past the page's edge it stops at the edge.
    fireEvent.pointerDown(grip, { button: 0, isPrimary: true, pointerId: 4, clientX: 300, clientY: 100 });
    act(() => {
      window.dispatchEvent(new PointerEvent('pointermove', { pointerId: 4, clientX: 2000, clientY: -500 }));
      window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 4, clientX: 2000, clientY: -500 }));
    });
    await waitFor(async () => expect(JSON.parse((await saved(bookId)).location!).value.box).toEqual({ x: 0.6, y: 0, w: BOX.w, h: BOX.h }));
  });

  it('dragging the corner resizes it from its top left, never below the smallest size', async () => {
    const { bookId, box } = await writing();
    vi.spyOn(layer(2)!, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 600, 800));
    const corner = within(box).getByRole('button', { name: 'Resize text box' });
    fireEvent.pointerDown(corner, { button: 0, isPrimary: true, pointerId: 5, clientX: 570, clientY: 128 });
    act(() => {
      window.dispatchEvent(new PointerEvent('pointermove', { pointerId: 5, clientX: 510, clientY: 208 }));
      window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 5, clientX: 510, clientY: 208 }));
    });
    await waitFor(async () => expect(JSON.parse((await saved(bookId)).location!).value.box).toEqual({ x: 0.55, y: 0.1, w: 0.3, h: 0.16 }));
    fireEvent.pointerDown(corner, { button: 0, isPrimary: true, pointerId: 6, clientX: 510, clientY: 208 });
    act(() => {
      window.dispatchEvent(new PointerEvent('pointermove', { pointerId: 6, clientX: -900, clientY: -900 }));
      window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 6, clientX: -900, clientY: -900 }));
    });
    await waitFor(async () => expect(JSON.parse((await saved(bookId)).location!).value.box).toEqual({ x: 0.55, y: 0.1, w: 0.04, h: 0.01 }));
  });

  it('a drag that ends where it began, or is cancelled, saves nothing', async () => {
    const { bookId, box } = await writing();
    const before = (await saved(bookId)).updatedAt;
    vi.spyOn(layer(2)!, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 600, 800));
    const grip = within(box).getByRole('button', { name: 'Move text box' });
    fireEvent.pointerDown(grip, { button: 0, isPrimary: true, pointerId: 7, clientX: 300, clientY: 100 });
    act(() => {
      window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 7, clientX: 300, clientY: 100 }));
    });
    fireEvent.pointerDown(grip, { button: 0, isPrimary: true, pointerId: 8, clientX: 300, clientY: 100 });
    act(() => {
      window.dispatchEvent(new PointerEvent('pointermove', { pointerId: 8, clientX: 100, clientY: 300 }));
      window.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 8 }));
    });
    expect(box.style.left).toBe('55%');
    await new Promise((r) => setTimeout(r, 50));
    expect((await saved(bookId)).updatedAt).toBe(before);
  });

  it('the arrow keys move it (the grip) and resize it (the corner): 1 % a press, 5 % with Shift; the reader’s own keys wait', async () => {
    const { bookId, box } = await writing();
    const grip = within(box).getByRole('button', { name: 'Move text box' });
    const seen = vi.fn();
    window.addEventListener('keydown', seen);
    fireEvent.keyDown(grip, { key: 'ArrowLeft' });
    window.removeEventListener('keydown', seen);
    expect(seen.mock.calls[0]?.[0].defaultPrevented).toBe(true);
    await waitFor(async () => expect(JSON.parse((await saved(bookId)).location!).value.box).toEqual({ ...BOX, x: 0.54 }));
    fireEvent.keyDown(grip, { key: 'ArrowDown', shiftKey: true });
    await waitFor(async () => expect(JSON.parse((await saved(bookId)).location!).value.box).toEqual({ ...BOX, x: 0.54, y: 0.15 }));
    fireEvent.keyDown(within(box).getByRole('button', { name: 'Resize text box' }), { key: 'ArrowRight' });
    await waitFor(async () => expect(JSON.parse((await saved(bookId)).location!).value.box).toEqual({ x: 0.54, y: 0.15, w: 0.41, h: BOX.h }));
  });

  it('Marknest: A+ and A− on the bar change the text size, saved with the box; at either end the button is off', async () => {
    const { bookId, bar, box, input } = await writing('green');
    const bigger = () => within(bar).getByRole('button', { name: /^Bigger text/ });
    const smaller = () => within(bar).getByRole('button', { name: /^Smaller text/ });
    expect(bigger().getAttribute('aria-label')).toBe('Bigger text (Text size: Medium)');
    expect(box.className).not.toMatch(/tb-size-/);
    fireEvent.click(bigger());
    await waitFor(async () => expect((await saved(bookId)).textBox).toEqual({ color: 'green', size: 'large' }));
    await waitFor(() => expect(box.classList.contains('tb-size-large')).toBe(true));
    fireEvent.click(bigger());
    await waitFor(async () => expect((await saved(bookId)).textBox).toEqual({ color: 'green', size: 'xlarge' }));
    await waitFor(() => expect((bigger() as HTMLButtonElement).disabled).toBe(true));
    // A colour keeps the size; writing goes on.
    fireEvent.click(within(bar).getByRole('button', { name: 'Blue' }));
    await waitFor(async () => expect((await saved(bookId)).textBox).toEqual({ color: 'blue', size: 'xlarge' }));
    expect(screen.getByRole('textbox', { name: 'Text box' })).toBe(input);
    for (let i = 0; i < 3; i++) {
      fireEvent.click(smaller());
      await waitFor(() => expect(box.className).toMatch(i === 0 ? /tb-size-large/ : i === 1 ? /^(?!.*tb-size-)/ : /tb-size-small/));
    }
    await waitFor(async () => expect((await saved(bookId)).textBox).toEqual({ color: 'blue', size: 'small' }));
    expect((smaller() as HTMLButtonElement).disabled).toBe(true);
    // Medium again: stored as no size at all.
    fireEvent.click(bigger());
    await waitFor(async () => expect((await saved(bookId)).textBox).toEqual({ color: 'blue' }));
  });

  it('Marknest: the next new box gets the size last chosen, and is saved with it; a box opens again at its size', async () => {
    const { bookId, bar, box } = await writing();
    fireEvent.click(within(bar).getByRole('button', { name: /^Bigger text/ }));
    await waitFor(() => expect(box.classList.contains('tb-size-large')).toBe(true));
    act(() => (document.activeElement as HTMLElement).blur());
    const input = await place(pdfLocation({ page: 1, start: 0, end: 0, y: 0.5, box: { x: 0.1, y: 0.5, w: 0.3, h: 0.03 } }));
    expect(input.closest<HTMLElement>('.pdf-tb')!.classList.contains('tb-size-large')).toBe(true);
    write(input, 'second');
    await waitFor(async () => {
      const made = (await backend().listThoughts(bookId)).find((t) => t.body === 'second');
      expect(made?.textBox).toEqual({ color: 'yellow', size: 'large' });
    });
    const view = app.workspace.getLeavesOfType(VIEW_TYPE)[0].view as MarginView;
    await reopen(view, view.file!);
    const again = await screen.findByRole('button', { name: 'Text box: second' });
    expect(again.closest<HTMLElement>('.pdf-tb')!.classList.contains('tb-size-large')).toBe(true);
  });

  it('the bar goes below a box at the very top of the page', async () => {
    const top = pdfLocation({ page: 2, start: 0, end: 0, y: 0.02, box: { x: 0.1, y: 0.02, w: 0.3, h: 0.03 } });
    const { bar } = await writing('yellow', top);
    expect(bar.classList.contains('is-below')).toBe(true);
  });
});

describe('formulas in a text box (PDF, fork, stage 3)', () => {
  afterEach(() => {
    __math.fail = false;
  });
  const BODY = 'E: $E = mc^2$ and $$\\int x$$ costs $5';

  async function shown(body = BODY) {
    const first = await openWalden();
    const bookId = idOf(first.view);
    await backend().createThought({ bookId, body, location: AT, textBox: { color: 'yellow' } });
    await reopen(first.view, first.file);
    return { bookId, button: await screen.findByRole('button', { name: `Text box: ${body}` }) };
  }

  it('a box not written in shows its $…$ and $$…$$ drawn by Obsidian’s MathJax, the rest as typed', async () => {
    const { button } = await shown();
    await waitFor(() => expect(button.querySelectorAll('.math')).toHaveLength(2));
    expect(button.querySelector('.math-inline')!.textContent).toBe('E = mc^2');
    expect(button.querySelector('.math-block')!.textContent).toBe('\\int x');
    expect(button.querySelector('.math-block')!.parentElement!.classList.contains('is-display')).toBe(true);
    expect(button.textContent).toBe('E: E = mc^2 and \\int x costs $5');
    // A screen reader hears what was typed.
    expect(button.getAttribute('aria-label')).toBe(`Text box: ${BODY}`);
    await waitFor(() => expect(__math.finished).toBeGreaterThan(0));
  });

  it('written in, it shows what was typed; left with a new formula, that one is drawn', async () => {
    const { bookId, button } = await shown();
    fireEvent.click(button);
    const input = (await screen.findByRole('textbox', { name: 'Text box' })) as HTMLTextAreaElement;
    expect(input.value).toBe(BODY);
    expect(input.closest('.pdf-tb')!.querySelector('.math')).toBeNull();
    fireEvent.change(input, { target: { value: 'Now $a^2+b^2$' } });
    act(() => input.blur());
    await waitFor(async () => expect((await backend().listThoughts(bookId))[0].body).toBe('Now $a^2+b^2$'));
    const again = await screen.findByRole('button', { name: 'Text box: Now $a^2+b^2$' });
    await waitFor(() => expect(again.querySelector('.math-inline')?.textContent).toBe('a^2+b^2'));
  });

  it('a formula MathJax cannot draw stays as typed', async () => {
    __math.fail = true;
    const { button } = await shown('Odd $\\frac{$ here');
    await new Promise((r) => setTimeout(r, 30));
    expect(button.querySelector('.math')).toBeNull();
    expect(button.textContent).toBe('Odd $\\frac{$ here');
  });

  it('a drawn $$…$$ on a line of its own leaves no empty line (the line breaks typed around it go with it)', async () => {
    const { button } = await shown('above\n$$x^2$$\nbelow');
    await waitFor(() => expect(button.querySelector('.math-block')).toBeTruthy());
    expect(button.textContent).toBe('abovex^2below');
  });

  it('a $$…$$ that can’t be drawn keeps its line breaks as typed', async () => {
    __math.fail = true;
    const { button } = await shown('above\n$$y^2$$\nbelow');
    await new Promise((r) => setTimeout(r, 30));
    expect(button.textContent).toBe('above\n$$y^2$$\nbelow');
  });
});

describe('a text box’s bar stays inside what its scroller shows (Marknest)', () => {
  function scene(barLeft: number, barWidth: number) {
    const scroller = document.createElement('div');
    scroller.className = 'pdf-scroller';
    const bar = document.createElement('div');
    scroller.appendChild(bar);
    document.body.appendChild(scroller);
    vi.spyOn(scroller, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 800, 600));
    Object.defineProperty(scroller, 'clientWidth', { value: 783 });
    vi.spyOn(bar, 'getBoundingClientRect').mockReturnValue(new DOMRect(barLeft, 0, barWidth, 30));
    return bar;
  }
  afterEach(() => document.querySelectorAll('.pdf-scroller').forEach((e) => e.remove()));

  it('moves left as far as it has to, past the scrollbar too, and no further than the left', () => {
    expect(placeBar(scene(100, 300))).toBe(0);
    // Its right at 850; what can be seen ends at 783 − 4 (the scrollbar is not).
    const bar = scene(550, 300);
    expect(placeBar(bar)).toBe(850 - 779);
    expect(bar.style.transform).toBe('translateX(-71px)');
    // Wider than what can be seen: its left stays at 4.
    expect(placeBar(scene(200, 900))).toBe(196);
  });
});

describe('a text box being written in stays in sight (stage 3: an on-screen keyboard)', () => {
  /** A scroller (0–800 px on screen) holding a box at `top`–`bottom`, its grip 14 px above it. */
  function scene(top: number, bottom: number) {
    const scroller = document.createElement('div');
    scroller.className = 'pdf-scroller';
    const box = document.createElement('div');
    box.className = 'pdf-tb is-editing';
    const grip = document.createElement('button');
    grip.className = 'pdf-tb-grip';
    box.appendChild(grip);
    scroller.appendChild(box);
    document.body.appendChild(scroller);
    const rect = (t: number, b: number) => new DOMRect(0, t, 100, b - t);
    let scrolled = 0;
    vi.spyOn(scroller, 'getBoundingClientRect').mockReturnValue(rect(0, 800));
    vi.spyOn(box, 'getBoundingClientRect').mockImplementation(() => rect(top - scrolled, bottom - scrolled));
    vi.spyOn(grip, 'getBoundingClientRect').mockImplementation(() => rect(top - 14 - scrolled, top - scrolled));
    Object.defineProperty(scroller, 'scrollTop', {
      get: () => scrolled,
      set: (v: number) => {
        scrolled = v;
      },
    });
    return { scroller, box, scrolled: () => scrolled };
  }
  const win = (vvHeight: number | null) =>
    ({ innerHeight: 800, visualViewport: vvHeight === null ? null : { offsetTop: 0, height: vvHeight } }) as unknown as Window;
  afterEach(() => document.querySelectorAll('.pdf-scroller').forEach((e) => e.remove()));

  it('a keyboard covering the box scrolls it up to just above the keyboard', () => {
    const { box, scrolled } = scene(600, 640);
    expect(keepInView(box, win(450))).toBe(640 + 12 - 450);
    expect(scrolled()).toBe(202);
    // Once it is in sight nothing moves.
    expect(keepInView(box, win(450))).toBe(0);
  });

  it('a box already in sight stays; one above the scroller’s top comes down, its grip with it', () => {
    expect(keepInView(scene(300, 340).box, win(450))).toBe(0);
    expect(keepInView(scene(10, 50).box, win(null))).toBe(10 - 14 - 12);
  });

  it('a box taller than what can be seen keeps its bottom, where writing goes on, in sight', () => {
    const { box } = scene(100, 700);
    expect(keepInView(box, win(400))).toBe(700 + 12 - 400);
  });

  it('the box being written in in the reader looks again when the visible area shrinks', async () => {
    const vv = Object.assign(new EventTarget(), { offsetTop: 0, height: 800 });
    Object.defineProperty(window, 'visualViewport', { value: vv, configurable: true });
    try {
      const first = await openWalden();
      const bookId = idOf(first.view);
      await backend().createThought({ bookId, body: 'a box', location: AT, textBox: { color: 'yellow' } });
      await reopen(first.view, first.file);
      fireEvent.click(await screen.findByRole('button', { name: 'Text box: a box' }));
      const box = (await screen.findByRole('textbox', { name: 'Text box' })).closest<HTMLElement>('.pdf-tb')!;
      // Its page's layer inside a scroller, the box near the bottom of the screen.
      const lay = box.parentElement!;
      const scroller = document.createElement('div');
      scroller.className = 'pdf-scroller';
      lay.parentElement!.insertBefore(scroller, lay);
      scroller.appendChild(lay);
      vi.spyOn(scroller, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 600, 800));
      vi.spyOn(box, 'getBoundingClientRect').mockReturnValue(new DOMRect(300, 600, 200, 40));
      box.querySelectorAll<HTMLElement>('.pdf-tb-bar, .pdf-tb-grip, .pdf-tb-resize').forEach((el) =>
        vi.spyOn(el, 'getBoundingClientRect').mockReturnValue(new DOMRect(300, 560, 10, 10)),
      );
      expect(scroller.scrollTop).toBe(0);
      // The keyboard opens: 450 px are left.
      vv.height = 450;
      act(() => {
        vv.dispatchEvent(new Event('resize'));
      });
      await waitFor(() => expect(scroller.scrollTop).toBeGreaterThan(0));
    } finally {
      delete (window as { visualViewport?: unknown }).visualViewport;
    }
  });

  it('Marknest: it looks again when its scroller shrinks, the visual viewport as it was (Obsidian on a phone)', async () => {
    const first = await openWalden();
    const bookId = idOf(first.view);
    await backend().createThought({ bookId, body: 'a box', location: AT, textBox: { color: 'yellow' } });
    await reopen(first.view, first.file);
    // Its page's layer inside a scroller before writing starts, as the PDF renderer has it.
    const saved = await screen.findByRole('button', { name: 'Text box: a box' });
    const lay = saved.closest<HTMLElement>('.pdf-tb')!.parentElement!;
    const scroller = document.createElement('div');
    scroller.className = 'pdf-scroller';
    lay.parentElement!.insertBefore(scroller, lay);
    scroller.appendChild(lay);
    let height = 800;
    vi.spyOn(scroller, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 0, 600, height));
    const observed: { cb: () => void; targets: Element[] }[] = [];
    const before = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class {
      private rec: { cb: () => void; targets: Element[] };
      constructor(cb: () => void) {
        this.rec = { cb, targets: [] };
        observed.push(this.rec);
      }
      observe(t: Element) {
        this.rec.targets.push(t);
      }
      unobserve() {}
      disconnect() {
        this.rec.targets = [];
      }
    } as unknown as typeof ResizeObserver;
    try {
      fireEvent.click(saved);
      const box = (await screen.findByRole('textbox', { name: 'Text box' })).closest<HTMLElement>('.pdf-tb')!;
      vi.spyOn(box, 'getBoundingClientRect').mockReturnValue(new DOMRect(300, 600, 200, 40));
      box.querySelectorAll<HTMLElement>('.pdf-tb-bar, .pdf-tb-grip, .pdf-tb-resize').forEach((el) =>
        vi.spyOn(el, 'getBoundingClientRect').mockReturnValue(new DOMRect(300, 560, 10, 10)),
      );
      const watch = await waitFor(() => {
        const w = observed.find((o) => o.targets.includes(scroller));
        expect(w).toBeTruthy();
        return w!;
      });
      // (Writing started before the box had a place here.) In sight: a resize moves nothing.
      scroller.scrollTop = 0;
      act(() => watch.cb());
      await new Promise((r) => requestAnimationFrame(r));
      expect(scroller.scrollTop).toBe(0);
      // The keyboard opens: the app, and with it the scroller, is 450 px high; no visual viewport event.
      height = 450;
      act(() => watch.cb());
      await waitFor(() => expect(scroller.scrollTop).toBe(640 + 12 - 450));
    } finally {
      globalThis.ResizeObserver = before;
    }
  });
});
