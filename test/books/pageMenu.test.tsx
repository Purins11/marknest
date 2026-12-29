// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: obsidian/test/pageMenu.test.tsx.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: import paths, Marknest’s test plugin (plugin.ts), Marknest in the messages, and a long-press on a phone
// (no menu; the popover’s … has Copy quote with link), in PDFs and EPUBs.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/books/renderers/pdf/PdfRenderer', async () => ({ PdfRenderer: (await import('./fakeRenderer')).FakePdfRenderer }));
vi.mock('../../src/books/renderers/epub/EpubRenderer', async () => ({ EpubRenderer: (await import('./fakeRenderer')).FakeEpubRenderer }));

import { Menu, __setPdfJs, type App, type TFile } from 'obsidian';
import * as bodySaves from '../../src/books/features/notebook/bodySaves';
import { backend, setBackend } from '../../src/books/lib/backend';
import { parseLocation, pdfLocation, pdfPoint } from '../../src/books/model/location';
import { fake } from './fakeRenderer';
import { makeEpub } from './testEpub';
import { BooksPlugin } from './plugin';
import { markdownLink } from '../../src/books/links';
import { MarginView, VIEW_TYPE, copyQuoteWithLink, showPageMenu } from '../../src/books/view/MarginView';
import { makeApp, manifest, pdfBytes } from './helpers';
import type { MenuItem } from './obsidian-mock';
import { SelectionPopover } from '../../src/books/features/reader/SelectionPopover';
import { TOUCH_HANDLE_GAP } from '../../src/books/lib/floating';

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

/** Every Menu shown at a mouse event (the mock has no showAtMouseEvent of its own). */
const shown: { menu: Menu & { items: MenuItem[] }; event: MouseEvent }[] = [];
function watchMenus() {
  const proto = Menu.prototype as unknown as { showAtMouseEvent?: (e: MouseEvent) => Menu };
  const before = proto.showAtMouseEvent;
  proto.showAtMouseEvent = function (this: Menu, event: MouseEvent) {
    shown.push({ menu: this as Menu & { items: MenuItem[] }, event });
    return this;
  };
  return () => {
    if (before) proto.showAtMouseEvent = before;
    else delete proto.showAtMouseEvent;
  };
}

let app: App;
let plugin: BooksPlugin | null = null;
let unwatch: (() => void) | null = null;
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
  unwatch?.();
  unwatch = null;
  shown.length = 0;
  fake.selection = null;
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

describe('the page’s right-click menu in Obsidian', () => {
  it('showPageMenu lists the reader’s items in an Obsidian Menu, with icons, at the mouse', () => {
    unwatch = watchMenus();
    const onSelect = vi.fn();
    const event = new MouseEvent('contextmenu');
    showPageMenu(event, [
      { id: 'add-thought-here', label: 'Add thought here', icon: 'message-square-plus', onSelect },
      { id: 'copy-spot-link', label: 'Copy link to this spot', icon: 'link', onSelect: () => {} },
    ]);
    expect(shown).toHaveLength(1);
    expect(shown[0].event).toBe(event);
    const items = shown[0].menu.items;
    expect(items.map((i) => [i.title, i.icon])).toEqual([
      ['Add thought here', 'message-square-plus'],
      ['Copy link to this spot', 'link'],
    ]);
    items[0].handler!();
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it('a right-click on a page opens Obsidian’s Menu; "Add thought here" adds a pin on that page', async () => {
    unwatch = watchMenus();
    const { view } = await openWalden();
    const host = view.containerEl.querySelector('.reader-host')!;
    const page = host.appendChild(document.createElement('div'));
    page.className = 'pdf-page';
    page.dataset.page = '2';
    expect(fireEvent.contextMenu(page, { clientX: 100, clientY: 200 })).toBe(false);
    expect(shown).toHaveLength(1);
    // The reader's own menu stays out of it.
    expect(screen.queryByRole('menu')).toBeNull();
    const items = shown[0].menu.items;
    expect(items.map((i) => i.title)).toEqual(['Add thought here', 'Copy link to this spot']);
    const bookId = (view as unknown as { book: { id: string } }).book.id;
    await act(async () => items[0].handler!());
    await waitFor(async () => expect(await backend().listThoughts(bookId)).toHaveLength(1));
    const [t] = await backend().listThoughts(bookId);
    // The fake renderer knows no lines: the page's top.
    expect(JSON.parse(t.location!)).toMatchObject({ kind: 'pdf', value: { page: 2 } });
  });

  it('"Copy link to this spot" writes Obsidian’s Markdown link to that page', async () => {
    unwatch = watchMenus();
    const { view, file } = await openWalden();
    const page = view.containerEl.querySelector('.reader-host')!.appendChild(document.createElement('div'));
    page.className = 'pdf-page';
    page.dataset.page = '3';
    fireEvent.contextMenu(page, { clientX: 100, clientY: 200 });
    await act(async () => shown[0].menu.items[1].handler!());
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(markdownLink(file.path, pdfLocation({ page: 3, start: 0, end: 0 }), null)));
  });

  it('a right-click in a text field keeps the native menu', async () => {
    unwatch = watchMenus();
    const { view } = await openWalden();
    const page = view.containerEl.querySelector('.reader-host')!.appendChild(document.createElement('div'));
    page.className = 'pdf-page';
    page.dataset.page = '1';
    // A field inside a page (a form in the PDF) is still a field.
    const field = page.appendChild(document.createElement('textarea'));
    expect(fireEvent.contextMenu(field)).toBe(true);
    expect(shown).toHaveLength(0);
  });

  it('"Copy quote with link": the quote as a blockquote, then the obsidian:// link', async () => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    writeText.mockClear();
    const at = pdfPoint(4, 12);
    await copyQuoteWithLink({ path: 'Books/Walden.pdf' } as TFile, at, 'Simplify,\nsimplify.');
    expect(writeText).toHaveBeenCalledWith(`> Simplify,\n> simplify.\n\n${markdownLink('Books/Walden.pdf', at, null)}`);
  });

  it('a clipboard failure says so in Marknest’s words', async () => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async () => Promise.reject(new Error('denied')) }, configurable: true });
    await expect(copyQuoteWithLink({ path: 'a.pdf' } as TFile, pdfPoint(1, 0), 'q')).rejects.toThrow("Marknest couldn't copy the quote: denied");
  });

  it('showPageMenu tells the reader when Obsidian’s Menu goes, so its selection popover can come back', () => {
    unwatch = watchMenus();
    const onClose = vi.fn();
    showPageMenu(new MouseEvent('contextmenu'), [{ id: 'copy', label: 'Copy', icon: 'copy', onSelect: () => {} }], onClose);
    expect(onClose).not.toHaveBeenCalled();
    (shown[0].menu as unknown as { hide(): void }).hide();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('a long-press on a phone (Marknest)', () => {
  const rect = new DOMRect(10, 10, 100, 20);
  const sel = { location: pdfLocation({ page: 1, start: 0, end: 8 }), quote: 'Simplify', rect };
  const popover = () => screen.queryByRole('dialog', { name: 'Annotation actions' });
  /** A contextmenu as a long-press (touch, pen) or a right-click (mouse) sends it; null: one that names no pointer. */
  const press = (el: Element, pointerType: string | null) => {
    const e = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 60, clientY: 20 });
    if (pointerType !== null) Object.defineProperty(e, 'pointerType', { value: pointerType });
    el.dispatchEvent(e);
    return e;
  };
  const pointerDown = (el: Element, pointerType: string) => {
    const e = new Event('pointerdown', { bubbles: true });
    Object.defineProperty(e, 'pointerType', { value: pointerType });
    el.dispatchEvent(e);
  };
  const pageOf = (view: MarginView) => {
    const page = view.containerEl.querySelector('.reader-host')!.appendChild(document.createElement('div'));
    page.className = 'pdf-page';
    page.dataset.page = '1';
    return page;
  };
  /** The selection popover holds the usual: the five colours, Note, Thought, Copy, and …. */
  const expectUsualPopover = () => {
    const d = popover()!;
    expect(d).not.toBeNull();
    expect(within(d).getAllByRole('button', { name: /^Highlight / })).toHaveLength(5);
    for (const name of [/^Note/, /^Thought/, /^Copy/, /^More actions$/]) expect(within(d).getByRole('button', { name })).toBeTruthy();
  };

  it('in a PDF: no menu; the selection popover comes when the selection settles, and a long-press on it leaves it there', async () => {
    unwatch = watchMenus();
    const { view } = await openWalden();
    const page = pageOf(view);
    // The long-press selects a word; its contextmenu comes before the selection settles.
    fake.selection = sel;
    pointerDown(page, 'touch');
    const e = press(page, 'touch');
    // Still cancelled, as before: the system's own menu stays away.
    expect(e.defaultPrevented).toBe(true);
    expect(shown).toHaveLength(0);
    expect(screen.queryByRole('menu')).toBeNull();
    act(() => fake.emitSelection(sel));
    expectUsualPopover();
    // Another long-press (on the selection, to drag a handle) neither opens a menu nor closes the popover.
    press(page, 'touch');
    expect(shown).toHaveLength(0);
    expectUsualPopover();
    // The handles moved the selection: the popover follows it.
    const moved = { ...sel, quote: 'Simplify, simplify', rect: new DOMRect(10, 40, 200, 20) };
    act(() => fake.emitSelection(moved));
    expectUsualPopover();
  });

  it('in an EPUB too', async () => {
    unwatch = watchMenus();
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    app = makeApp();
    const file = app.vault.addBinary('Books/Moby.epub', makeEpub({ title: 'Moby-Dick', creator: 'Herman Melville', sections: [{ name: 'a.xhtml', html: '<p>Call me Ishmael.</p>' }] }));
    plugin = new BooksPlugin(app, manifest);
    plugin.savedData = {};
    await plugin.onload();
    await plugin.ready;
    await plugin.openInMarknest(file);
    await screen.findByRole('heading', { name: 'Moby-Dick' });
    const view = app.workspace.getLeavesOfType(VIEW_TYPE).map((l) => l.view as MarginView).find((v) => v.file === file)!;
    await waitFor(() => expect(view.location.current).not.toBeNull());
    const text = view.containerEl.querySelector('.reader-host')!.appendChild(document.createElement('p'));
    fake.selection = sel;
    pointerDown(text, 'touch');
    expect(press(text, 'touch').defaultPrevented).toBe(true);
    expect(shown).toHaveLength(0);
    act(() => fake.emitSelection(sel));
    expectUsualPopover();
  });

  it('a contextmenu that names no pointer goes by the one that went down last: a finger, no menu; a mouse, the menu', async () => {
    unwatch = watchMenus();
    const { view } = await openWalden();
    const page = pageOf(view);
    fake.selection = sel;
    pointerDown(page, 'touch');
    press(page, null);
    expect(shown).toHaveLength(0);
    pointerDown(page, 'mouse');
    press(page, null);
    expect(shown).toHaveLength(1);
  });

  it('a mouse’s right-click on a touch screen (a phone with a mouse) still opens the menu, with the selection’s items', async () => {
    window.matchMedia = ((q: string) => ({ matches: q.includes('coarse') }) as MediaQueryList) as typeof window.matchMedia;
    try {
      unwatch = watchMenus();
      const { view } = await openWalden();
      const page = pageOf(view);
      fake.selection = sel;
      pointerDown(page, 'mouse');
      expect(press(page, 'mouse').defaultPrevented).toBe(true);
      expect(shown).toHaveLength(1);
      expect(shown[0].menu.items.map((i) => i.title)).toEqual(['Highlight', 'Add thought on selection', 'Copy', 'Copy quote with link']);
    } finally {
      Reflect.deleteProperty(window, 'matchMedia');
    }
  });

  it('the popover’s … has Copy quote with link, for a selection and for a clicked highlight', async () => {
    const { view, file } = await openWalden();
    const dialog = () => screen.getByRole('dialog', { name: 'Annotation actions' });
    act(() => fake.emitSelection(sel));
    const more = within(dialog()).getByRole('button', { name: 'More actions' });
    expect(more.getAttribute('aria-expanded')).toBe('false');
    expect(within(dialog()).queryByRole('button', { name: 'Copy quote with link' })).toBeNull();
    fireEvent.click(more);
    expect(more.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Copy quote with link' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(`> Simplify\n\n${markdownLink(file.path, sel.location, null)}`));
    // The row closes once it is used.
    expect(within(dialog()).queryByRole('button', { name: 'Copy quote with link' })).toBeNull();

    fireEvent.click(within(dialog()).getByRole('button', { name: /^Highlight yellow/ }));
    const bookId = (view as unknown as { book: { id: string } }).book.id;
    await waitFor(async () => expect(await backend().listAnnotations(bookId)).toHaveLength(1));
    const [a] = await backend().listAnnotations(bookId);
    writeText.mockClear();
    // Clicked again until the reader has the new highlight among its own (under load that takes a moment).
    await waitFor(() => {
      act(() => fake.emitClick({ id: a.id, rect }));
      expect(within(dialog()).getByRole('button', { name: 'Delete' })).toBeTruthy();
    });
    fireEvent.click(within(dialog()).getByRole('button', { name: 'More actions' }));
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Copy quote with link' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(`> ${a.quote}\n\n${markdownLink(file.path, parseLocation(a.location)!, null)}`));
  });

  it('the popover keeps off the selection and its handles: on a touch screen below, past the handles, or above when there is no room', () => {
    const at = (top: number) => new DOMRect(10, top, 100, 20);
    const place = (top: number) => {
      const { unmount } = render(
        <SelectionPopover rect={at(top)} mode={{ kind: 'new' }} onColor={() => {}} onNote={() => {}} onThought={() => {}} onDelete={() => {}} onClose={() => {}} />,
      );
      const y = parseFloat(screen.getByRole('dialog', { name: 'Annotation actions' }).style.top);
      unmount();
      return y;
    };
    // The handles hang about 26px under a selection's text on Android.
    expect(TOUCH_HANDLE_GAP).toBeGreaterThanOrEqual(32);
    window.matchMedia = ((q: string) => ({ matches: q.includes('coarse') }) as MediaQueryList) as typeof window.matchMedia;
    try {
      expect(place(100)).toBe(120 + TOUCH_HANDLE_GAP);
      // jsdom's window is 768px high: no room below a selection at its foot.
      expect(place(740)).toBe(740 - TOUCH_HANDLE_GAP);
    } finally {
      Reflect.deleteProperty(window, 'matchMedia');
    }
    // A mouse: above, close by, as before.
    expect(place(100)).toBe(100 - 8);
  });
});
