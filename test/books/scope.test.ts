// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: obsidian/test/scope.test.ts.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: Marknest’s scope class (.mn-app), keyframes prefix (mn-) and the book reader’s stylesheets (src/books, but not its css/ folder, which is scoped already).
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { listSelectors, scopeCss } from '../../src/books/css/scope';

const squash = (s: string) => s.replace(/\s+/g, ' ').trim();
const scoped = (css: string) => squash(scopeCss(css));

describe('scopeCss', () => {
  it(':root becomes .mn-app', () => {
    expect(scoped(':root { --window: #fff; }')).toBe('.mn-app { --window: #fff; }');
  });

  it('the dark color-scheme media goes; its :root becomes .theme-dark .mn-app and its rules follow', () => {
    expect(scoped('@media (prefers-color-scheme: dark) { :root { --window: #000; } .x { color: red; } }')).toBe(
      '.theme-dark .mn-app { --window: #000; } .theme-dark .mn-app .x { color: red; }',
    );
  });

  it('html, body and #root rules are dropped; a mixed list keeps the rest; * is scoped', () => {
    expect(
      scoped('html, body, #root { height: 100%; } body { overflow: hidden; } * { box-sizing: border-box; } html, .x { color: red; }'),
    ).toBe('.mn-app * { box-sizing: border-box; } .mn-app .x { color: red; }');
  });

  it('prefixes every selector, element and class alike, without splitting :where() lists', () => {
    expect(scoped('button, .popover:hover, :where(a, b) .c { color: red; }')).toBe(
      '.mn-app button, .mn-app .popover:hover, .mn-app :where(a, b) .c { color: red; }',
    );
  });

  it('other @media and @supports keep their wrapper and scope their rules', () => {
    expect(
      scoped('@media (prefers-reduced-motion: reduce) { :root { --d: 1ms; } .popover { animation: none; } } @supports (color: AccentColor) { :root { --accent: AccentColor; } }'),
    ).toBe(
      '@media (prefers-reduced-motion: reduce) { .mn-app { --d: 1ms; } .mn-app .popover { animation: none; } } @supports (color: AccentColor) { .mn-app { --accent: AccentColor; } }',
    );
  });

  it('@container keeps its wrapper and scopes its rules like @media, the dark theme inside too', () => {
    expect(scoped('.bar { container: bar / inline-size; } @container bar (max-width: 744px) { .label, :root .x { display: none; } }')).toBe(
      '.mn-app .bar { container: bar / inline-size; } @container bar (max-width: 744px) { .mn-app .label, .mn-app .x { display: none; } }',
    );
    expect(scoped('@media (prefers-color-scheme: dark) { @container bar (max-width: 1px) { .y { color: red; } } }')).toBe(
      '@container bar (max-width: 1px) { .theme-dark .mn-app .y { color: red; } }',
    );
    expect(listSelectors('@container bar (max-width: 1px) { .mn-app .z { color: red; } }')).toEqual(['.mn-app .z']);
  });

  it('renames keyframes and the animations that use them, not look-alike custom properties', () => {
    expect(
      scoped('@keyframes note-in { from { opacity: 0; } to { opacity: 1; } } .n { animation: note-in var(--dur-med) var(--ease-out); --note-in-x: 1; } .m { animation-name: note-in, other; }'),
    ).toBe(
      '@keyframes mn-note-in { from { opacity: 0; } to { opacity: 1; } } .mn-app .n { animation: mn-note-in var(--dur-med) var(--ease-out); --note-in-x: 1; } .mn-app .m { animation-name: mn-note-in, other; }',
    );
  });

  it('comments go; braces inside strings survive', () => {
    expect(scoped('.a::before { content: "}{"; } /* .b { */ .c { color: red; }')).toBe(
      '.mn-app .a::before { content: "}{"; } .mn-app .c { color: red; }',
    );
  });

  it('handles minified input', () => {
    expect(scoped(':root{--a:1}@media (prefers-color-scheme:dark){:root{--a:2}}.b{color:red}')).toBe(
      '.mn-app {--a:1} .theme-dark .mn-app {--a:2} .mn-app .b {color:red}',
    );
  });

  it('leaves selectors that are already scoped alone', () => {
    expect(scoped('.mn-app .x { color: red; }')).toBe('.mn-app .x { color: red; }');
  });

  it('scoping every stylesheet of the book reader leaves nothing outside .mn-app', () => {
    const root = resolve(process.cwd(), 'src/books');
    const css = (readdirSync(root, { recursive: true }) as string[])
      .filter((f) => f.endsWith('.css') && !/^css[\\/]/.test(f))
      .sort()
      .map((f) => readFileSync(join(root, f), 'utf8'))
      .join('\n');
    const out = scopeCss(css);
    const sels = listSelectors(out);
    expect(sels.length).toBeGreaterThan(50);
    for (const s of sels) expect(s).toMatch(/^(\.theme-dark )?\.mn-app(?![\w-])/);
    expect(out).not.toMatch(/:root|prefers-color-scheme/);
    for (const m of out.matchAll(/@(?:-webkit-)?keyframes\s+([^\s{]+)/g)) expect(m[1].startsWith('mn-')).toBe(true);
    for (const s of sels) expect(s).not.toMatch(/^(\.theme-dark )?\.mn-app (html|body|#root)(?![\w-])/);
  });
});
