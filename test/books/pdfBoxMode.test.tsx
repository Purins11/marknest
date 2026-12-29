// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: obsidian/test/pdfBoxMode.test.tsx.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: import paths and Marknest’s test plugin (plugin.ts); a box’s Copy image and Copy text, and the copy right after boxing.
// Left out: the boxes as pictures in book notes, which come with the book notes (stage 8).
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/books/renderers/pdf/PdfRenderer', async () => ({ PdfRenderer: (await import('./fakeRenderer')).FakePdfRenderer }));

import { __setPdfJs, type App, type TFile } from 'obsidian';
import * as bodySaves from '../../src/books/features/notebook/bodySaves';
import { backend, setBackend } from '../../src/books/lib/backend';
import { boxOf, parseLocation, pdfLocation } from '../../src/books/model/location';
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
const writeText = vi.fn(async (_text: string) => {});

async function openWalden(): Promise<{ view: MarginView; file: TFile }> {
  __setPdfJs(fakePdfjs);
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  writeText.mockClear();
  app = makeApp();
  const file = app.vault.addBinary('Books/Walden.pdf', pdfBytes('walden'));
  plugin = new BooksPlugin(app, manifest);
  plugin.savedData = {};
  await plugin.onload();
  await plugin.ready;
  await plugin.openInMarknest(file);
  await screen.findByRole('heading', { name: 'Walden' });
  const view = app.workspace.getLeavesOfType(VIEW_TYPE).map((l) => l.view as MarginView).find((v) => v.file === file)!;
  await waitFor(() => expect(view.location.current).not.toBeNull());
  return { view, file };
}

afterEach(async () => {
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

describe('box mode in Obsidian (PDF)', () => {
  it('the toolbar’s Box button turns it on and off; Esc stops it', async () => {
    await openWalden();
    const btn = await screen.findByRole('button', { name: 'Box an Area' });
    expect(btn.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(btn);
    await waitFor(() => expect(fake.boxMode).toBe(true));
    expect(btn.getAttribute('aria-pressed')).toBe('true');
    fireEvent.keyDown(btn, { key: 'Escape' });
    await waitFor(() => expect(fake.boxMode).toBe(false));
    expect(btn.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(btn);
    await waitFor(() => expect(fake.boxMode).toBe(true));
    fireEvent.click(btn);
    await waitFor(() => expect(fake.boxMode).toBe(false));
  });

  it('a drawn box is saved with its box and the text inside, and box mode ends', async () => {
    const { view } = await openWalden();
    const bookId = (view as unknown as { book: { id: string } }).book.id;
    fireEvent.click(await screen.findByRole('button', { name: 'Box an Area' }));
    await waitFor(() => expect(fake.boxMode).toBe(true));
    const box = { x: 0.1, y: 0.25, w: 0.5, h: 0.2 };
    const location = pdfLocation({ page: 2, start: 3, end: 20, box });
    act(() => fake.emitBox({ location, quote: 'inside the box', rect: new DOMRect(10, 10, 100, 50) }));
    await waitFor(async () => expect(await backend().listAnnotations(bookId)).toHaveLength(1));
    const [a] = await backend().listAnnotations(bookId);
    // Saved with its top as `y` too (where versions without boxes place it).
    expect(parseLocation(a.location)).toEqual(pdfLocation({ page: 2, start: 3, end: 20, y: 0.25, box }));
    expect(boxOf(parseLocation(a.location))).toEqual(box);
    expect(a).toMatchObject({ quote: 'inside the box', color: 'yellow', unanchored: false });
    await waitFor(() => expect(fake.boxMode).toBe(false));
  });

  it('a box another version marked unanchored is restored when the book opens (it is placed by its rectangle)', async () => {
    const { view, file } = await openWalden();
    const bookId = (view as unknown as { book: { id: string } }).book.id;
    const made = await backend().createAnnotation({
      bookId,
      location: pdfLocation({ page: 1, start: 4, end: 4, box: { x: 0.2, y: 0.2, w: 0.3, h: 0.3 } }),
      quote: 'Boxed area',
      color: 'green',
    });
    await backend().updateAnnotation(made.id, { unanchored: true });
    await view.leaf.detach();
    await plugin!.openInMarknest(file);
    await screen.findByRole('heading', { name: 'Walden' });
    await waitFor(async () => expect((await backend().listAnnotations(bookId))[0]).toMatchObject({ unanchored: false }));
    const [a] = await backend().listAnnotations(bookId);
    expect(boxOf(parseLocation(a.location))).toEqual({ x: 0.2, y: 0.2, w: 0.3, h: 0.3 });
  });
  /** Reopens the book (the reader reads its highlights again), after seeding the vault. */
  async function reopen(view: MarginView, file: TFile) {
    await view.leaf.detach();
    await plugin!.openInMarknest(file);
    await screen.findByRole('heading', { name: 'Walden' });
    return app.workspace.getLeavesOfType(VIEW_TYPE).map((l) => l.view as MarginView).find((v) => v.file === file)!;
  }
  const idOf = (view: MarginView) => (view as unknown as { book: { id: string } }).book.id;
  const BOX = { x: 0.1, y: 0.25, w: 0.5, h: 0.2 };

  it('deleting a box offers it back; Undo restores its shape, colour, note, id and the thought on it', async () => {
    const first = await openWalden();
    const bookId = idOf(first.view);
    const location = pdfLocation({ page: 2, start: 3, end: 20, y: 0.25, box: BOX });
    const made = await backend().createAnnotation({ bookId, location, quote: 'inside the box', color: 'blue', note: 'why it matters' });
    const t = await backend().createThought({ bookId, anchorId: made.id });
    await backend().updateThought(t.id, { body: 'a thought on the box' });
    await reopen(first.view, first.file);

    act(() => fake.emitClick({ id: made.id, rect: new DOMRect(10, 10, 100, 50) }));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    await screen.findByText('Box deleted');
    await waitFor(async () => expect(await backend().listAnnotations(bookId)).toHaveLength(0));
    expect((await backend().listThoughts(bookId))[0].anchorId).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Undo/ }));
    await waitFor(async () => expect(await backend().listAnnotations(bookId)).toHaveLength(1));
    const [back] = await backend().listAnnotations(bookId);
    expect(back).toMatchObject({ id: made.id, location: made.location, quote: 'inside the box', color: 'blue', note: 'why it matters' });
    expect(boxOf(parseLocation(back.location))).toEqual(BOX);
    await waitFor(async () => expect((await backend().listThoughts(bookId))[0]).toMatchObject({ anchorId: made.id, location: null }));
    await waitFor(() => expect(screen.queryByText('Box deleted')).toBeNull());
  });

  it('a plain highlight’s delete is undone too ("Highlight deleted")', async () => {
    const first = await openWalden();
    const bookId = idOf(first.view);
    const made = await backend().createAnnotation({ bookId, location: pdfLocation({ page: 1, start: 0, end: 9 }), quote: 'Economy w', color: 'pink', note: 'n' });
    await reopen(first.view, first.file);
    act(() => fake.emitClick({ id: made.id, rect: new DOMRect(10, 10, 100, 20) }));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    await screen.findByText('Highlight deleted');
    fireEvent.click(screen.getByRole('button', { name: /Undo/ }));
    await waitFor(async () => expect(await backend().listAnnotations(bookId)).toHaveLength(1));
    expect((await backend().listAnnotations(bookId))[0]).toMatchObject({ id: made.id, location: made.location, color: 'pink', note: 'n' });
  });

  it('highlighting text inside a box makes a new highlight: the box stays as it was', async () => {
    const first = await openWalden();
    const bookId = idOf(first.view);
    const location = pdfLocation({ page: 2, start: 3, end: 40, y: 0.25, box: BOX });
    const box = await backend().createAnnotation({ bookId, location, quote: 'the text inside the box, all of it', color: 'yellow', note: 'box note' });
    await reopen(first.view, first.file);
    act(() => fake.emitSelection({ location: pdfLocation({ page: 2, start: 10, end: 20 }), quote: 'inside the', rect: new DOMRect(20, 20, 60, 14) }));
    fireEvent.click(await screen.findByRole('button', { name: 'Highlight green (2)' }));
    await waitFor(async () => expect(await backend().listAnnotations(bookId)).toHaveLength(2));
    const list = await backend().listAnnotations(bookId);
    expect(list.find((a) => a.id === box.id)).toEqual(box);
    const hl = list.find((a) => a.id !== box.id)!;
    expect(hl).toMatchObject({ color: 'green', quote: 'inside the' });
    expect(boxOf(parseLocation(hl.location))).toBeNull();
    // A selection over all of the box's text and past its ends: the plain highlight grows, the box is untouched.
    act(() => fake.emitSelection({ location: pdfLocation({ page: 2, start: 0, end: 45 }), quote: 'x the text inside the box, all of it y', rect: new DOMRect(20, 20, 60, 14) }));
    fireEvent.click(await screen.findByRole('button', { name: 'Highlight blue (3)' }));
    await waitFor(async () => expect((await backend().listAnnotations(bookId)).some((a) => a.color === 'blue')).toBe(true));
    const after = await backend().listAnnotations(bookId);
    expect(after.filter((a) => boxOf(parseLocation(a.location)))).toEqual([box]);
  });

  it('a box around no text offers Copy image but no Copy text; one with text offers both', async () => {
    const first = await openWalden();
    const bookId = idOf(first.view);
    const blank = await backend().createAnnotation({ bookId, location: pdfLocation({ page: 2, start: 30, end: 30, y: 0.5, box: { x: 0.1, y: 0.5, w: 0.3, h: 0.3 } }), quote: 'Boxed area', color: 'yellow' });
    const text = await backend().createAnnotation({ bookId, location: pdfLocation({ page: 2, start: 3, end: 20, y: 0.25, box: BOX }), quote: 'inside the box', color: 'yellow' });
    const plain = await backend().createAnnotation({ bookId, location: pdfLocation({ page: 1, start: 0, end: 5 }), quote: 'plain', color: 'green' });
    await reopen(first.view, first.file);
    act(() => fake.emitClick({ id: blank.id, rect: new DOMRect(10, 10, 100, 50) }));
    await screen.findByRole('button', { name: 'Delete' });
    const popover = () => within(screen.getByRole('dialog', { name: 'Annotation actions' }));
    expect(popover().queryByRole('button', { name: /Copy text/ })).toBeNull();
    expect(popover().getByRole('button', { name: 'Copy image' })).toBeTruthy();
    expect(popover().queryByRole('button', { name: /Translate/ })).toBeNull();
    expect(popover().getByRole('button', { name: /^Note/ })).toBeTruthy();
    act(() => fake.emitClick({ id: text.id, rect: new DOMRect(10, 10, 100, 50) }));
    await waitFor(() => expect(popover().getByRole('button', { name: /^Copy text/ })).toBeTruthy());
    expect(popover().getByRole('button', { name: 'Copy image' })).toBeTruthy();
    // A plain text highlight's copy is just Copy, with no picture.
    act(() => fake.emitClick({ id: plain.id, rect: new DOMRect(10, 10, 100, 50) }));
    await waitFor(() => expect(popover().getByRole('button', { name: /^Copy/ }).textContent).toMatch(/^Copy(?! )/));
    expect(popover().queryByRole('button', { name: 'Copy image' })).toBeNull();
  });

  describe('Copy image (Marknest)', () => {
    const write = vi.fn(async (items: { items: Record<string, Promise<Blob> | Blob> }[]) => {
      for (const it of items) await it.items['image/png'];
    });
    class FakeClipboardItem {
      constructor(readonly items: Record<string, Promise<Blob> | Blob>) {}
    }
    async function withClipboard() {
      const opened = await openWalden();
      write.mockClear();
      fake.boxPicture.mockClear();
      vi.stubGlobal('ClipboardItem', FakeClipboardItem);
      Object.defineProperty(navigator, 'clipboard', { value: { writeText, write }, configurable: true });
      return opened;
    }
    afterEach(() => {
      vi.unstubAllGlobals();
      write.mockReset();
      write.mockImplementation(async (items) => {
        for (const it of items) await it.items['image/png'];
      });
    });

    it('draws the box from the open PDF and puts it on the clipboard; a failure says so, and the box stays', async () => {
      const first = await withClipboard();
      const bookId = idOf(first.view);
      const a = await backend().createAnnotation({ bookId, location: pdfLocation({ page: 2, start: 3, end: 20, y: 0.25, box: BOX }), quote: 'inside the box', color: 'yellow' });
      await reopen(first.view, first.file);
      Object.defineProperty(navigator, 'clipboard', { value: { writeText, write }, configurable: true });
      act(() => fake.emitClick({ id: a.id, rect: new DOMRect(10, 10, 100, 50) }));
      fireEvent.click(await screen.findByRole('button', { name: 'Copy image' }));
      expect(write).toHaveBeenCalledTimes(1);
      expect(fake.boxPicture).toHaveBeenCalledWith(2, BOX);
      await screen.findByText('Image copied');
      write.mockRejectedValueOnce(new Error('NotAllowedError'));
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      act(() => fake.emitClick({ id: a.id, rect: new DOMRect(10, 10, 100, 50) }));
      fireEvent.click(await screen.findByRole('button', { name: 'Copy image' }));
      await screen.findByText('Couldn’t copy the image');
      expect(await backend().listAnnotations(bookId)).toHaveLength(1);
    });

    it('the notebook’s menu of a box offers Copy image, and Copy text when it has text', async () => {
      const first = await withClipboard();
      const bookId = idOf(first.view);
      await backend().createAnnotation({ bookId, location: pdfLocation({ page: 2, start: 3, end: 20, y: 0.25, box: BOX }), quote: 'inside the box', color: 'yellow' });
      await backend().createAnnotation({ bookId, location: pdfLocation({ page: 3, start: 30, end: 30, y: 0.5, box: { x: 0.1, y: 0.5, w: 0.3, h: 0.3 } }), quote: 'Boxed area', color: 'blue' });
      await reopen(first.view, first.file);
      Object.defineProperty(navigator, 'clipboard', { value: { writeText, write }, configurable: true });
      const toggle = screen.getByRole('button', { name: 'Notebook' });
      if (toggle.getAttribute('aria-pressed') !== 'true') fireEvent.click(toggle);
      const notebook = await screen.findByRole('complementary', { name: 'Notebook' });
      fireEvent.click(await within(notebook).findByRole('button', { name: 'Actions for highlight on p. 2' }));
      fireEvent.click(within(notebook).getByRole('menuitem', { name: 'Copy text' }));
      await waitFor(() => expect(writeText).toHaveBeenCalledWith('inside the box'));
      fireEvent.click(within(notebook).getByRole('button', { name: 'Actions for highlight on p. 2' }));
      fireEvent.click(within(notebook).getByRole('menuitem', { name: 'Copy image' }));
      expect(write).toHaveBeenCalledTimes(1);
      expect(fake.boxPicture).toHaveBeenCalledWith(2, BOX);
      fireEvent.click(within(notebook).getByRole('button', { name: 'Actions for highlight on p. 3' }));
      expect(within(notebook).getByRole('menuitem', { name: 'Copy image' })).toBeTruthy();
      expect(within(notebook).queryByRole('menuitem', { name: 'Copy text' })).toBeNull();
    });

    it('with “Copy the image right after boxing” on, a drawn box is copied at once (even when the copy fails, the box is made); off, it isn’t', async () => {
      const { view } = await withClipboard();
      const bookId = idOf(view);
      const draw = (y: number) => {
        fireEvent.click(screen.getByRole('button', { name: 'Box an Area' }));
        act(() => fake.emitBox({ location: pdfLocation({ page: 2, start: 3, end: 20, box: { ...BOX, y } }), quote: `box at ${y}`, rect: new DOMRect(10, 10, 100, 50) }));
      };
      draw(0.1);
      await waitFor(async () => expect(await backend().listAnnotations(bookId)).toHaveLength(1));
      expect(write).not.toHaveBeenCalled();
      plugin!.settings.copyBoxImageOnDraw = true;
      await waitFor(() => expect(fake.boxMode).toBe(false));
      draw(0.4);
      expect(write).toHaveBeenCalledTimes(1);
      expect(fake.boxPicture).toHaveBeenCalledWith(2, { ...BOX, y: 0.4 });
      await screen.findByText('Image copied');
      await waitFor(async () => expect(await backend().listAnnotations(bookId)).toHaveLength(2));
      write.mockRejectedValueOnce(new Error('NotAllowedError'));
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      await waitFor(() => expect(fake.boxMode).toBe(false));
      draw(0.7);
      await screen.findByText('Couldn’t copy the image');
      await waitFor(async () => expect(await backend().listAnnotations(bookId)).toHaveLength(3));
    });
  });
});
