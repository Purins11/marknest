// What the build gives the book reader's code (scripts/buildOptions.mjs): stylesheets imported for their
// rules, bundled into styles.css; and import.meta.env.DEV, true in a development build. The Readside fork had
// these from Vite's client types.
declare module '*.css';

interface ImportMetaEnv {
  readonly DEV: boolean;
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}
