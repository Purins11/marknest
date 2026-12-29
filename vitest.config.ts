import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

// The `obsidian` package is types only: tests get a stand-in. The note features' tests use Marknest's small one;
// the book features' tests (test/books) use the one their Readside tests were written against. Both get what Obsidian
// adds to the DOM for popout windows (test/domPolyfills.ts).
export default defineConfig({
  test: {
    projects: [
      {
        resolve: { alias: [{ find: /^obsidian$/, replacement: here('./test/obsidian-mock.ts') }] },
        test: {
          name: 'notes',
          environment: 'jsdom',
          globals: true,
          include: ['test/**/*.test.ts', 'test/**/*.test.tsx'],
          exclude: ['test/books/**'],
          setupFiles: ['test/domPolyfills.ts'],
        },
      },
      {
        resolve: { alias: [{ find: /^obsidian$/, replacement: here('./test/books/obsidian-mock.ts') }] },
        test: {
          name: 'books',
          environment: 'jsdom',
          globals: true,
          include: ['test/books/**/*.test.ts', 'test/books/**/*.test.tsx'],
          setupFiles: ['test/domPolyfills.ts', 'test/books/setup.ts'],
        },
      },
    ],
  },
});
