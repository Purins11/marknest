// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: obsidian/test/commands.test.ts.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: import paths, Marknest’s test plugin (plugin.ts) and command ids; the two commands shared with
// the notes run through the reader's inBook; and the books off; practice mode's three; Cover mode.
import { act, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/books/renderers/pdf/PdfRenderer', async () => ({ PdfRenderer: (await import('./fakeRenderer')).FakePdfRenderer }));

import type { App, TFile } from 'obsidian';
import * as bodySaves from '../../src/books/features/notebook/bodySaves';
import { setBackend } from '../../src/books/lib/backend';
import { VIEW_COMMANDS } from '../../src/books/commands';
import { BooksPlugin } from './plugin';
import { makeApp, manifest, pdfBytes } from './helpers';

let app: App;
let plugin: BooksPlugin | null = null;
let walden: TFile;

async function setup() {
  app = makeApp();
  walden = app.vault.addBinary('Books/Walden.pdf', pdfBytes('walden'));
  plugin = new BooksPlugin(app, manifest);
  await plugin.onload();
  await plugin.ready;
  return plugin;
}

afterEach(() => {
  plugin?.unload();
  plugin = null;
  setBackend(null);
  bodySaves.resetBodySavesForTests();
  document.body.replaceChildren();
});

describe('reader commands', () => {
  it('registers the in-view commands under Marknest’s ids; the two shared with the notes are Marknest’s own', async () => {
    const p = await setup();
    expect(VIEW_COMMANDS.map((c) => c.id)).toEqual([
      'new-thought', 'open-notebook', 'book-contents', 'book-find', 'book-zoom-in', 'book-zoom-out', 'book-zoom-fit', 'book-next-page', 'book-previous-page', 'book-focus',
      'book-practice', 'book-cover', 'book-show-answers', 'book-hide-answers',
    ]);
    for (const c of VIEW_COMMANDS) {
      if (c.shared) expect(p.commands.some((x) => x.id === c.id)).toBe(false);
      else expect(p.command(c.id).name).toBe(c.name);
    }
    expect(VIEW_COMMANDS.filter((c) => c.shared).map((c) => c.id)).toEqual(['new-thought', 'open-notebook']);
  });

  it('are unavailable without a focused reader view', async () => {
    const p = await setup();
    for (const c of VIEW_COMMANDS) {
      if (c.shared) expect(p.reader.inBook(c.cmd, true)).toBeNull();
      else expect(p.command(c.id).checkCallback!(true)).toBe(false);
    }
  });

  it('with a reader view focused, checking says yes and running acts on that view (a shared one too)', async () => {
    const p = await setup();
    await p.openInMarknest(walden);
    await screen.findByRole('heading', { name: 'Walden' });
    expect(p.reader.inBook('toggleNotebook', true)).toBe(true);
    expect(screen.queryByRole('complementary', { name: 'Notebook' })).toBeNull();
    act(() => {
      p.reader.inBook('toggleNotebook', false);
    });
    expect(await screen.findByRole('complementary', { name: 'Notebook' })).toBeTruthy();
  });

  it('with the books off, none is available and Open current book is not either', async () => {
    const p = await setup();
    await p.openInMarknest(walden);
    await screen.findByRole('heading', { name: 'Walden' });
    await p.setBooks(false);
    for (const c of VIEW_COMMANDS) {
      if (c.shared) expect(p.reader.inBook(c.cmd, true)).toBeNull();
      else expect(p.command(c.id).checkCallback!(true)).toBe(false);
    }
    expect(p.command('open-current-file').checkCallback!(true)).toBe(false);
  });
});

describe('Toggle focus mode command', () => {
  it('is available only with a reader view focused, and toggles that view’s focus mode', async () => {
    const p = await setup();
    const focus = p.command('book-focus');
    expect(focus.name).toBe('Toggle focus mode');
    expect(focus.checkCallback!(true)).toBe(false);
    await p.openInMarknest(walden);
    await screen.findByRole('heading', { name: 'Walden' });
    expect(focus.checkCallback!(true)).toBe(true);
    expect(screen.queryByRole('group', { name: 'Reader controls' })).toBeNull();
    act(() => {
      focus.checkCallback!(false);
    });
    expect(await screen.findByRole('group', { name: 'Reader controls' })).toBeTruthy();
    act(() => {
      focus.checkCallback!(false);
    });
    expect(screen.queryByRole('group', { name: 'Reader controls' })).toBeNull();
  });
});
