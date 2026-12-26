// Bundles the plugin: src/main.ts → dist/{main.js, styles.css, manifest.json}.
//   node esbuild.config.mjs production   minified build
//   node esbuild.config.mjs --watch      dev build on every change
import esbuild from 'esbuild';
import { builtinModules } from 'node:module';
import { copyFile, mkdir } from 'node:fs/promises';

const production = process.argv.includes('production');
const watch = process.argv.includes('--watch');

const options = {
  entryPoints: ['src/main.ts'],
  bundle: true,
  outfile: 'dist/main.js',
  format: 'cjs',
  platform: 'browser',
  target: 'es2022',
  jsx: 'automatic',
  minify: production,
  sourcemap: production ? false : 'inline',
  legalComments: 'inline',
  define: { 'process.env.NODE_ENV': JSON.stringify(production ? 'production' : 'development') },
  external: ['obsidian', 'electron', '@codemirror/*', '@lezer/*', ...builtinModules, ...builtinModules.map((m) => `node:${m}`)],
  logLevel: 'info',
};

async function finish() {
  await copyFile('src/styles.css', 'dist/styles.css');
  await copyFile('manifest.json', 'dist/manifest.json');
}

await mkdir('dist', { recursive: true });
if (watch) {
  const ctx = await esbuild.context({
    ...options,
    plugins: [{ name: 'finish', setup: (b) => b.onEnd(async (r) => { if (!r.errors.length) await finish(); }) }],
  });
  await ctx.watch();
} else {
  await esbuild.build(options);
  await finish();
}
