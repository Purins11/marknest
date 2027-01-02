/**
 * Every name Marknest puts somewhere shared: in the workspace, in links, in CSS, in notes, in data.json and in
 * the vault. Names in use and names reserved for the book features (PDF and EPUB, adapted from Readside) are
 * both here, so that a name, once chosen, stays the same. A renamed view type leaves open tabs empty, a
 * renamed setting forgets what was set, a renamed property or callout leaves old notes behind.
 *
 * None of them may be one of Readside's (READSIDE_NAMES, test/names.test.ts): both plugins can be installed
 * at once, and while they are, each must leave the other's tabs, links, styles and notes alone.
 * See docs/INTEGRATION.md.
 */

/** The plugin id: Obsidian puts it before every command id and names the plugin's folder with it. */
export const PLUGIN_ID = 'marknest';

/** View types (saved in workspace.json). */
export const VIEW = {
  notebook: 'marknest-notebook',
  reader: 'marknest-reader',
  shelf: 'marknest-shelf',
} as const;

/** Command ids (Obsidian shows them as `marknest:<id>`). */
export const COMMAND = {
  openNotebook: 'open-notebook',
  /** The same command in a book: a thought at the reading line. */
  newThought: 'new-thought',
  repairGitConflicts: 'repair-git-conflicts',
  // The book features.
  openShelf: 'open-shelf',
  openCurrentFile: 'open-current-file',
  importReadside: 'import-readside',
  bookFind: 'book-find',
  bookContents: 'book-contents',
  bookZoomIn: 'book-zoom-in',
  bookZoomOut: 'book-zoom-out',
  bookZoomFit: 'book-zoom-fit',
  bookNextPage: 'book-next-page',
  bookPreviousPage: 'book-previous-page',
  bookFocus: 'book-focus',
  /** Practice mode on a PDF's text boxes, and its Show all and Hide all. */
  bookPractice: 'book-practice',
  bookShowAnswers: 'book-show-answers',
  bookHideAnswers: 'book-hide-answers',
  /** Cover mode: each drag on a PDF page draws a cover, hidden in practice mode. */
  bookCover: 'book-cover',
} as const;

/** The action of Marknest's links, `obsidian://marknest?…` (to a place in a book). */
export const PROTOCOL_ACTION = 'marknest';

/**
 * CSS. Every class, custom property and keyframes name starts with `mn-`, and every rule in styles.css
 * names one (or the notes' class): nothing outside Marknest's own elements and notes is restyled.
 */
export const CSS = {
  prefix: 'mn-',
  /** The class on the book reader's root, under which the adapted Readside styles are scoped. */
  bookScope: 'mn-app',
  /** On the book reader view's own `.view-content`: there styles.css keeps a phone's keyboard from taking the reader's height. */
  readerView: 'mn-reader-view',
  /** Book notes carry `cssclasses: [marknest]`; their colours are in styles.css, no snippet. */
  noteClass: 'marknest',
} as const;

/** The callouts of book notes, as `[!mn-thought]`, `[!mn-thought|text]`, `[!mn-note]`. */
export const CALLOUT = {
  thought: 'mn-thought',
  note: 'mn-note',
} as const;

/** The properties of a book note (its book, and how far it is read). */
export const PROPERTY = {
  book: 'marknest-book',
  progress: 'marknest-progress',
} as const;

/**
 * The settings of the book features (data.json). Names that a version without them keeps
 * (settings.ts otherSettings), so none may mention a key, token, secret, password or credential.
 */
export const BOOK_SETTING = {
  /** Off: nothing of the books runs, and Marknest doesn't take opening PDFs or EPUBs. */
  enabled: 'booksEnabled',
  /** The vault folder of the books' data (one JSON file a book, as Readside keeps them). */
  dataFolder: 'bookDataFolder',
  /** On: PDFs open in Marknest (unless another plugin opens them). Off, the default: through "Open in Marknest". */
  openPdfs: 'openPdfsInMarknest',
  /** On: a PDF box just drawn goes to the clipboard as a picture at once. Off, the default. */
  copyBoxImage: 'copyBoxImageOnDraw',
  /** On, the default: each book's highlights and thoughts are written to its book note, a Markdown file. */
  notesEnabled: 'bookNotesEnabled',
  /** The vault folder of the book notes. */
  notesFolder: 'bookNotesFolder',
  /** The vault folder of the PDF boxes' pictures; empty, the default: `Marknest images` in the book notes folder. */
  picturesFolder: 'boxImagesFolder',
} as const;

/**
 * Where the books go by default; both can be changed in the settings. Ordinary vault folders
 * (not in the config folder, no dot), so git and Sync carry them; neither inside the other.
 */
export const BOOK_FOLDER = {
  data: 'Marknest data',
  notes: 'Marknest',
  /** Inside the book notes folder: the pictures of PDF boxes, one folder per note. */
  pictures: 'Marknest images',
} as const;

/**
 * What the book reader keeps in localStorage, per device: whether the notebook and the contents are open and
 * how wide, focus mode, and the first-thought hint once dismissed.
 */
export const STORAGE = {
  focus: 'marknest.books.focus',
  notebookOpen: 'marknest.books.notebook.open',
  notebookWidth: 'marknest.books.notebook.width',
  contentsOpen: 'marknest.books.contents.open',
  contentsWidth: 'marknest.books.contents.width',
  hintDismissed: 'marknest.books.hint.firstThought.dismissed',
  /** The box pictures this device made, in Obsidian's storage for the vault (App.saveLocalStorage). */
  boxPictures: 'marknest.books.boxPictures',
  /** The text size last chosen on a text box: the next new box gets it. */
  textBoxSize: 'marknest.books.textBox.size',
} as const;

/** The window key that hands the book reader over to the next build when the plugin updates. */
export const UNLOADING_KEY = '__marknest-unloading';

/** The block at the end of a note that holds its highlights and thoughts (store/format.ts writes it). */
export const BLOCK_MARK = '%% marknest v1';
