// @vitest-environment node
// (esbuild refuses to run under jsdom: its Uint8Array checks fail across realms.)
// What the build makes (scripts/buildOptions.mjs): main.js, and the book reader bundled on its own until the
// plugin opens books. Follows the Readside fork's obsidian/test/bundle.test.ts at commit 51f9634
// (Readside: https://github.com/bilskyi/obsidian-readside). Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
import esbuild from 'esbuild';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  EXTERNALS,
  NO_SCRIPT_TEXT,
  READSIDE_NOTICE,
  bookStyles,
  buildOptions,
  createsScriptElement,
  requiredModules,
  usesLookbehind,
  // @ts-expect-error plain .mjs build helper without types
} from '../scripts/buildOptions.mjs';

const out = mkdtempSync(join(tmpdir(), 'marknest-bundle-'));
afterAll(() => rmSync(out, { recursive: true, force: true }));

/** A selector list split at its top-level commas (not those inside :where(…), :is(…)…). */
function splitList(list: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < list.length; i++) {
    if (list[i] === '(') depth++;
    else if (list[i] === ')') depth--;
    else if (list[i] === ',' && depth === 0) {
      out.push(list.slice(start, i).trim());
      start = i + 1;
    }
  }
  return [...out, list.slice(start).trim()];
}

/** Every selector of a stylesheet outside @keyframes (comments gone). */
function selectors(css: string): string[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/@(-webkit-)?keyframes[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '');
  return [...text.matchAll(/([^{};]+)\{/g)].map((m) => m[1].trim()).filter((p) => p && !p.startsWith('@')).flatMap(splitList);
}

async function build(entry: string, name: string): Promise<{ js: string; css: string }> {
  const outfile = join(out, name, 'main.js');
  await esbuild.build({ ...buildOptions({ production: true, entry, outfile }), logLevel: 'silent' });
  return { js: readFileSync(outfile, 'utf8'), css: (() => { try { return readFileSync(join(out, name, 'main.css'), 'utf8'); } catch { return ''; } })() };
}

describe('main.js', () => {
  it('names Readside’s copyright, creates no script element, and has no lookbehind', async () => {
    const { js } = await build(join(__dirname, '..', 'src', 'main.ts'), 'main');
    expect(js.startsWith(`/*! ${READSIDE_NOTICE} */`)).toBe(true);
    expect(createsScriptElement(js)).toBe(false);
    expect(usesLookbehind(js)).toBe(false);
    for (const m of requiredModules(js)) expect(EXTERNALS, m).toContain(m);
  }, 60_000);
});

describe('the book reader, bundled', () => {
  const reader = build(join(__dirname, 'books', 'readerEntry.ts'), 'reader');

  it('bundles without pdf.js of its own, creates no script element, has no lookbehind', async () => {
    const { js } = await reader;
    expect(createsScriptElement(js)).toBe(false);
    expect(js).toContain(NO_SCRIPT_TEXT);
    expect(usesLookbehind(js)).toBe(false);
    expect(js).not.toMatch(/pdfjs-dist|pdf\.worker/);
  }, 60_000);

  it('requires only what Obsidian provides; the rest (React, CodeMirror’s Markdown…) is in the bundle', async () => {
    const { js } = await reader;
    const required = requiredModules(js);
    for (const m of required) expect(EXTERNALS, m).toContain(m);
    expect(required).not.toContain('@codemirror/lang-markdown');
    expect(required).not.toContain('react');
  }, 60_000);

  it('styles only inside .mn-app, with Marknest’s keyframes, and nothing of Readside’s scope', async () => {
    const { css } = await reader;
    expect(css.length).toBeGreaterThan(10_000);
    const styles: string = await bookStyles(css);
    expect(styles.startsWith(`/* ${READSIDE_NOTICE} */`)).toBe(true);
    expect(styles).not.toMatch(/margin-app|@keyframes\s+margin-|container:\s*margin-/);
    for (const k of styles.matchAll(/@(?:-webkit-)?keyframes\s+([\w-]+)/g)) expect(k[1]).toMatch(/^mn-/);
    const all = selectors(styles);
    expect(all.length).toBeGreaterThan(300);
    for (const s of all) expect(s, s).toMatch(/\.mn-app(?![\w-])/);
  }, 60_000);

  it('is in the plugin’s stylesheet, every rule of it: the frame’s, the view’s, the PDF pages’ and the EPUB pages’', async () => {
    const [{ css }, plugin] = await Promise.all([reader, build(join(__dirname, '..', 'src', 'main.ts'), 'plugin')]);
    const have = selectors(plugin.css);
    expect(have).toContain('.pdf-page .hl-layer');
    expect(have.some((s) => /\.epub-scroller/.test(s))).toBe(true);
    for (const s of selectors(css)) expect(have, s).toContain(s);
  }, 60_000);

  it('detects a script element however it is quoted, and a lookbehind', () => {
    expect(createsScriptElement('d.createElement("script")')).toBe(true);
    expect(createsScriptElement("d.createElement('script')")).toBe(true);
    expect(createsScriptElement('d.createElement("div")')).toBe(false);
    expect(usesLookbehind('/(?<=a)b/')).toBe(true);
    expect(usesLookbehind('/(?<name>a)/')).toBe(false);
  });
});
