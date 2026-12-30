// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: obsidian/test/textBox.test.ts.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: import paths, and `as never` where a test gives what the types rule out (Marknest type-checks its tests); a clicked box fits in the shown part of the page; a box's text size.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MemoryAdapter } from 'obsidian';
import { thoughtWord } from '../../src/books/lib/labels';
import { pdfLocation, serializeLocation } from '../../src/books/model/location';
import { isTextBox, MIN_TEXT_BOX, movedBox, patchedTextBox, resizedBox, sameBox, steppedSize, textBoxOf, textBoxSize, textBoxStyle, textParts } from '../../src/books/lib/textBoxes';
import type { Thought } from '../../src/books/model/types';
import { TEXT_BOX_EDGE_PX, TEXT_BOX_LINE_PX, TEXT_BOX_MIN_PX, TEXT_BOX_WIDTH, textBoxFrom } from '../../src/books/renderers/pdf/boxText';
import { VaultBackend } from '../../src/books/backend/vaultBackend';
import { BookStore } from '../../src/books/store/bookStore';
import { mergeBooks } from '../../src/books/store/mergeBook';
import type { BookFile } from '../../src/books/store/types';
import { pluginAdapter, ROOT } from './helpers';

/** Text boxes on PDF pages (fork): where a press places one, and how it is stored. */

const BOX = { x: 0.55, y: 0.1, w: 0.4, h: 0.06 };
const AT = pdfLocation({ page: 2, start: 14, end: 14, y: BOX.y, box: BOX });

describe('where a press in Text mode places a text box', () => {
  const page = { width: 600, height: 800 };
  const none = (fx: number, fy: number) => ({ x: fx, y: fy, w: 0, h: 0 });

  it('a click: TEXT_BOX_WIDTH wide and one line high, its first line on the click', () => {
    const b = textBoxFrom(none(0.2, 0.5), { fx: 0.2, fy: 0.5 }, page, TEXT_BOX_LINE_PX);
    const line = TEXT_BOX_LINE_PX / page.height;
    expect(b.x).toBe(0.2);
    expect(b.w).toBe(TEXT_BOX_WIDTH);
    expect(b.h).toBeCloseTo(line, 4);
    expect(b.y + b.h / 2).toBeCloseTo(0.5, 3);
  });

  it('a drag keeps what it drew; a flat one is one line high and keeps its width', () => {
    expect(textBoxFrom({ x: 0.1, y: 0.2, w: 0.5, h: 0.1 }, { fx: 0.1, fy: 0.2 }, page, TEXT_BOX_LINE_PX)).toEqual({ x: 0.1, y: 0.2, w: 0.5, h: 0.1 });
    const flat = textBoxFrom({ x: 0.1, y: 0.4, w: 0.5, h: 0.002 }, { fx: 0.1, fy: 0.4 }, page, TEXT_BOX_LINE_PX);
    expect(flat.w).toBe(0.5);
    expect(flat.x).toBe(0.1);
    expect(flat.h).toBeCloseTo(TEXT_BOX_LINE_PX / page.height, 4);
  });

  it('stays inside the page: a click near the right edge narrows the box, then moves it in', () => {
    const edge = 1 - TEXT_BOX_EDGE_PX / page.width;
    const near = textBoxFrom(none(0.7, 0.5), { fx: 0.7, fy: 0.5 }, page, TEXT_BOX_LINE_PX);
    expect(near.x).toBe(0.7);
    expect(near.x + near.w).toBeCloseTo(edge, 3);
    const right = textBoxFrom(none(0.95, 0.5), { fx: 0.95, fy: 0.5 }, page, TEXT_BOX_LINE_PX);
    expect(right.w).toBeCloseTo(TEXT_BOX_MIN_PX / page.width, 3);
    expect(right.x + right.w).toBeCloseTo(edge, 3);
    const bottom = textBoxFrom(none(0.3, 1), { fx: 0.3, fy: 1 }, page, TEXT_BOX_LINE_PX);
    expect(bottom.y + bottom.h).toBeLessThanOrEqual(1);
    const top = textBoxFrom(none(0.3, 0), { fx: 0.3, fy: 0 }, page, TEXT_BOX_LINE_PX);
    expect(top.y).toBe(0);
  });

  it('a zoomed page: the box ends before the right edge of what is shown, and is never too narrow', () => {
    const big = { width: 3000, height: 4000 };
    const view = { left: 0.3, right: 0.5 };
    const edge = 0.5 - TEXT_BOX_EDGE_PX / big.width;
    const b = textBoxFrom(none(0.35, 0.5), { fx: 0.35, fy: 0.5 }, big, TEXT_BOX_LINE_PX * 5, view);
    expect(b.x).toBe(0.35);
    expect(b.x + b.w).toBeCloseTo(edge, 3);
    // At the shown edge: TEXT_BOX_MIN_PX wide, moved left just enough.
    const atEdge = textBoxFrom(none(0.499, 0.5), { fx: 0.499, fy: 0.5 }, big, TEXT_BOX_LINE_PX * 5, view);
    expect(atEdge.w * big.width).toBeCloseTo(TEXT_BOX_MIN_PX, 0);
    expect(atEdge.x + atEdge.w).toBeCloseTo(edge, 3);
    // Room enough: TEXT_BOX_WIDTH as without a view.
    const wideView = textBoxFrom(none(0.1, 0.5), { fx: 0.1, fy: 0.5 }, big, TEXT_BOX_LINE_PX * 5, { left: 0, right: 0.9 });
    expect(wideView.w).toBe(TEXT_BOX_WIDTH);
    // A drag keeps what it drew, past the shown part too.
    expect(textBoxFrom({ x: 0.4, y: 0.2, w: 0.4, h: 0.1 }, { fx: 0.4, fy: 0.2 }, big, TEXT_BOX_LINE_PX * 5, view)).toEqual({ x: 0.4, y: 0.2, w: 0.4, h: 0.1 });
  });

  it('a narrow page (a phone): the box keeps TEXT_BOX_WIDTH and moves in, as it never could be wider', () => {
    const phone = { width: 340, height: 440 };
    const b = textBoxFrom(none(0.9, 0.5), { fx: 0.9, fy: 0.5 }, phone, TEXT_BOX_LINE_PX);
    expect(b.w).toBe(TEXT_BOX_WIDTH);
    expect(b.x + b.w).toBeCloseTo(1 - TEXT_BOX_EDGE_PX / phone.width, 3);
  });

  it('a line follows the zoom: at 200 % the same click is the same height on the page', () => {
    const at100 = textBoxFrom(none(0.2, 0.5), { fx: 0.2, fy: 0.5 }, page, TEXT_BOX_LINE_PX);
    const at200 = textBoxFrom(none(0.2, 0.5), { fx: 0.2, fy: 0.5 }, { width: 1200, height: 1600 }, TEXT_BOX_LINE_PX * 2);
    expect(at200).toEqual(at100);
  });
});

describe('which thoughts are text boxes', () => {
  const thought = (extra: Partial<Thought> & Record<string, unknown> = {}) => ({ anchorId: null, location: serializeLocation(AT), ...extra });

  it('a thought marked as one, on no highlight, at a pdf place with a box', () => {
    expect(textBoxOf(thought({ textBox: { color: 'blue' } }))).toEqual({ page: 2, box: BOX, color: 'blue', clear: false, size: 'medium' });
    expect(textBoxOf(thought({ textBox: { color: 'blue', background: 'none' } }))?.clear).toBe(true);
    expect(isTextBox(thought({ textBox: { color: 'blue' } }))).toBe(true);
  });

  it('not without the mark, on a highlight, or at a place without a box (it reads as a thought then)', () => {
    expect(textBoxOf(thought())).toBeNull();
    expect(textBoxOf(thought({ textBox: { color: 'blue' }, anchorId: 'a1' }))).toBeNull();
    expect(textBoxOf(thought({ textBox: { color: 'blue' }, location: serializeLocation(pdfLocation({ page: 2, start: 3, end: 3 })) }))).toBeNull();
    expect(textBoxOf(thought({ textBox: { color: 'blue' }, location: null }))).toBeNull();
    expect(textBoxOf(thought({ textBox: 'yes' as never }))).toBeNull();
    expect(textBoxOf(thought({ textBox: ['blue'] as never }))).toBeNull();
  });

  it('a colour this version does not know shows yellow', () => {
    expect(textBoxStyle({ color: 'orange' })).toEqual({ color: 'yellow' });
    expect(textBoxStyle({})).toEqual({ color: 'yellow' });
    expect(textBoxStyle(null)).toBeNull();
  });

  it('No background (fork): `background: none` is kept; a background this version does not know is the ground', () => {
    expect(textBoxStyle({ color: 'blue', background: 'none' })).toEqual({ color: 'blue', background: 'none' });
    expect(textBoxStyle({ color: 'blue', background: 'dots' })).toEqual({ color: 'blue' });
    expect(textBoxOf(thought({ textBox: { color: 'blue', background: 'dots' as never } }))?.clear).toBe(false);
  });

  it('patchedTextBox changes only what the patch says and keeps the rest of the look (a later version’s too)', () => {
    expect(patchedTextBox({ color: 'green' }, { background: 'none' })).toEqual({ color: 'green', background: 'none' });
    expect(patchedTextBox({ color: 'green', background: 'none' }, { color: 'blue' })).toEqual({ color: 'blue', background: 'none' });
    expect(patchedTextBox({ color: 'blue', background: 'none' }, { background: null })).toEqual({ color: 'blue' });
    expect(patchedTextBox({ color: 'green', frame: 'dashed' }, { background: 'none' })).toEqual({ color: 'green', frame: 'dashed', background: 'none' });
    expect(patchedTextBox({ color: 'orange' }, { background: 'none' })).toEqual({ color: 'orange', background: 'none' });
    expect(patchedTextBox({ color: 'green' }, { color: 'orange' as never })).toEqual({ color: 'green' });
    expect(patchedTextBox('yes', { color: 'pink' })).toEqual({ color: 'pink' });
    expect(patchedTextBox(null, {})).toEqual({ color: 'yellow' });
  });

  it('Marknest: a text size is kept; none, medium or one this version does not know is medium (stored as no size)', () => {
    expect(textBoxOf(thought({ textBox: { color: 'blue', size: 'large' } }))?.size).toBe('large');
    expect(textBoxOf(thought({ textBox: { color: 'blue', size: 'huge' as never } }))?.size).toBe('medium');
    expect(textBoxStyle({ color: 'blue', size: 'xlarge' })).toEqual({ color: 'blue', size: 'xlarge' });
    expect(textBoxStyle({ color: 'blue', size: 'small', background: 'none' })).toEqual({ color: 'blue', background: 'none', size: 'small' });
    expect(textBoxStyle({ color: 'blue', size: 'medium' })).toEqual({ color: 'blue' });
    expect(textBoxStyle({ color: 'blue', size: 3 })).toEqual({ color: 'blue' });
    expect(textBoxSize({ color: 'blue' })).toBe('medium');
    expect(textBoxSize(null)).toBe('medium');
  });

  it('Marknest: a size is changed by its patch only; a colour or the ground keeps it, as a version without sizes does', () => {
    expect(patchedTextBox({ color: 'green' }, { size: 'large' })).toEqual({ color: 'green', size: 'large' });
    expect(patchedTextBox({ color: 'green', size: 'large' }, { size: 'medium' })).toEqual({ color: 'green' });
    expect(patchedTextBox({ color: 'green', size: 'xlarge' }, { color: 'blue' })).toEqual({ color: 'blue', size: 'xlarge' });
    expect(patchedTextBox({ color: 'green', size: 'xlarge' }, { background: 'none' })).toEqual({ color: 'green', size: 'xlarge', background: 'none' });
    // A size a later version stored stays until one is chosen here.
    expect(patchedTextBox({ color: 'green', size: 'huge' }, { color: 'blue' })).toEqual({ color: 'blue', size: 'huge' });
    expect(patchedTextBox({ color: 'green', size: 'huge' }, { size: 'small' })).toEqual({ color: 'green', size: 'small' });
    expect(patchedTextBox({ color: 'green' }, { size: 'huge' as never })).toEqual({ color: 'green' });
  });

  it('Marknest: the sizes step from small to extra large, and no further', () => {
    expect(steppedSize('medium', 1)).toBe('large');
    expect(steppedSize('large', 1)).toBe('xlarge');
    expect(steppedSize('xlarge', 1)).toBeNull();
    expect(steppedSize('medium', -1)).toBe('small');
    expect(steppedSize('small', -1)).toBeNull();
  });

  it('is called Text beside its name; others stay Thought or Translation', () => {
    expect(thoughtWord(thought({ textBox: { color: 'yellow' } }))).toBe('Text');
    expect(thoughtWord(thought())).toBe('Thought');
    expect(thoughtWord(thought({ source: 'translation' }))).toBe('Translation');
  });
});

describe('a text box in the book file', () => {
  let adapter: MemoryAdapter;
  let store: BookStore;
  let backend: VaultBackend;
  let b1: string;
  let clock = 0;
  let ids = 0;
  const now = () => new Date(Date.UTC(2026, 11, 27, 12, 0, 0, clock++));
  const uuid = () => `id-${String(++ids).padStart(3, '0')}`;
  const onDisk = () => JSON.parse(adapter.files.get(`${ROOT}/books/${b1}.json`) as string) as BookFile;

  beforeEach(async () => {
    adapter = pluginAdapter();
    clock = 0;
    ids = 0;
    store = new BookStore(adapter, ROOT, { now, uuid, coalesceMs: 0 });
    await store.load();
    b1 = (await store.openPath('Books/a.pdf', '3:aaa', 'a')).book.id;
    backend = new VaultBackend(store, { readBytes: vi.fn(async () => new ArrayBuffer(4)), confirm: vi.fn(async () => true) });
  });

  it('is an ordinary thought with a textBox field: its place (the box) in location, its text in body', async () => {
    const t = await backend.createThought({ bookId: b1, body: 'ここが要点', location: AT, textBox: { color: 'yellow' } });
    expect(t).toMatchObject({ body: 'ここが要点', anchorId: null, location: serializeLocation(AT), textBox: { color: 'yellow' } });
    await store.flush(b1);
    const [stored] = onDisk().thoughts;
    expect(stored.textBox).toEqual({ color: 'yellow' });
    // What a version without text boxes reads: a thought on page 2 at the box's top, with its text.
    expect(JSON.parse(stored.location!)).toMatchObject({ kind: 'pdf', value: { page: 2, start: 14, end: 14, y: BOX.y } });
    expect(stored.body).toBe('ここが要点');
  });

  it('the field is kept only where it can show: not on a highlight, not at a place without a box', async () => {
    const a = await backend.createAnnotation({ bookId: b1, location: pdfLocation({ page: 1, start: 0, end: 5 }), quote: 'Hello', color: 'green' });
    const onHighlight = await backend.createThought({ bookId: b1, anchorId: a.id, body: 'x', textBox: { color: 'blue' } });
    const noBox = await backend.createThought({ bookId: b1, body: 'y', location: pdfLocation({ page: 1, start: 3, end: 3 }), textBox: { color: 'blue' } });
    const plain = await backend.createThought({ bookId: b1, body: 'z', location: AT });
    for (const t of [onHighlight, noBox, plain]) expect('textBox' in t).toBe(false);
  });

  it('edits, renames and relabels keep it a text box, at its place', async () => {
    const t = await backend.createThought({ bookId: b1, body: 'first', location: AT, textBox: { color: 'pink' } });
    await backend.updateThought(t.id, { body: 'second' });
    await backend.updateThought(t.id, { labelCustom: 'Named' });
    await backend.setThoughtAutoLabels(t.id, null, 'p. 2');
    const [back] = await backend.listThoughts(b1);
    expect(back).toMatchObject({ body: 'second', textBox: { color: 'pink' }, location: serializeLocation(AT) });
    expect(isTextBox(back)).toBe(true);
  });

  it('two devices writing a box each: the merge keeps both', async () => {
    await store.flush(b1);
    const base = onDisk();
    const mine: BookFile = JSON.parse(JSON.stringify(base));
    const theirs: BookFile = JSON.parse(JSON.stringify(base));
    const box = (id: string, body: string, at: string) => ({
      id,
      bookId: b1,
      body,
      anchorId: null,
      location: serializeLocation(AT),
      position: 1,
      createdAt: at,
      updatedAt: at,
      labelSection: null,
      labelSnippet: null,
      labelCustom: null,
      textBox: { color: 'yellow' as const },
    });
    mine.thoughts.push(box('pc-1', 'written on the computer', '2026-12-27T10:00:00.000Z'));
    theirs.thoughts.push(box('phone-1', 'written on the phone', '2026-12-27T10:00:05.000Z'));
    const merged = mergeBooks(mine, theirs);
    expect(merged.thoughts.map((t) => [t.id, t.body, t.textBox])).toEqual([
      ['pc-1', 'written on the computer', { color: 'yellow' }],
      ['phone-1', 'written on the phone', { color: 'yellow' }],
    ]);
    expect(mergeBooks(theirs, mine).thoughts.map((t) => t.id).sort()).toEqual(['pc-1', 'phone-1']);
  });

  it('a thought file written by a version without text boxes (no field) still loads as a plain thought', async () => {
    const t = await backend.createThought({ bookId: b1, body: 'old', location: AT });
    expect(isTextBox(t)).toBe(false);
    expect(thoughtWord(t)).toBe('Thought');
  });
});

describe('moving and resizing a text box', () => {
  const box = { x: 0.5, y: 0.5, w: 0.3, h: 0.1 };

  it('a move keeps its size and stays inside the page', () => {
    expect(movedBox(box, -0.1, 0.2)).toEqual({ x: 0.4, y: 0.7, w: 0.3, h: 0.1 });
    expect(movedBox(box, 1, 1)).toEqual({ x: 0.7, y: 0.9, w: 0.3, h: 0.1 });
    expect(movedBox(box, -1, -1)).toEqual({ x: 0, y: 0, w: 0.3, h: 0.1 });
  });

  it('a resize keeps its top left, never smaller than MIN_TEXT_BOX nor past the page', () => {
    expect(resizedBox(box, 0.1, -0.05)).toEqual({ x: 0.5, y: 0.5, w: 0.4, h: 0.05 });
    expect(resizedBox(box, -1, -1)).toEqual({ x: 0.5, y: 0.5, ...MIN_TEXT_BOX });
    expect(resizedBox(box, 1, 1)).toEqual({ x: 0.5, y: 0.5, w: 0.5, h: 0.5 });
  });

  it('two boxes are the same only when all four sides are', () => {
    expect(sameBox(box, { ...box })).toBe(true);
    expect(sameBox(box, { ...box, h: 0.11 })).toBe(false);
  });
});

describe('recolouring a text box in the book file', () => {
  let store: BookStore;
  let backend: VaultBackend;
  let b1: string;
  let n = 0;

  beforeEach(async () => {
    store = new BookStore(pluginAdapter(), ROOT, { now: () => new Date(Date.UTC(2026, 11, 27, 13, 0, 0, n++)), uuid: () => `c-${++n}`, coalesceMs: 0 });
    await store.load();
    b1 = (await store.openPath('Books/a.pdf', '3:aaa', 'a')).book.id;
    backend = new VaultBackend(store, { readBytes: vi.fn(async () => new ArrayBuffer(4)), confirm: vi.fn(async () => true) });
  });

  it('a colour patch recolours a text box, keeping its text and place; an unknown colour changes nothing', async () => {
    const t = await backend.createThought({ bookId: b1, body: 'box', location: AT, textBox: { color: 'yellow' } });
    expect(await backend.updateThought(t.id, { textBox: { color: 'green' } })).toMatchObject({ body: 'box', location: serializeLocation(AT), textBox: { color: 'green' } });
    expect((await backend.updateThought(t.id, { textBox: { color: 'orange' as never } })).textBox).toEqual({ color: 'green' });
  });

  it('No background (fork): saved on a new box and by a patch; a colour keeps it; null brings the ground back', async () => {
    const t = await backend.createThought({ bookId: b1, body: 'box', location: AT, textBox: { color: 'yellow', background: 'none' } });
    expect(t.textBox).toEqual({ color: 'yellow', background: 'none' });
    expect((await backend.updateThought(t.id, { textBox: { color: 'purple' } })).textBox).toEqual({ color: 'purple', background: 'none' });
    expect((await backend.updateThought(t.id, { textBox: { background: null } })).textBox).toEqual({ color: 'purple' });
    expect((await backend.updateThought(t.id, { textBox: { background: 'none' } })).textBox).toEqual({ color: 'purple', background: 'none' });
    const odd = await backend.createThought({ bookId: b1, body: 'odd', location: AT, textBox: { color: 'blue', background: 'dots' as never } });
    expect(odd.textBox).toEqual({ color: 'blue' });
    // In the book file as it is.
    expect(store.peek(b1)?.thoughts.find((x) => x.id === t.id)?.textBox).toEqual({ color: 'purple', background: 'none' });
  });

  it('a thought that is no text box never becomes one by a patch', async () => {
    const t = await backend.createThought({ bookId: b1, body: 'plain', location: AT });
    expect('textBox' in (await backend.updateThought(t.id, { textBox: { color: 'blue' } }))).toBe(false);
  });

  it('a new place keeps it a text box', async () => {
    const t = await backend.createThought({ bookId: b1, body: 'box', location: AT, textBox: { color: 'pink' } });
    const moved = pdfLocation({ page: 2, start: 30, end: 30, y: 0.3, box: { ...BOX, y: 0.3 } });
    const back = await backend.updateThought(t.id, { location: moved });
    expect(back).toMatchObject({ location: serializeLocation(moved), textBox: { color: 'pink' } });
    expect(textBoxOf(back)?.box).toEqual({ ...BOX, y: 0.3 });
  });
});

describe('formulas in a text box’s text', () => {
  const m = (source: string, display = false, raw = display ? `$$${source}$$` : `$${source}$`) => ({ kind: 'math', source, display, raw });
  const t = (text: string) => ({ kind: 'text', text });

  it('finds $…$ inline and $$…$$ display formulas, keeping the text around them as typed', () => {
    expect(textParts('Energy $E = mc^2$, so.')).toEqual([t('Energy '), m('E = mc^2'), t(', so.')]);
    expect(textParts('Sum:\n$$\n\\sum_k k\n$$\nend')).toEqual([t('Sum:\n'), m('\\sum_k k', true, '$$\n\\sum_k k\n$$'), t('\nend')]);
    expect(textParts('$a$ $b$')).toEqual([m('a'), t(' '), m('b')]);
  });

  it('follows Obsidian’s rules for $: no space inside the edges, no digit after, one line; \\$ is a dollar', () => {
    expect(textParts('$5 and $6')).toEqual([t('$5 and $6')]);
    expect(textParts('costs $ 5 $ each')).toEqual([t('costs $ 5 $ each')]);
    expect(textParts('$x$2')).toEqual([t('$x$2')]);
    expect(textParts('$a\nb$')).toEqual([t('$a\nb$')]);
    expect(textParts('\\$x\\$ and $\\$y$')).toEqual([t('\\$x\\$ and '), m('\\$y')]);
  });

  it('an empty or unclosed formula is text', () => {
    expect(textParts('$$ $$ and $$open')).toEqual([t('$$ $$ and $$open')]);
    expect(textParts('just $ one')).toEqual([t('just $ one')]);
    expect(textParts('')).toEqual([]);
  });
});
