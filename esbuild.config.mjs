// Bundles the plugin: src/main.ts → dist/{main.js, styles.css, manifest.json}.
//   node esbuild.config.mjs production   minified build, checked (below)
//   node esbuild.config.mjs --watch      dev build on every change
// The options are in scripts/buildOptions.mjs (the bundle test builds with them too). styles.css is Marknest's
// src/styles.css, then the book reader's stylesheets (imported by its code, bundled by esbuild as main.css),
// scoped under .mn-app as Readside's plugin build scopes them (src/books/css/scope.ts).
import esbuild from 'esbuild';
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { bookStyles, buildOptions, createsScriptElement, usesLookbehind } from './scripts/buildOptions.mjs';

const production = process.argv.includes('production');
const watch = process.argv.includes('--watch');

async function finish() {
  const own = await readFile('src/styles.css', 'utf8');
  const bundled = await readFile('dist/main.css', 'utf8').catch(() => '');
  const books = await bookStyles(bundled);
  await writeFile('dist/styles.css', books ? `${own}\n${books}` : own);
  await rm('dist/main.css', { force: true });
  await copyFile('manifest.json', 'dist/manifest.json');
}

const options = buildOptions({ production });
await mkdir('dist', { recursive: true });
if (watch) {
  const ctx = await esbuild.context({
    ...options,
    plugins: [...options.plugins, { name: 'finish', setup: (b) => b.onEnd(async (r) => { if (!r.errors.length) await finish(); }) }],
  });
  await ctx.watch();
} else {
  await esbuild.build(options);
  await finish();
  const js = await readFile('dist/main.js', 'utf8');
  // Obsidian's plugin review rejects runtime script injection.
  if (production && createsScriptElement(js)) {
    console.error("marknest: main.js contains createElement('script')");
    process.exit(1);
  }
  // Obsidian on older iPhones and iPads (iOS < 16.4) can't parse a lookbehind: nothing would load.
  if (production && usesLookbehind(js)) {
    console.error('marknest: main.js contains a regex lookbehind; use src/books/lib/notAfter.ts');
    process.exit(1);
  }
}
