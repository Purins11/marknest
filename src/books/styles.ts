// The book reader's stylesheets that no component imports itself (Readside's plugin imports them in its main.ts):
// the reader's frame and the PDF pages. esbuild bundles them, and the build scopes them under .mn-app
// (esbuild.config.mjs). The EPUB pages' stylesheet joins with the EPUB reader.
import './App.css';
import './renderers/pdf/pdf.css';
