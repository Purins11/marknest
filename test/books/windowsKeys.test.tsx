// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: obsidian/test/windowsKeys.test.tsx.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: import paths, and Marknest’s scope class.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/books/renderers/pdf/PdfRenderer', async () => ({ PdfRenderer: (await import('./fakeRenderer')).FakePdfRenderer }));

import type { App, TFile } from 'obsidian';
import * as bodySaves from '../../src/books/features/notebook/bodySaves';
import { HINT_TEXT, MarginHint } from '../../src/books/features/marginalia/MarginHint';
import { setBackend } from '../../src/books/lib/backend';
import { ariaKeys, isMacPlatform, keyText, modKey, readerCommand, setMacPlatformForTests } from '../../src/books/lib/keys';
import { VaultBackend } from '../../src/books/backend/vaultBackend';
import { BookStore } from '../../src/books/store/bookStore';
import { fingerprint } from '../../src/books/store/hash';
import { MarginView, VIEW_TYPE } from '../../src/books/view/MarginView';
import { makeApp, pdfBytes, ROOT } from './helpers';
import type { Scope } from './obsidian-mock';

/**
 * Windows and Linux (fork): Ctrl takes ⌘'s place in every reader chord, and the hints say Ctrl.
 * macOS keeps ⌘ (and leaves Ctrl chords alone).
 */

type Init = Partial<KeyboardEventInit & { target: EventTarget | null }>;
const cmd = (key: string, init: Init = {}) =>
  readerCommand({ key, code: init.code ?? '', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, target: null, ...init });

afterEach(() => setMacPlatformForTests(true));

describe('readerCommand: the chord key', () => {
  it('on Windows, Ctrl chords are the reader’s: find, notebook, contents, new thought, focus mode, zoom', () => {
    setMacPlatformForTests(false);
    expect(cmd('f', { ctrlKey: true, code: 'KeyF' })).toBe('find');
    expect(cmd('\\', { ctrlKey: true, code: 'Backslash' })).toBe('toggleNotebook');
    expect(cmd('C', { ctrlKey: true, shiftKey: true, code: 'KeyC' })).toBe('toggleContents');
    expect(cmd('M', { ctrlKey: true, shiftKey: true, code: 'KeyM' })).toBe('newThought');
    expect(cmd('.', { ctrlKey: true, code: 'Period' })).toBe('toggleFocus');
    expect(cmd('=', { ctrlKey: true, code: 'Equal' })).toBe('zoomIn');
    expect(cmd('+', { ctrlKey: true, shiftKey: true, code: 'Semicolon' })).toBe('zoomIn'); // JIS: Ctrl+Shift+;
    expect(cmd('-', { ctrlKey: true, code: 'Minus' })).toBe('zoomOut');
    expect(cmd('0', { ctrlKey: true, code: 'Digit0' })).toBe('zoomFit');
  });

  it('on Windows, the Windows key (Meta) is no chord key, and AltGr (Ctrl+Alt) types characters', () => {
    setMacPlatformForTests(false);
    expect(cmd('f', { metaKey: true, code: 'KeyF' })).toBeNull();
    expect(cmd('PageDown', { metaKey: true })).toBeNull();
    expect(cmd('\\', { ctrlKey: true, altKey: true, code: 'Backslash' })).toBeNull();
    expect(cmd('f', { ctrlKey: true, metaKey: true, code: 'KeyF' })).toBeNull();
    // The page keys are as before.
    expect(cmd('PageDown')).toBe('nextPage');
    expect(cmd('ArrowRight', { altKey: true })).toBe('nextPage');
    expect(cmd('PageDown', { ctrlKey: true })).toBeNull();
  });

  it('on macOS nothing changes: ⌘ chords are the reader’s, Ctrl chords are not', () => {
    setMacPlatformForTests(true);
    expect(cmd('f', { metaKey: true, code: 'KeyF' })).toBe('find');
    expect(cmd('=', { metaKey: true })).toBe('zoomIn');
    expect(cmd('f', { ctrlKey: true, code: 'KeyF' })).toBeNull();
    expect(cmd('\\', { ctrlKey: true, code: 'Backslash' })).toBeNull();
  });

  it('on Windows, Ctrl chords work in the reader’s own fields and not in other text fields', () => {
    setMacPlatformForTests(false);
    const field = document.createElement('input');
    field.setAttribute('data-reader-field', '');
    const other = document.createElement('input');
    document.body.append(field, other);
    expect(cmd('f', { ctrlKey: true, code: 'KeyF', target: field })).toBe('find');
    expect(cmd('f', { ctrlKey: true, code: 'KeyF', target: other })).toBeNull();
    field.remove();
    other.remove();
  });

  it('modKey: ⌘ alone on macOS, Ctrl alone elsewhere', () => {
    expect([modKey({ metaKey: true, ctrlKey: false }, true), modKey({ metaKey: false, ctrlKey: true }, true)]).toEqual([true, false]);
    expect([modKey({ metaKey: false, ctrlKey: true }, false), modKey({ metaKey: true, ctrlKey: false }, false)]).toEqual([true, false]);
    expect(modKey({ metaKey: true, ctrlKey: true }, false)).toBe(false);
  });

  it('isMacPlatform reads the platform: macOS, iPhone and iPad are ⌘; Windows, Linux and Android are Ctrl', () => {
    setMacPlatformForTests(null);
    const nav = navigator as Navigator & { userAgentData?: unknown };
    const real = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(nav), 'platform');
    const play = (platform: string) => {
      Object.defineProperty(nav, 'platform', { value: platform, configurable: true });
      return isMacPlatform();
    };
    try {
      expect(['MacIntel', 'iPhone', 'iPad', 'Win32', 'Linux x86_64', 'Linux armv8l', ''].map(play)).toEqual([
        true,
        true,
        true,
        false,
        false,
        false,
        false,
      ]);
    } finally {
      delete (nav as { platform?: string }).platform;
      if (real) expect(nav.platform).toBe(real.get!.call(nav));
    }
  });
});

describe('hints', () => {
  it('keyText writes the macOS hints with Ctrl, Shift and Alt off macOS', () => {
    const win = (t: string) => keyText(t, false);
    expect(win('Search in Book (⌘F)')).toBe('Search in Book (Ctrl+F)');
    expect(win('Contents (⌘⇧C)')).toBe('Contents (Ctrl+Shift+C)');
    expect(win('Notebook (⌘\\)')).toBe('Notebook (Ctrl+\\)');
    expect(win('Zoom In (⌘+)')).toBe('Zoom In (Ctrl+Plus)');
    expect(win('Zoom Out (⌘−)')).toBe('Zoom Out (Ctrl+Minus)');
    expect(win('⌘0')).toBe('Ctrl+0');
    expect(win('Leave Focus Mode (⌘. or Esc)')).toBe('Leave Focus Mode (Ctrl+. or Esc)');
    expect(win('Esc or ⌘↵ to close')).toBe('Esc or Ctrl+Enter to close');
    expect(win('Next Page (→, PgDn or ⌥→)')).toBe('Next Page (→, PgDn or Alt+→)');
    expect(win('Select text and press T, or press ⌘⇧M, to add a thought.')).toBe('Select text and press T, or press Ctrl+Shift+M, to add a thought.');
    expect(keyText('Contents (⌘⇧C)', true)).toBe('Contents (⌘⇧C)');
  });

  it('ariaKeys says Control off macOS, and keeps the rest', () => {
    expect(ariaKeys('Meta+Shift+M', false)).toBe('Control+Shift+M');
    expect(ariaKeys('Meta+. Escape', false)).toBe('Control+. Escape');
    expect(ariaKeys('Meta+\\', false)).toBe('Control+\\');
    expect(ariaKeys('Meta+F', true)).toBe('Meta+F');
  });

  it('the first-run margin hint names Ctrl+Shift+M on Windows', () => {
    render(<MarginHint style={{}} onDismiss={() => {}} mac={false} touch={false} />);
    expect(screen.getByRole('note').textContent).toContain(`${HINT_TEXT} Ctrl+Shift+M adds one at the reading line.`);
  });
});

describe('the reader on Windows', () => {
  let app: App;

  beforeEach(async () => {
    setMacPlatformForTests(false);
    app = makeApp();
    app.vault.addBinary('Books/Walden.pdf', pdfBytes('walden'));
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
  });

  afterEach(() => {
    setBackend(null);
    bodySaves.resetBodySavesForTests();
    document.body.replaceChildren();
    localStorage.clear();
  });

  async function openRoot(): Promise<HTMLElement> {
    const leaf = app.workspace.getLeaf(true);
    await leaf.setViewState({ type: VIEW_TYPE, state: { file: 'Books/Walden.pdf' }, active: true });
    await screen.findByRole('heading', { name: 'Walden' });
    return (leaf.view as MarginView).contentEl.querySelector<HTMLElement>('.mn-app')!;
  }

  /** Obsidian's Keymap: a window capture listener asking the active view's scope. */
  function installKeymap(): { results: unknown[]; remove: () => void } {
    const results: unknown[] = [];
    const onKey = (evt: KeyboardEvent) => {
      const scope = (app.workspace.activeLeaf?.view.scope ?? app.scope) as unknown as Scope;
      results.push(scope.handleKey(evt));
    };
    window.addEventListener('keydown', onKey, true);
    return { results, remove: () => window.removeEventListener('keydown', onKey, true) };
  }

  const notebook = () => screen.queryByRole('complementary', { name: 'Notebook' });

  it('Ctrl+F on the page opens the search bar; ⌘F (the Windows key) does not', async () => {
    const root = await openRoot();
    expect(fireEvent.keyDown(root, { key: 'f', code: 'KeyF', metaKey: true })).toBe(true);
    expect(screen.queryByRole('search')).toBeNull();
    expect(fireEvent.keyDown(root, { key: 'f', code: 'KeyF', ctrlKey: true })).toBe(false);
    await screen.findByRole('search');
  });

  it('Ctrl+= / Ctrl+- / Ctrl+0 are taken (default prevented), so Obsidian’s menu does not zoom the window', async () => {
    const root = await openRoot();
    for (const [key, code] of [
      ['=', 'Equal'],
      ['-', 'Minus'],
      ['0', 'Digit0'],
    ]) {
      expect(fireEvent.keyDown(root, { key, code, ctrlKey: true })).toBe(false);
    }
  });

  it('nothing focused: Ctrl+\\ opens the notebook through the view scope, which claims it (false)', async () => {
    await openRoot();
    (document.activeElement as HTMLElement | null)?.blur();
    const km = installKeymap();
    try {
      fireEvent.keyDown(document.body, { key: '\\', code: 'Backslash', ctrlKey: true });
    } finally {
      km.remove();
    }
    expect(km.results).toEqual([false]);
    await waitFor(() => expect(notebook()).toBeTruthy());
  });

  it('Ctrl+Shift+F stays Obsidian’s (search in all files)', async () => {
    const root = await openRoot();
    const km = installKeymap();
    try {
      fireEvent.keyDown(root, { key: 'F', code: 'KeyF', ctrlKey: true, shiftKey: true });
    } finally {
      km.remove();
    }
    expect(km.results).toEqual([undefined]);
  });

  it('the toolbar’s tooltips and shortcut labels say Ctrl; no ⌘ or ⌥ is left on screen', async () => {
    await openRoot();
    const search = screen.getByRole('button', { name: 'Search' });
    expect(search.title).toBe('Search in Book (Ctrl+F)');
    expect(search.getAttribute('aria-keyshortcuts')).toBe('Control+F');
    const nb = screen.getByRole('button', { name: 'Notebook' });
    expect(nb.title).toBe('Notebook (Ctrl+\\)');
    expect(nb.querySelector('.key-hint')?.textContent).toBe('Ctrl+\\');
    expect(document.body.innerHTML).not.toMatch(/[⌘⌥]/);
  });
});
