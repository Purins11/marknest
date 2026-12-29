// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: obsidian/test/arrowKeys.test.tsx.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: import paths, and Marknest’s scope class.
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/books/renderers/pdf/PdfRenderer', async () => ({ PdfRenderer: (await import('./fakeRenderer')).FakePdfRenderer }));
vi.mock('../../src/books/renderers/epub/EpubRenderer', async () => ({ EpubRenderer: (await import('./fakeRenderer')).FakeEpubRenderer }));

import type { App, TFile } from 'obsidian';
import * as bodySaves from '../../src/books/features/notebook/bodySaves';
import { setBackend } from '../../src/books/lib/backend';
import { readerCommand } from '../../src/books/lib/keys';
import { pdfLocation } from '../../src/books/model/location';
import { makeEpub } from './testEpub';
import { VaultBackend } from '../../src/books/backend/vaultBackend';
import { BookStore } from '../../src/books/store/bookStore';
import { fingerprint } from '../../src/books/store/hash';
import { MarginView, VIEW_TYPE } from '../../src/books/view/MarginView';
import { epubFake, fake } from './fakeRenderer';
import { makeApp, pdfBytes, ROOT } from './helpers';
import type { Scope } from './obsidian-mock';

/**
 * The bare arrow keys (fork): → ← turn a PDF's pages (sideways first when the page is wider than the view)
 * and scroll an EPUB a screen; ↑ ↓ scroll a little. Never where something else uses them.
 */

let app: App;

beforeEach(async () => {
  app = makeApp();
  app.vault.addBinary('Books/Walden.pdf', pdfBytes('walden'));
  app.vault.addBinary('Books/Moby.epub', makeEpub({ title: 'Moby-Dick', sections: [{ name: 'a.xhtml', html: '<p>Call me Ishmael.</p>' }] }));
  const store = new BookStore(app.vault.adapter, ROOT, { coalesceMs: 0 });
  await store.load();
  setBackend(new VaultBackend(store, { readBytes: (p) => app.vault.adapter.readBinary(p), confirm: async () => true }));
  app.workspace.viewCreators.set(
    VIEW_TYPE,
    (leaf) =>
      new MarginView(leaf, {
        openBook: async (f: TFile, bytes: ArrayBuffer) => (await store.openPath(f.path, await fingerprint(bytes), f.basename)).book,
        book: (id: string) => store.peek(id)?.book ?? null,
        closed: async () => {},
      }),
  );
  fake.goTo.mockClear();
  epubFake.scrollBy.mockClear();
});

afterEach(() => {
  setBackend(null);
  bodySaves.resetBodySavesForTests();
  document.body.replaceChildren();
  localStorage.clear();
});

async function open(path: string): Promise<{ view: MarginView; root: HTMLElement }> {
  const leaf = app.workspace.getLeaf(true);
  await leaf.setViewState({ type: VIEW_TYPE, state: { file: path }, active: true });
  const view = leaf.view as MarginView;
  await waitFor(() => expect(view.commands.current).not.toBeNull());
  const root = view.contentEl.querySelector<HTMLElement>('.mn-app')!;
  return { view, root };
}

/** The PDF reader on page `page` (the renderer reported it). */
async function pdfAt(page: number) {
  const opened = await open('Books/Walden.pdf');
  await screen.findByRole('heading', { name: 'Walden' });
  act(() => fake.emitLocation(pdfLocation({ page, start: 0, end: 0 })));
  return opened;
}

/** The pages the reader was sent to (fake.goTo's locations). */
/** Lets a page jump that was started reach the renderer. */
const settle = () => act(async () => new Promise((r) => setTimeout(r, 20)));

const wentTo = () => fake.goTo.mock.calls.map((c) => (c[0] as { value: { page: number } }).value.page);

/** A `.pdf-scroller` in the page area, `width` px of content in a view `view` px wide; scrollBy recorded. */
function scrollerIn(root: HTMLElement, width: number, view = 600) {
  const host = root.querySelector<HTMLElement>('.reader-host')!;
  const el = document.createElement('div');
  el.className = 'pdf-scroller';
  let left = 0;
  Object.defineProperty(el, 'scrollWidth', { value: width, configurable: true });
  Object.defineProperty(el, 'clientWidth', { value: view, configurable: true });
  Object.defineProperty(el, 'clientHeight', { value: 800, configurable: true });
  Object.defineProperty(el, 'scrollLeft', {
    get: () => left,
    set: (v: number) => {
      left = Math.min(width - view, Math.max(0, v));
    },
    configurable: true,
  });
  const scrollBy = vi.fn();
  el.scrollBy = scrollBy as unknown as typeof el.scrollBy;
  host.prepend(el);
  return { el, scrollBy };
}

/** Obsidian's Keymap: a window capture listener asking the active view's scope, else app.scope. */
function installKeymap(): { results: unknown[]; remove: () => void } {
  const results: unknown[] = [];
  const onKey = (evt: KeyboardEvent) => {
    const scope = (app.workspace.activeLeaf?.view.scope ?? app.scope) as unknown as Scope;
    results.push(scope.handleKey(evt));
  };
  window.addEventListener('keydown', onKey, true);
  return { results, remove: () => window.removeEventListener('keydown', onKey, true) };
}

describe('readerCommand: the bare arrows', () => {
  const host = () => {
    const h = document.createElement('div');
    h.className = 'reader-host';
    document.body.appendChild(h);
    return h;
  };
  const key = (k: string, extra: Partial<KeyboardEventInit & { target: EventTarget | null; isComposing: boolean }> = {}) =>
    readerCommand({ key: k, code: k, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, target: null, ...extra });

  it('→ ← ↓ ↑ on the page (nothing focused, or the page area) ask for forward, backward, lineDown, lineUp', () => {
    expect([key('ArrowRight'), key('ArrowLeft'), key('ArrowDown'), key('ArrowUp')]).toEqual(['forward', 'backward', 'lineDown', 'lineUp']);
    const text = document.createElement('span');
    host().appendChild(text);
    expect(key('ArrowRight', { target: text })).toBe('forward');
    expect(key('ArrowDown', { target: document.body })).toBe('lineDown');
  });

  it('PageDown / PageUp and ⌥← / ⌥→ are as before', () => {
    expect([key('PageDown'), key('PageUp'), key('ArrowRight', { altKey: true }), key('ArrowLeft', { altKey: true })]).toEqual([
      'nextPage',
      'prevPage',
      'nextPage',
      'prevPage',
    ]);
    expect(key('ArrowDown', { altKey: true })).toBeNull();
  });

  it('with Shift (selecting text), Ctrl or ⌘ held the arrows are not the reader’s', () => {
    expect(key('ArrowRight', { shiftKey: true })).toBeNull();
    expect(key('ArrowLeft', { ctrlKey: true })).toBeNull();
    expect(key('ArrowDown', { metaKey: true })).toBeNull();
  });

  it('while an input method converts (Japanese), no key is the reader’s', () => {
    expect(key('ArrowRight', { isComposing: true })).toBeNull();
    expect(key('Process')).toBeNull();
    expect(key('PageDown', { isComposing: true })).toBeNull();
  });

  it('typing in a field keeps them: a text box, a thought, the search and page fields', () => {
    for (const tag of ['textarea', 'input']) {
      const el = document.createElement(tag);
      host().appendChild(el);
      expect(key('ArrowRight', { target: el })).toBeNull();
    }
    const editor = document.createElement('div');
    editor.setAttribute('contenteditable', 'true');
    document.body.appendChild(editor);
    expect(key('ArrowUp', { target: editor })).toBeNull();
  });

  it('a text box (its grip, its corner, the box itself) and widgets in the page area that use arrows keep them', () => {
    const h = host();
    const tb = document.createElement('div');
    tb.className = 'pdf-tb';
    const grip = document.createElement('button');
    tb.appendChild(grip);
    h.appendChild(tb);
    expect(key('ArrowLeft', { target: grip })).toBeNull();
    expect(key('ArrowDown', { target: tb })).toBeNull();
    for (const role of ['menu', 'listbox', 'tree', 'toolbar', 'dialog', 'slider']) {
      const w = document.createElement('div');
      w.setAttribute('role', role);
      const item = document.createElement('button');
      w.appendChild(item);
      h.appendChild(w);
      expect(key('ArrowRight', { target: item })).toBeNull();
    }
  });

  it('outside the page area (contents, notebook, a panel, the margin) they are that panel’s', () => {
    const panel = document.createElement('button');
    document.body.appendChild(panel);
    expect(key('ArrowRight', { target: panel })).toBeNull();
    const margin = document.createElement('div');
    margin.className = 'pdf-margin';
    const note = document.createElement('button');
    margin.appendChild(note);
    host().appendChild(margin);
    expect(key('ArrowDown', { target: note })).toBeNull();
  });
});

describe('a PDF: → and ← turn the page', () => {
  it('right after the book opens (focus on the reader root): → the next page, ← the one before', async () => {
    const { root } = await pdfAt(2);
    expect(document.activeElement).toBe(root);
    fireEvent.keyDown(root, { key: 'ArrowRight', code: 'ArrowRight' });
    await waitFor(() => expect(wentTo()).toEqual([3]));
    act(() => fake.emitLocation(pdfLocation({ page: 2, start: 0, end: 0 })));
    fake.goTo.mockClear();
    fireEvent.keyDown(root, { key: 'ArrowLeft', code: 'ArrowLeft' });
    await waitFor(() => expect(wentTo()).toEqual([1]));
  });

  it('after a click on the page’s text (a span in the page area), → still turns', async () => {
    const { root } = await pdfAt(1);
    const span = document.createElement('span');
    root.querySelector('.reader-host')!.appendChild(span);
    fireEvent.keyDown(span, { key: 'ArrowRight', code: 'ArrowRight' });
    await waitFor(() => expect(wentTo()).toEqual([2]));
  });

  it('nothing past the first or the last page', async () => {
    const { root } = await pdfAt(3);
    fireEvent.keyDown(root, { key: 'ArrowRight', code: 'ArrowRight' });
    act(() => fake.emitLocation(pdfLocation({ page: 1, start: 0, end: 0 })));
    fireEvent.keyDown(root, { key: 'ArrowLeft', code: 'ArrowLeft' });
    await settle();
    expect(fake.goTo).not.toHaveBeenCalled();
  });

  it('a page wider than the view: → scrolls sideways half the view a press to the edge, then turns, the next page from its left', async () => {
    const { root } = await pdfAt(1);
    const { el } = scrollerIn(root, 1200, 600);
    const right = (repeat = false) => fireEvent.keyDown(root, { key: 'ArrowRight', code: 'ArrowRight', repeat });
    right();
    expect(el.scrollLeft).toBe(300);
    right(true);
    expect(el.scrollLeft).toBe(600);
    // Held on at the edge: it stops there.
    right(true);
    right(true);
    await settle();
    expect(fake.goTo).not.toHaveBeenCalled();
    // A new press turns the page; the next one shows from its left edge.
    right();
    await waitFor(() => expect(wentTo()).toEqual([2]));
    expect(el.scrollLeft).toBe(0);
  });

  it('← scrolls back to the left edge first, then turns, the page before shown from its right edge', async () => {
    const { root } = await pdfAt(2);
    const { el } = scrollerIn(root, 1000, 600);
    el.scrollLeft = 400;
    fireEvent.keyDown(root, { key: 'ArrowLeft', code: 'ArrowLeft' });
    expect(el.scrollLeft).toBe(100);
    fireEvent.keyDown(root, { key: 'ArrowLeft', code: 'ArrowLeft' });
    expect(el.scrollLeft).toBe(0);
    expect(fake.goTo).not.toHaveBeenCalled();
    fireEvent.keyDown(root, { key: 'ArrowLeft', code: 'ArrowLeft' });
    await waitFor(() => expect(wentTo()).toEqual([1]));
    expect(el.scrollLeft).toBe(400);
  });

  it('↓ and ↑ scroll a little (40 px a press)', async () => {
    const { root } = await pdfAt(1);
    const { scrollBy } = scrollerIn(root, 600, 600);
    fireEvent.keyDown(root, { key: 'ArrowDown', code: 'ArrowDown' });
    fireEvent.keyDown(root, { key: 'ArrowUp', code: 'ArrowUp' });
    expect(scrollBy.mock.calls).toEqual([[{ top: 40 }], [{ top: -40 }]]);
    expect(fake.goTo).not.toHaveBeenCalled();
  });

  it('while a box or text box is being drawn or moved the arrows do nothing', async () => {
    const { root } = await pdfAt(1);
    const { scrollBy } = scrollerIn(root, 600, 600);
    const draft = document.createElement('div');
    draft.className = 'box-draft';
    root.querySelector('.reader-host')!.appendChild(draft);
    fireEvent.keyDown(root, { key: 'ArrowRight', code: 'ArrowRight' });
    fireEvent.keyDown(root, { key: 'ArrowDown', code: 'ArrowDown' });
    expect(fake.goTo).not.toHaveBeenCalled();
    expect(scrollBy).not.toHaveBeenCalled();
  });

  it('Shift + → and a key typed while converting go on to the page untouched', async () => {
    const { root } = await pdfAt(1);
    const shift = fireEvent.keyDown(root, { key: 'ArrowRight', code: 'ArrowRight', shiftKey: true });
    const ime = fireEvent.keyDown(root, { key: 'ArrowRight', code: 'ArrowRight', isComposing: true });
    expect([shift, ime]).toEqual([true, true]); // not prevented
    expect(fake.goTo).not.toHaveBeenCalled();
  });
});

describe('an EPUB: → and ← scroll a screen, ↓ ↑ a little', () => {
  it('→ a screen on and ← a screen back, like PageDown / PageUp, never a section’s jump', async () => {
    const { root } = await open('Books/Moby.epub');
    await waitFor(() => expect(root.querySelector('.pdf-scroller')).not.toBeNull());
    fake.goTo.mockClear();
    fireEvent.keyDown(root, { key: 'ArrowRight', code: 'ArrowRight' });
    fireEvent.keyDown(root, { key: 'ArrowLeft', code: 'ArrowLeft' });
    fireEvent.keyDown(root, { key: 'PageDown', code: 'PageDown' });
    const tops = epubFake.scrollBy.mock.calls.map((c) => c[0].top!);
    expect(tops[0]).toBeGreaterThan(40);
    expect(tops[1]).toBe(-tops[0]);
    expect(tops[2]).toBe(tops[0]);
    expect(fake.goTo).not.toHaveBeenCalled();
  });

  it('↓ and ↑ scroll 40 px', async () => {
    const { root } = await open('Books/Moby.epub');
    await waitFor(() => expect(root.querySelector('.pdf-scroller')).not.toBeNull());
    fireEvent.keyDown(root, { key: 'ArrowDown', code: 'ArrowDown' });
    fireEvent.keyDown(root, { key: 'ArrowUp', code: 'ArrowUp' });
    expect(epubFake.scrollBy.mock.calls.map((c) => c[0])).toEqual([{ top: 40 }, { top: -40 }]);
  });

  it('⌥→ still steps a section', async () => {
    const { root } = await open('Books/Moby.epub');
    await waitFor(() => expect(root.querySelector('.pdf-scroller')).not.toBeNull());
    fireEvent.keyDown(root, { key: 'ArrowRight', code: 'ArrowRight', altKey: true });
    expect(epubFake.scrollBy).not.toHaveBeenCalled();
  });
});

describe('the arrows through the view scope (Obsidian’s Keymap)', () => {
  it('inside the root: the scope yields (true) and the root listener turns the page once', async () => {
    const { root } = await pdfAt(1);
    const km = installKeymap();
    try {
      fireEvent.keyDown(root, { key: 'ArrowRight', code: 'ArrowRight' });
    } finally {
      km.remove();
    }
    expect(km.results).toEqual([true]);
    await waitFor(() => expect(wentTo()).toEqual([2]));
  });

  it('nothing focused (body): claimed (false) and run there; held, every repeat steps', async () => {
    await pdfAt(1);
    (document.activeElement as HTMLElement | null)?.blur();
    const km = installKeymap();
    try {
      fireEvent.keyDown(document.body, { key: 'ArrowRight', code: 'ArrowRight' });
      fireEvent.keyDown(document.body, { key: 'ArrowRight', code: 'ArrowRight', repeat: true });
    } finally {
      km.remove();
    }
    expect(km.results).toEqual([false, false]);
    // The repeat goes on from where the first press was going: page 3.
    await waitFor(() => expect(wentTo().at(-1)).toBe(3));
  });

  it('focus in the file explorer or another pane: the arrows stay theirs (undefined); PageDown is still the page’s', async () => {
    await pdfAt(1);
    const explorer = document.createElement('div');
    explorer.className = 'nav-file-title';
    explorer.tabIndex = 0;
    document.body.appendChild(explorer);
    const km = installKeymap();
    try {
      for (const k of ['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp']) fireEvent.keyDown(explorer, { key: k, code: k });
      fireEvent.keyDown(explorer, { key: 'PageDown', code: 'PageDown' });
    } finally {
      km.remove();
    }
    expect(km.results).toEqual([undefined, undefined, undefined, undefined, false]);
  });

  it('a key typed while converting is never claimed from outside the root', async () => {
    await pdfAt(1);
    (document.activeElement as HTMLElement | null)?.blur();
    const km = installKeymap();
    try {
      fireEvent.keyDown(document.body, { key: 'ArrowRight', code: 'ArrowRight', isComposing: true });
    } finally {
      km.remove();
    }
    expect(km.results).toEqual([undefined]);
  });
});
