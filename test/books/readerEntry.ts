// The book reader on its own, as the plugin will bundle it (test/bundle.test.ts builds this): its view, the
// backend it reads and writes through, the open dialog, the view commands and its stylesheets.
export * from '../../src/books/view/MarginView';
export * from '../../src/books/backend/vaultBackend';
export * from '../../src/books/open';
export * from '../../src/books/commands';
import '../../src/books/styles';
