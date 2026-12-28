import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as names from '../src/names';
import { BLOCK_MARK, BOOK_FOLDER, BOOK_SETTING, CALLOUT, COMMAND, CSS, PLUGIN_ID, PROPERTY, PROTOCOL_ACTION, UNLOADING_KEY, VIEW } from '../src/names';
import { otherSettings, readSettings, settingsData } from '../src/settings';
import { HEADER } from '../src/store/format';

/**
 * Readside's names (bilskyi/obsidian-readside and the fork, at 51f9634): its plugin ids, view types, link
 * actions, CSS scope, snippet and callout names, note properties and tag, folders and window key. Marknest
 * may use none of them, nor start a name the way they start.
 */
const READSIDE_NAMES = [
  'readside',
  'margin-reader',
  'margin-shelf',
  'margin',
  'margin-app',
  'rs-thought',
  'rs-note',
  'margin-book',
  'margin-progress',
  'Readside',
  'Margin',
  '__margin-reader-unloading',
];
const READSIDE_PREFIXES = ['margin-', 'rs-', 'readside-', '__margin'];

/** Every string in the names module. */
function allNames(v: unknown = names): string[] {
  if (typeof v === 'string') return [v];
  if (v && typeof v === 'object') return Object.values(v).flatMap((x) => allNames(x));
  return [];
}

describe('Marknest’s names (src/names.ts)', () => {
  it('none is one of Readside’s, or starts like one', () => {
    for (const n of allNames()) {
      expect(READSIDE_NAMES, n).not.toContain(n);
      for (const p of READSIDE_PREFIXES) expect(n.startsWith(p), `${n} starts with ${p}`).toBe(false);
    }
  });

  it('each says Marknest: view types, the window key and properties by name, CSS and callouts by mn-', () => {
    const manifest = JSON.parse(readFileSync('manifest.json', 'utf8')) as { id: string };
    expect(PLUGIN_ID).toBe(manifest.id);
    expect(PROTOCOL_ACTION).toBe(PLUGIN_ID);
    for (const v of Object.values(VIEW)) expect(v.startsWith(`${PLUGIN_ID}-`), v).toBe(true);
    for (const p of Object.values(PROPERTY)) expect(p.startsWith(`${PLUGIN_ID}-`), p).toBe(true);
    expect(UNLOADING_KEY.startsWith(`__${PLUGIN_ID}`)).toBe(true);
    expect(CSS.bookScope.startsWith(CSS.prefix)).toBe(true);
    expect(CSS.noteClass).toBe(PLUGIN_ID);
    for (const c of Object.values(CALLOUT)) expect(c.startsWith(CSS.prefix), c).toBe(true);
  });

  it('the names in use come from here: the notebook view, the commands and the note block', () => {
    // (Read as text: the notebook view needs Obsidian's ItemView, which the tests' stand-in lacks.)
    expect(readFileSync('src/notebook/view.tsx', 'utf8')).toContain('export const NOTEBOOK_VIEW = VIEW.notebook;');
    expect(readFileSync('src/main.ts', 'utf8')).not.toMatch(/\bid:\s*['"`]/);
    expect(HEADER.startsWith(`${BLOCK_MARK} `)).toBe(true);
  });

  it('command ids are all different', () => {
    const ids = Object.values(COMMAND);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('the book settings come back from data.json as they went in, and are none of the note settings', () => {
    const raw = { [BOOK_SETTING.enabled]: true, [BOOK_SETTING.dataFolder]: 'Books/data', [BOOK_SETTING.notesFolder]: 'Books/notes' };
    const back = settingsData(readSettings(raw, 'en'), otherSettings(raw));
    for (const [k, v] of Object.entries(raw)) expect(back[k], k).toEqual(v);
    expect(Object.values(BOOK_SETTING)).not.toContain('translateTarget');
    expect(Object.values(BOOK_SETTING)).not.toContain('googleApiKeySecret');
  });

  it('the book folders are ordinary vault folders, neither inside the other', () => {
    const { data, notes } = BOOK_FOLDER;
    for (const f of [data, notes]) {
      expect(f.split('/').some((s) => s.startsWith('.')), f).toBe(false);
      expect(f).not.toMatch(/^\/|\/$|\\/);
    }
    const inside = (a: string, b: string) => a === b || a.startsWith(`${b}/`);
    expect(inside(data, notes) || inside(notes, data)).toBe(false);
  });
});

describe('styles.css restyles only Marknest', () => {
  const css = readFileSync('src/styles.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

  it('every rule names a Marknest class or attribute (mn-) or the notes’ class', () => {
    const unscoped: string[] = [];
    for (const m of css.matchAll(/([^{};]+)\{/g)) {
      const selector = m[1].trim();
      if (selector.startsWith('@') || /^(from|to|\d+(\.\d+)?%)(\s*,\s*(from|to|\d+(\.\d+)?%))*$/.test(selector)) continue;
      for (const s of selector.split(',')) {
        if (!/\.mn-|\[data-mn-|\.marknest\b/.test(s)) unscoped.push(s.trim());
      }
    }
    expect(unscoped).toEqual([]);
  });

  it('its keyframes and custom properties start with mn-', () => {
    const keyframes = [...css.matchAll(/@keyframes\s+([\w-]+)/g)].map((m) => m[1]);
    expect(keyframes.length).toBeGreaterThan(0);
    for (const k of keyframes) expect(k.startsWith(CSS.prefix), k).toBe(true);
    const props = [...css.matchAll(/(?<![\w-])(--[\w-]+)\s*:/g)].map((m) => m[1]);
    expect(props.length).toBeGreaterThan(0);
    for (const p of props) expect(p.startsWith(`--${CSS.prefix}`), p).toBe(true);
  });
});
