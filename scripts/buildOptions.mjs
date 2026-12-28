// The plugin's esbuild options, shared by esbuild.config.mjs and the bundle test (test/bundle.test.ts), so
// the test checks the bundle the build makes. The externals, the guards and the checks are adapted from
// Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork at commit 51f9634:
// obsidian/scripts/buildOptions.mjs. Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: Marknest's paths and names; no offline translation (its worker and the MPL-2.0 glue).
import { readFile } from 'node:fs/promises';
import { builtinModules } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scopeCss } from '../src/books/css/scope.ts';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** What Obsidian provides at run time: never bundled. Anything else (React, @codemirror/lang-markdown…) is. */
export const EXTERNALS = [
  'obsidian',
  'electron',
  '@codemirror/autocomplete',
  '@codemirror/collab',
  '@codemirror/commands',
  '@codemirror/language',
  '@codemirror/lint',
  '@codemirror/search',
  '@codemirror/state',
  '@codemirror/view',
  '@lezer/common',
  '@lezer/highlight',
  '@lezer/lr',
  ...builtinModules,
  ...builtinModules.map((m) => `node:${m}`),
];

/** The notice main.js and styles.css carry: Readside's code and styles are in them. */
export const READSIDE_NOTICE =
  'Marknest includes code and styles adapted from Readside (https://github.com/bilskyi/obsidian-readside). ' +
  'Copyright (c) 2026 bilskyi. MIT License.';

/** Keeps desktop-only code and a pdf.js of its own out of the plugin: Obsidian's loadPdfJs() is used. */
const guards = {
  name: 'marknest-guards',
  setup(build) {
    build.onResolve({ filter: /^@tauri-apps\// }, (args) => ({
      errors: [{ text: `desktop-only module ${args.path} imported by ${args.importer}` }],
    }));
    build.onResolve({ filter: /^pdfjs-dist(\/|$)/ }, (args) => ({
      errors: [{ text: `pdfjs-dist imported by ${args.importer}: the plugin uses Obsidian's loadPdfJs()` }],
    }));
  },
};

/**
 * React DOM can create <script> elements (for a <script> in JSX, which Marknest never renders); Obsidian's
 * plugin review rejects any code that does, so those paths throw instead.
 */
const SCRIPT_ELEMENT = /\.createElement\(\s*(["'])script\1\s*\)/g;
export const NO_SCRIPT_TEXT = 'Marknest: script elements are disabled';
const noScriptElements = {
  name: 'marknest-no-script-elements',
  setup(build) {
    build.onLoad({ filter: /[\\/]react-dom[\\/]cjs[\\/].*\.js$/ }, async (args) => {
      const { readFile } = await import('node:fs/promises');
      const src = await readFile(args.path, 'utf8');
      return {
        contents: src.replace(SCRIPT_ELEMENT, `.createElement((() => { throw new Error(${JSON.stringify(NO_SCRIPT_TEXT)}); })())`),
        loader: 'js',
      };
    });
  },
};

/** True when bundled code has a regex lookbehind, which iOS WebKit before 16.4 can't parse (the whole file fails). */
export function usesLookbehind(js) {
  return /\(\?<[=!]/.test(js);
}

/** True when bundled code creates a <script> element. */
export function createsScriptElement(js) {
  return /createElement\(\s*(["'`])script\1\s*\)/.test(js);
}

/** The modules a CommonJS bundle requires at run time. */
export function requiredModules(js) {
  return [...new Set([...js.matchAll(/\brequire\((["'])([^"']+)\1\)/g)].map((m) => m[2]))].sort();
}

/** The book reader's styles from esbuild's bundled CSS: reset first, then them scoped, bridge last (theme tokens win). */
export async function bookStyles(bundled) {
  if (!bundled.trim()) return '';
  const reset = await readFile(join(repo, 'src', 'books', 'css', 'reset.css'), 'utf8');
  const bridge = await readFile(join(repo, 'src', 'books', 'css', 'bridge.css'), 'utf8');
  return `/* ${READSIDE_NOTICE} */\n${reset}\n${scopeCss(bundled)}\n${bridge}`;
}

export function buildOptions({ production, entry = join(repo, 'src', 'main.ts'), outfile = join(repo, 'dist', 'main.js') }) {
  return {
    absWorkingDir: repo,
    entryPoints: [entry],
    outfile,
    bundle: true,
    format: 'cjs',
    platform: 'browser',
    target: ['es2022', 'chrome120'],
    external: EXTERNALS,
    jsx: 'automatic',
    loader: { '.svg': 'dataurl', '.png': 'dataurl', '.gif': 'dataurl' },
    define: {
      'process.env.NODE_ENV': JSON.stringify(production ? 'production' : 'development'),
      'import.meta.env.DEV': JSON.stringify(!production),
    },
    banner: { js: `/*! ${READSIDE_NOTICE} */` },
    minify: production,
    sourcemap: production ? false : 'inline',
    legalComments: 'inline',
    treeShaking: true,
    logLevel: 'info',
    plugins: [guards, noScriptElements],
  };
}
