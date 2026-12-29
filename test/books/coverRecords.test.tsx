// The covers chosen on the shelf, kept for every device (src/books/covers/coverRecords.ts), and the shelf as a part
// of Marknest's plugin (src/books/shelf/bookShelf.ts): another device's choice arriving, a book seen later, a picture
// that Obsidian Sync brings after its choice, the books going off, the data folder moving.
import { screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/books/renderers/pdf/PdfRenderer', async () => ({ PdfRenderer: (await import('./fakeRenderer')).FakePdfRenderer }));

import { Notice, TFile, type App } from 'obsidian';
import * as bodySaves from '../../src/books/features/notebook/bodySaves';
import { setBackend } from '../../src/books/lib/backend';
import { copyCoverFolder, CoverRecords, coversDirOf, parseRecord, recordText, sameCover } from '../../src/books/covers/coverRecords';
import { SHELF_VIEW_TYPE } from '../../src/books/shelf/ShelfView';
import type { BookSummary, IndexFile } from '../../src/books/store/types';
import { makeApp, manifest, pdfBytes, ROOT } from './helpers';
import { MemoryAdapter } from './memoryAdapter';
import { BOOKS, BooksPlugin } from './plugin';

const COVERS = 'Marknest data/covers';
const OLD = '2026-01-05T10:00:00.000Z';
const summary = (over: Partial<BookSummary>): BookSummary => ({
  title: null, progress: null, page: null, annotationCount: 0, thoughtCount: 0, thoughtsByMonth: {}, updatedAt: OLD, ...over,
});
const record = (bookId: string, cover: unknown) => JSON.stringify({ version: 1, bookId, cover, at: OLD });

describe('a record of a chosen cover', () => {
  it('reads back what it saved; another book’s, another version’s or a broken one is not read', () => {
    const vault = { kind: 'vault' as const, path: 'Art/a.png' };
    expect(parseRecord(recordText('a', vault, OLD), 'a')).toEqual(vault);
    expect(parseRecord(recordText('a', null, OLD), 'a')).toBeNull();
    expect(parseRecord(recordText('a', vault, OLD), 'b')).toBeUndefined();
    expect(parseRecord(JSON.stringify({ version: 2, bookId: 'a', cover: vault }), 'a')).toBeUndefined();
    expect(parseRecord('{', 'a')).toBeUndefined();
    expect(parseRecord(record('a', { kind: 'vault', path: '../x.png' }), 'a')).toBeUndefined();
  });

  it('sameCover compares what a choice says', () => {
    expect(sameCover(null, undefined)).toBe(true);
    expect(sameCover({ kind: 'tile' }, null)).toBe(false);
    expect(sameCover({ kind: 'vault', path: 'a' }, { kind: 'vault', path: 'a' })).toBe(true);
    expect(sameCover({ kind: 'vault', path: 'a' }, { kind: 'vault', path: 'b' })).toBe(false);
    expect(sameCover({ kind: 'pasted', ext: 'png', at: 'x' }, { kind: 'pasted', ext: 'png', at: 'y' })).toBe(false);
  });

  it('is saved as the store writes (tmp → rename) beside the books folder, and found by its path', async () => {
    const adapter = new MemoryAdapter();
    const records = new CoverRecords(adapter, () => 'Books data/books', () => new Date(OLD));
    expect(records.dir).toBe('Books data/covers');
    expect(coversDirOf('Books data/books')).toBe('Books data/covers');
    await records.save('a-1', { kind: 'page' });
    expect(adapter.calls.filter((c) => !c.startsWith('exists'))).toEqual([
      'mkdir Books data/covers',
      'write Books data/covers/a-1.json.tmp',
      'rename Books data/covers/a-1.json.tmp',
    ]);
    expect(await records.read('a-1')).toEqual({ kind: 'page' });
    expect(await records.read('b')).toBeUndefined();
    expect(records.idOf('Books data/covers/a-1.json')).toBe('a-1');
    expect(records.idOf('Books data/covers/a-1-custom.png')).toBeNull();
    expect(records.idOf('Books data/books/a-1.json')).toBeNull();
    await expect(records.save('../x', null)).rejects.toThrow(/not a book id/);
  });

  it('the folder is copied when the data folder moves: what is already there stays, a cut-short write is left behind', async () => {
    const adapter = new MemoryAdapter();
    adapter.folders.add('Old/covers');
    adapter.files.set('Old/covers/a.json', 'a');
    adapter.files.set('Old/covers/a-custom.png', 'png');
    adapter.files.set('Old/covers/b.json.tmp', 'half');
    adapter.folders.add('New/covers');
    adapter.files.set('New/covers/a.json', 'newer');
    expect(await copyCoverFolder(adapter, 'Old/covers', 'New/covers')).toBe(1);
    expect(adapter.files.get('New/covers/a.json')).toBe('newer');
    expect(adapter.files.get('New/covers/a-custom.png')).toBe('png');
    expect(adapter.files.has('New/covers/b.json.tmp')).toBe(false);
    expect(adapter.files.get('Old/covers/a.json')).toBe('a');
    expect(await copyCoverFolder(adapter, 'Nowhere/covers', 'New/covers')).toBe(0);
  });
});

describe('the shelf in the plugin', () => {
  let app: App;
  let plugin: BooksPlugin | null = null;

  afterEach(async () => {
    if (plugin) {
      plugin.unload();
      await plugin.unloading;
      await app.workspace.viewsClosing;
    }
    plugin = null;
    setBackend(null);
    bodySaves.resetBodySavesForTests();
    document.body.replaceChildren();
  });

  async function setup(index: IndexFile['entries'], files: Record<string, string> = {}, saved: Record<string, unknown> = {}) {
    app = makeApp();
    const a = app.vault.adapter;
    for (const f of [BOOKS, `${ROOT}/backups`]) a.folders.add(f);
    for (const [path, e] of Object.entries(index)) {
      a.files.set(`${BOOKS}/${e.bookId}.json`, JSON.stringify({
        version: 1,
        book: { id: e.bookId, contentHash: e.fingerprint, path, format: 'pdf', title: e.summary?.title ?? null, author: null, lastLocation: null, addedAt: OLD, openedAt: null, zoom: null, progress: null },
        annotations: [],
        thoughts: [],
      }));
      if (!e.missing) app.vault.addBinary(path, pdfBytes(path));
    }
    a.files.set(`${ROOT}/index.json`, JSON.stringify({ version: 1, entries: index }));
    for (const [path, text] of Object.entries(files)) {
      a.folders.add(path.slice(0, path.lastIndexOf('/')));
      a.files.set(path, text);
    }
    plugin = new BooksPlugin(app, manifest);
    plugin.savedData = saved;
    plugin.coverDelayMs = 5;
    await plugin.onload();
    await plugin.ready;
    plugin.shelf.delayMs = 0;
    return plugin;
  }
  const alpha = { bookId: 'a', fingerprint: '1:a', missing: false, summary: summary({ title: 'Alpha' }) };

  it('a saved choice is taken as the books load; this device’s index follows it', async () => {
    const p = await setup({ 'Books/a.pdf': { ...alpha, cover: { kind: 'tile' } } }, { [`${COVERS}/a.json`]: record('a', { kind: 'vault', path: 'Art/a.png' }) });
    await waitFor(() => expect(p.store.entryOf('a')?.cover).toEqual({ kind: 'vault', path: 'Art/a.png' }));
  });

  it('another device’s choice arriving (a changed record) shows on the open shelf', async () => {
    const p = await setup({ 'Books/a.pdf': alpha });
    const png = app.vault.addBinary('Art/front.png', new ArrayBuffer(3));
    await p.openShelf();
    const img = () => screen.getByText('Alpha').closest('.shelf-card')!.querySelector('img');
    await screen.findByText('Alpha');
    // Obsidian Sync writes the record; the vault tells of it.
    await app.vault.createFolder(COVERS);
    await app.vault.create(`${COVERS}/a.json`, record('a', { kind: 'vault', path: png.path }));
    await waitFor(() => expect(p.store.entryOf('a')?.cover).toEqual({ kind: 'vault', path: 'Art/front.png' }));
    await waitFor(() => expect(img()?.getAttribute('src')).toBe('app://local/Art/front.png?0'));
    // Changed again: back to automatic.
    await app.vault.modify(app.vault.getFileByPath(`${COVERS}/a.json`) as TFile, record('a', null));
    await waitFor(() => expect(p.store.entryOf('a')?.cover).toBeUndefined());
  });

  it('a pasted picture that comes after its choice: automatic meanwhile, the picture once it is there', async () => {
    const p = await setup({ 'Books/a.pdf': alpha }, { [`${COVERS}/a.json`]: record('a', { kind: 'pasted', ext: 'png', at: OLD }) });
    await waitFor(() => expect(p.store.entryOf('a')?.cover).toMatchObject({ kind: 'pasted', ext: 'png' }));
    await p.openShelf();
    const img = () => screen.getByText('Alpha').closest('.shelf-card')!.querySelector('img');
    await screen.findByText('Alpha');
    expect(img()).toBeNull();
    await app.vault.createBinary(`${COVERS}/a-custom.png`, new ArrayBuffer(4));
    await waitFor(() => expect(img()?.getAttribute('src')).toContain('Marknest%20data/covers/a-custom.png'));
  });

  it('a book this device sees later takes its saved choice then', async () => {
    const p = await setup({}, { [`${COVERS}/w.json`]: record('w', { kind: 'tile' }) });
    const file = app.vault.addBinary('Books/Walden.pdf', pdfBytes('walden'));
    const book = await p.host.openBook(file, pdfBytes('walden'));
    // A record for this book's id, made on another device.
    await app.vault.adapter.mkdir(COVERS);
    await app.vault.create(`${COVERS}/${book.id}.json`, record(book.id, { kind: 'tile' }));
    await waitFor(() => expect(p.store.entryOf(book.id)?.cover).toEqual({ kind: 'tile' }));
  });

  it('a moved image’s new path is saved for the other devices', async () => {
    const p = await setup({ 'Books/a.pdf': { ...alpha, cover: { kind: 'vault', path: 'Art/front.png' } } });
    const png = app.vault.addBinary('Art/front.png', new ArrayBuffer(3));
    await app.vault.rename(png, 'Pictures/front.png');
    await waitFor(() => expect(p.store.entryOf('a')?.cover).toEqual({ kind: 'vault', path: 'Pictures/front.png' }));
    expect(parseRecord(app.vault.adapter.files.get(`${COVERS}/a.json`) as string, 'a')).toEqual({ kind: 'vault', path: 'Pictures/front.png' });
  });

  it('the ribbon button and the command are there only while the books are on; the shelf closes when they go off', async () => {
    const p = await setup({ 'Books/a.pdf': alpha });
    const ribbon = p.ribbonIcons.find((r) => r.title === 'Open Marknest shelf')!;
    expect(ribbon.icon).toBe('library');
    expect(ribbon.el.style.display).toBe('');
    ribbon.el.click();
    await waitFor(() => expect(app.workspace.getLeavesOfType(SHELF_VIEW_TYPE)).toHaveLength(1));
    await p.setBooks(false);
    expect(app.workspace.getLeavesOfType(SHELF_VIEW_TYPE)).toHaveLength(0);
    expect(ribbon.el.style.display).toBe('none');
    expect(p.command('open-shelf').checkCallback!(true)).toBe(false);
    await p.shelf.open();
    expect(Notice.messages.at(-1)).toMatch(/books are off/);
    expect(app.workspace.getLeavesOfType(SHELF_VIEW_TYPE)).toHaveLength(0);
    await p.setBooks(true);
    await p.ready;
    expect(ribbon.el.style.display).toBe('');
    expect(p.command('open-shelf').checkCallback!(true)).toBe(true);
  });

  it('with the books off from the start: no ribbon button, no command', async () => {
    await setup({}, {}, { booksEnabled: false });
    expect(plugin!.command('open-shelf').checkCallback!(true)).toBe(false);
    expect(plugin!.ribbonIcons.find((r) => r.title === 'Open Marknest shelf')!.el.style.display).toBe('none');
  });

  it('moving the data folder copies the chosen covers, pasted pictures and Inbox marks beside the books', async () => {
    const p = await setup({ 'Books/a.pdf': alpha }, { [`${COVERS}/a.json`]: record('a', { kind: 'tile' }), [`${COVERS}/a-custom.png`]: 'png', 'Marknest data/hub/a.json': 'marks' });
    await p.books.moveTo('Marknest data', 'Elsewhere/data');
    expect(app.vault.adapter.files.get('Elsewhere/data/covers/a.json')).toBe(record('a', { kind: 'tile' }));
    expect(app.vault.adapter.files.get('Elsewhere/data/covers/a-custom.png')).toBe('png');
    expect(app.vault.adapter.files.get('Elsewhere/data/hub/a.json')).toBe('marks');
    // The folder they came from is left as it was.
    expect(app.vault.adapter.files.has(`${COVERS}/a.json`)).toBe(true);
    await p.covers.choose('a', { kind: 'page' });
    expect(parseRecord(app.vault.adapter.files.get('Elsewhere/data/covers/a.json') as string, 'a')).toEqual({ kind: 'page' });
  });
});
