// Marknest: covers on PDF pages (features/reader/cover/): drawn in Cover mode, chosen, moved, deleted and brought
// back, and hidden in practice mode with the text boxes.
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/books/renderers/pdf/PdfRenderer', async () => ({ PdfRenderer: (await import('./fakeRenderer')).FakePdfRenderer }));

import { __setPdfJs, type App, type TFile } from 'obsidian';
import * as bodySaves from '../../src/books/features/notebook/bodySaves';
import { backend, setBackend } from '../../src/books/lib/backend';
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

/** A text box on page 1, low; covers are drawn above and below it. */
const TBOX = { x: 0.1, y: 0.5, w: 0.2, h: 0.03 };
const TAT = pdfLocation({ page: 1, start: 3, end: 3, y: TBOX.y, box: TBOX });
const C_TOP = { x: 0.2, y: 0.1, w: 0.3, h: 0.04 };
const C_LOW = { x: 0.4, y: 0.8, w: 0.2, h: 0.03 };

async function openBook(): Promise<{ view: MarginView; file: TFile; bookId: string }> {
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
  await backend().createThought({ bookId, body: 'ATP synthase', location: TAT, textBox: { color: 'yellow' } });
  await view.leaf.detach();
  await plugin.openInMarknest(file);
  await screen.findByRole('heading', { name: 'Walden' });
  view = viewOf(file);
  await screen.findByRole('button', { name: 'Text box: ATP synthase' });
  return { view, file, bookId };
}

const coverButton = () => screen.getByRole('button', { name: 'Cover' });
const draw = async (page: number, box: { x: number; y: number; w: number; h: number }) => {
  const had = layer(page)?.querySelectorAll('.pdf-cover').length ?? 0;
  act(() => fake.emitCover({ page, box }));
  await waitFor(() => expect(layer(page)?.querySelectorAll('.pdf-cover').length).toBe(had + 1));
};
const startPractice = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'Practice' }));
  await screen.findByRole('group', { name: 'Practice' });
};
const run = (cmd: Parameters<BooksPlugin['reader']['inBook']>[0]) =>
  act(() => {
    plugin!.reader.inBook(cmd, false);
  });

afterEach(async () => {
  fake.textMode = false;
  fake.boxMode = false;
  fake.coverMode = false;
  fake.hidden = null;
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

describe('Cover mode (PDF, Marknest)', () => {
  it('the Cover button turns it on; each drag draws a cover and it stays on for the next; the button or Esc stops it', async () => {
    const { bookId } = await openBook();
    expect(coverButton().getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(coverButton());
    await waitFor(() => expect(fake.coverMode).toBe(true));
    await draw(1, C_TOP);
    await draw(1, C_LOW);
    expect(fake.coverMode).toBe(true);
    await waitFor(async () => expect((await backend().listMasks!(bookId)).map((m) => m.box)).toEqual([C_TOP, C_LOW]));
    // No text box was placed, nothing asked to be written.
    expect(screen.queryByRole('textbox')).toBeNull();
    fireEvent.click(coverButton());
    await waitFor(() => expect(fake.coverMode).toBe(false));
    run('toggleCover');
    await waitFor(() => expect(fake.coverMode).toBe(true));
    fireEvent.keyDown(document.querySelector('.reader')!, { key: 'Escape' });
    await waitFor(() => expect(fake.coverMode).toBe(false));
  });

  it('Cover, Text and Box modes take turns', async () => {
    await openBook();
    fireEvent.click(coverButton());
    await waitFor(() => expect(fake.coverMode).toBe(true));
    fireEvent.click(screen.getByRole('button', { name: 'Write on the Page' }));
    await waitFor(() => expect(fake.textMode).toBe(true));
    expect(fake.coverMode).toBe(false);
    fireEvent.click(coverButton());
    await waitFor(() => expect(fake.coverMode).toBe(true));
    expect(fake.textMode).toBe(false);
  });

  it('out of practice a cover is a dashed frame named by its number; its label chooses it, then it moves, resizes and deletes', async () => {
    const { bookId } = await openBook();
    fireEvent.click(coverButton());
    await draw(1, C_TOP);
    const cover = layer(1)!.querySelector<HTMLElement>('.pdf-cover')!;
    expect(cover.classList.contains('is-covered')).toBe(false);
    expect([cover.style.left, cover.style.top, cover.style.width, cover.style.height]).toEqual(['20%', '10%', '30%', '4%']);
    // Numbered with the text box, in reading order: the cover is higher on the page.
    const label = within(cover).getByRole('button', { name: 'Cover 1' });
    expect(screen.getByRole('button', { name: 'Text box: ATP synthase' })).toBeTruthy();
    expect(within(cover).queryByRole('button', { name: 'Delete Cover 1' })).toBeNull();
    fireEvent.click(label);
    expect(label.getAttribute('aria-pressed')).toBe('true');
    const grip = within(cover).getByRole('button', { name: 'Move Cover 1' });
    fireEvent.keyDown(grip, { key: 'ArrowRight', shiftKey: true });
    await waitFor(async () => expect((await backend().listMasks!(bookId))[0].box.x).toBeCloseTo(0.25));
    fireEvent.keyDown(within(cover).getByRole('button', { name: 'Resize Cover 1' }), { key: 'ArrowDown', shiftKey: true });
    await waitFor(async () => expect((await backend().listMasks!(bookId))[0].box.h).toBeCloseTo(0.09));
    // Esc lets it go.
    fireEvent.keyDown(label, { key: 'Escape' });
    expect(label.getAttribute('aria-pressed')).toBe('false');
  });

  it('a deleted cover comes back with Undo (the same id and place), from the toast or ⌘Z', async () => {
    const { bookId } = await openBook();
    fireEvent.click(coverButton());
    await draw(1, C_TOP);
    const [m] = await backend().listMasks!(bookId);
    fireEvent.click(within(layer(1)!).getByRole('button', { name: 'Cover 1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete Cover 1' }));
    await waitFor(async () => expect(await backend().listMasks!(bookId)).toEqual([]));
    await waitFor(() => expect(layer(1)!.querySelector('.pdf-cover')).toBeNull());
    const toast = await screen.findByText('Cover deleted');
    fireEvent.click(within(toast).getByRole('button', { name: /Undo/ }));
    await waitFor(async () => expect((await backend().listMasks!(bookId)).map((x) => [x.id, x.box])).toEqual([[m.id, C_TOP]]));
    // The Delete key deletes a chosen one too, and ⌘Z brings it back.
    const label = await within(layer(1)!).findByRole('button', { name: 'Cover 1' });
    fireEvent.click(label);
    fireEvent.keyDown(label, { key: 'Delete' });
    await waitFor(async () => expect(await backend().listMasks!(bookId)).toEqual([]));
    const undo = within(await screen.findByText('Cover deleted')).getByRole('button', { name: /Undo/ });
    const mac = undo.getAttribute('aria-keyshortcuts') === 'Meta+Z';
    fireEvent.keyDown(document.querySelector<HTMLElement>('.mn-app')!, { key: 'z', code: 'KeyZ', metaKey: mac, ctrlKey: !mac });
    await waitFor(async () => expect((await backend().listMasks!(bookId)).map((x) => x.id)).toEqual([m.id]));
  });

  it('a cover over a text box leaves both usable: the box writes, the cover’s label chooses it', async () => {
    await openBook();
    fireEvent.click(coverButton());
    await draw(1, { x: 0.05, y: 0.48, w: 0.4, h: 0.08 });
    fireEvent.click(coverButton());
    const label = within(layer(1)!).getByRole('button', { name: /^Cover / });
    fireEvent.click(label);
    expect(label.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Text box: ATP synthase' }));
    expect(await screen.findByRole('textbox', { name: 'Text box' })).toBeTruthy();
  });

  it('the notebook lists no cover', async () => {
    const { bookId } = await openBook();
    fireEvent.click(coverButton());
    await draw(1, C_TOP);
    const button = screen.getByRole('button', { name: 'Notebook' });
    if (button.getAttribute('aria-pressed') !== 'true') fireEvent.click(button);
    const notebook = await screen.findByRole('complementary', { name: 'Notebook' });
    await waitFor(() => expect(notebook.textContent).toContain('ATP synthase'));
    expect(notebook.textContent).not.toMatch(/Cover/);
    expect(notebook.querySelectorAll('.nb-entry')).toHaveLength((await backend().listThoughts(bookId)).length);
  });
});

describe('covers in practice mode (Marknest)', () => {
  async function withCovers() {
    const opened = await openBook();
    fireEvent.click(coverButton());
    await draw(1, C_TOP);
    await draw(1, C_LOW);
    fireEvent.click(coverButton());
    return opened;
  }

  it('covers are painted over and numbered with the text boxes; the bar counts both; Cover mode is off and its button can’t be pressed', async () => {
    await withCovers();
    fireEvent.click(coverButton());
    await waitFor(() => expect(fake.coverMode).toBe(true));
    await startPractice();
    expect(fake.coverMode).toBe(false);
    expect((coverButton() as HTMLButtonElement).disabled).toBe(true);
    const covers = [...layer(1)!.querySelectorAll<HTMLElement>('.pdf-cover')];
    expect(covers.every((c) => c.classList.contains('is-covered'))).toBe(true);
    expect(within(layer(1)!).getByRole('button', { name: 'Cover 1' })).toBeTruthy();
    expect(within(layer(1)!).getByRole('button', { name: 'Hidden answer 2' })).toBeTruthy();
    expect(within(layer(1)!).getByRole('button', { name: 'Cover 3' })).toBeTruthy();
    expect(screen.getByRole('group', { name: 'Practice' }).textContent).toContain('3 of 3 hidden');
    // Place and size as drawn.
    expect([covers[0].style.left, covers[0].style.top, covers[0].style.width, covers[0].style.height]).toEqual(['20%', '10%', '30%', '4%']);
  });

  it('a tap shows what is under a cover and another covers it; Show all and Hide all take covers and boxes together', async () => {
    await withCovers();
    await startPractice();
    const one = within(layer(1)!).getByRole('button', { name: 'Cover 1' });
    fireEvent.click(one);
    expect(one.getAttribute('aria-label')).toBe('Cover 1, shown');
    expect(one.closest('.pdf-cover')!.classList.contains('is-revealed')).toBe(true);
    fireEvent.click(one);
    expect(one.closest('.pdf-cover')!.classList.contains('is-covered')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Show all' }));
    expect(layer(1)!.querySelectorAll('.is-covered')).toHaveLength(0);
    expect(screen.getByRole('group', { name: 'Practice' }).textContent).toContain('0 of 3 hidden');
    run('hideAllAnswers');
    expect(layer(1)!.querySelectorAll('.pdf-cover.is-covered, .pdf-tb.is-covered')).toHaveLength(3);
  });

  it('the renderer is told the covered areas (no selection, copy or search there), and again as covers are shown', async () => {
    await withCovers();
    expect(fake.hidden).toBeNull();
    await startPractice();
    await waitFor(() => expect(fake.hidden?.get(1)).toEqual([C_TOP, C_LOW]));
    fireEvent.click(within(layer(1)!).getByRole('button', { name: 'Cover 1' }));
    await waitFor(() => expect(fake.hidden?.get(1)).toEqual([C_LOW]));
    fireEvent.click(screen.getByRole('button', { name: 'Show all' }));
    await waitFor(() => expect(fake.hidden?.size ?? 0).toBe(0));
    fireEvent.click(screen.getByRole('button', { name: 'Practice' }));
    await waitFor(() => expect(fake.hidden).toBeNull());
  });

  it('nothing about a cover changes while practising: taps, a long press, drags, the arrows, Delete; no cover is drawn', async () => {
    const { bookId } = await withCovers();
    const before = await backend().listMasks!(bookId);
    await startPractice();
    const update = vi.spyOn(backend(), 'updateMask' as never);
    const remove = vi.spyOn(backend(), 'deleteMask' as never);
    const create = vi.spyOn(backend(), 'createMask' as never);
    const one = within(layer(1)!).getByRole('button', { name: 'Cover 1' });
    fireEvent.pointerDown(one, { button: 0, isPrimary: true, clientX: 10, clientY: 10, pointerId: 1 });
    fireEvent.pointerMove(window, { clientX: 80, clientY: 90, pointerId: 1 });
    fireEvent.pointerUp(window, { clientX: 80, clientY: 90, pointerId: 1 });
    fireEvent.contextMenu(one);
    for (const key of ['ArrowRight', 'ArrowDown', 'Delete', 'Backspace', 'Escape']) fireEvent.keyDown(one, { key });
    expect(document.querySelector('.pdf-cover-grip, .pdf-cover-resize, .pdf-cover-delete')).toBeNull();
    act(() => fake.emitCover({ page: 2, box: C_TOP }));
    await new Promise((r) => setTimeout(r, 50));
    expect(update).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    expect(await backend().listMasks!(bookId)).toEqual(before);
  });

  it('turned off, covers are dashed frames again; on again, all start covered', async () => {
    await withCovers();
    await startPractice();
    fireEvent.click(within(layer(1)!).getByRole('button', { name: 'Cover 1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Practice' }));
    expect(layer(1)!.querySelectorAll('.pdf-cover.is-practice')).toHaveLength(0);
    expect(within(layer(1)!).getByRole('button', { name: 'Cover 1' }).classList.contains('pdf-cover-label')).toBe(true);
    await startPractice();
    expect(layer(1)!.querySelectorAll('.pdf-cover.is-covered')).toHaveLength(2);
  });

  it('covered covers stay covered, and shown ones shown, through a zoom and a page turned there and back', async () => {
    await withCovers();
    await startPractice();
    fireEvent.click(within(layer(1)!).getByRole('button', { name: 'Cover 3' }));
    fireEvent.click(screen.getByRole('button', { name: 'Zoom In' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next Page' }));
    fireEvent.click(screen.getByRole('button', { name: 'Previous Page' }));
    fireEvent.click(screen.getByRole('button', { name: 'Zoom Out' }));
    await waitFor(() => expect(within(layer(1)!).getByRole('button', { name: 'Cover 1' })).toBeTruthy());
    expect(within(layer(1)!).getByRole('button', { name: 'Cover 3, shown' })).toBeTruthy();
  });

  it('practice mode saves nothing: the covers and the book file are as before', async () => {
    const { bookId, view, file } = await withCovers();
    const before = await backend().listMasks!(bookId);
    await startPractice();
    fireEvent.click(screen.getByRole('button', { name: 'Show all' }));
    fireEvent.click(screen.getByRole('button', { name: 'Practice' }));
    await view.leaf.detach();
    await plugin!.openInMarknest(file);
    await screen.findByRole('heading', { name: 'Walden' });
    expect(await backend().listMasks!(bookId)).toEqual(before);
    expect(screen.queryByRole('group', { name: 'Practice' })).toBeNull();
    expect(await screen.findByRole('button', { name: 'Cover 1' })).toBeTruthy();
    expect(document.querySelectorAll('.pdf-cover.is-practice')).toHaveLength(0);
  });
});
