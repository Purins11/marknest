// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: obsidian/src/mirror/generate.ts.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: a PDF highlight's part on the next page is in its text (fullQuote); import paths; Marknest's note form (marknest-book and marknest-progress, cssclasses: [marknest], no
// tag, [!mn-note] and [!mn-thought] callouts, obsidian://marknest links) and its notice; a picture without a width (not a PNG).
import { buildNotebook, type NotebookEntry } from '../features/notebook/notebookModel';
import { isImageBox } from '../lib/boxes';
import { fullQuote } from '../lib/quote';
import { isTranslation } from '../lib/labels';
import { sectionPathAt } from '../lib/outline';
import { isTextBox } from '../lib/textBoxes';
import { buildObsidianUrl } from '../links';
import { boxOf, placeName } from '../model/location';
import type { Annotation, Book, Location, OutlineEntry, Thought } from '../model/types';
import { CALLOUT, CSS, PROPERTY } from '../../names';
import { quoteParagraphs } from './paragraphs';

export const NOTE_NOTICE =
  '<!-- Marknest writes this note from the book. Edit highlights and thoughts in Marknest’s reader: edits made here are kept in a copy when it writes the note again. -->';

export interface NoteInput {
  book: Book;
  annotations: Annotation[];
  thoughts: Thought[];
  /** The book's outline, for the section headings; [] when it has none. */
  outline: readonly OutlineEntry[];
  /** The pictures of the book's image boxes (fork), by box id: vault path and the width the note shows (null: its own). */
  boxImages?: ReadonlyMap<string, { path: string; width: number | null }>;
}

/**
 * `![[path|width]]`; a path a wikilink can't hold (`|`, `#`, `^`, `[`, `]`) is a Markdown image instead,
 * its path in angle brackets. Without a width (a file that is not a PNG), the picture's own.
 */
export function imageEmbed(path: string, width: number | null): string {
  const size = width === null ? '' : `|${width}`;
  if (/[|#^[\]]/.test(path)) return `![Box${size}](<${path.replace(/[<>]/g, encodeURIComponent)}>)`;
  return `![[${path}${size}]]`;
}

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();

/** `%%` opens an Obsidian comment (hiding the rest of the note): written `%&#37;`, so no `%%` survives. */
const noComment = (s: string) => s.replace(/%%/g, '%&#37;');

/**
 * Quoted book text (a highlight, an auto-label snippet), kept readable: only what makes Obsidian load,
 * link or hide something is neutralised: `<` (raw HTML) as `&lt;`, `![` (an image embed) as `!\[`, the
 * second `[` of `[[` (a wikilink) as `\[`, and `%%` (a comment) as `%&#37;`. Prose without them comes out
 * unchanged.
 */
export const quoteText = (s: string): string =>
  noComment(s.replace(/</g, '&lt;').replace(/\[\[+/g, (run) => `[${'\\['.repeat(run.length - 1)}`).replace(/!\[/g, '!\\['));

/**
 * Book text (an OPF title, a TOC entry) as literal Markdown text: Markdown's specials are backslash-escaped,
 * `<` becomes `&lt;` and `%%` becomes `%&#37;`, so a title can't embed a remote image, a raw HTML tag, a
 * wikilink, a tag or a comment in the vault. A title without any of them comes out unchanged.
 */
export const mdText = (s: string): string => noComment(s.replace(/[\\[\]!*_#|`]/g, (c) => `\\${c}`).replace(/</g, '&lt;'));
const fileStem = (path: string) => path.slice(path.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '');
const round2 = (n: number) => Math.round(n * 100) / 100;

/** The book's title, else its file name without the extension. */
export const bookTitle = (book: Book): string => book.title?.trim() || fileStem(book.path);

/** A wikilink to the book file; a path with `|`, `#`, `^` or `]]` would break one, so it is the plain path then. */
const bookLink = (path: string) => (/[|#^]|\]\]/.test(path) ? path : `[[${path}]]`);

/** The note's front-matter line naming its book. */
export const bookLine = (path: string): string => `${PROPERTY.book}: ${JSON.stringify(bookLink(path))}`;

/** What a place is called: `p. 42`; an EPUB place by its section (`§ 7`), whatever its stored label says. */
const placeLabel = (location: Location) => mdText(oneLine(location.kind === 'epub' ? placeName(location) : location.label));

/**
 * `[p. 42](obsidian://marknest?…)`: the jump to the place. Marknest's styles show it as an arrow; the page is
 * still there to read.
 */
const pageLink = (path: string, location: Location) => `[${placeLabel(location)}](${buildObsidianUrl(path, location)})`;

/** Every line behind `prefix` (`> `, `> > `); a blank line keeps only the `>`s, so the callout goes on. */
const quoted = (text: string, prefix: string): string[] =>
  text.split(/\r\n?|\n/).map((l) => (l.trim() ? `${prefix}${l}` : prefix.trimEnd()));

/** The reader's own text (a note, a thought body) without its trailing blank lines; '' when there is none. */
const ownText = (s: string | null | undefined) => (s ?? '').replace(/\s+$/, '');

/**
 * A thought as a callout (`[!mn-thought]`), named by its rename or `Thought`; its body is Markdown as the
 * reader wrote it, every line inside the callout, so lists, code, tables, quotes and maths keep their shape
 * and an unclosed code fence can't run past it. `link` (a page thought's) goes in its title. A saved
 * translation is `[!mn-thought|translation] Translation` (its rename after a ` · `), however it was edited;
 * a PDF text box (fork) `[!mn-thought|text] Text`, the same way.
 */
function thoughtCallout(t: Thought, prefix: string, link: string | null): string[] {
  const custom = t.labelCustom?.trim() ? oneLine(t.labelCustom) : '';
  const kind = isTextBox(t) ? 'text' : isTranslation(t) ? 'translation' : null;
  const word = kind === 'text' ? 'Text' : 'Translation';
  const title = kind ? `${word}${custom ? ` · ${custom}` : ''}` : custom || 'Thought';
  const body = ownText(t.body);
  const type = kind ? `${CALLOUT.thought}|${kind}` : CALLOUT.thought;
  return [`${prefix}[!${type}] ${title}${link ? ` ${link}` : ''}`, ...(body ? quoted(body, prefix) : [])];
}

/**
 * A highlight as one callout in its colour (`[!quote|yellow]`), its page link as the title; inside it the
 * quote's paragraphs, then its note (`[!mn-note]`) and its thoughts (`[!mn-thought]`), each nested.
 */
function quoteCallout(book: Book, a: Annotation, location: Location | null, thoughts: readonly Thought[], images: NoteInput['boxImages']): string[] {
  const lines = [`> [!quote|${a.color}]${location ? ` ${pageLink(book.path, location)}` : ''}`];
  if (isImageBox(a)) {
    // A box shown as a picture: its text (a garbled equation, say) is not written at all.
    const image = images?.get(a.id);
    lines.push(image ? `> ${imageEmbed(image.path, image.width)}` : '> *Box: its picture is not made yet.*');
  } else {
    const paragraphs = quoteParagraphs(fullQuote(a), location?.kind ?? book.format, boxOf(location) !== null);
    paragraphs.forEach((p, i) => lines.push(...(i ? ['>'] : []), `> ${quoteText(p)}`));
  }
  const note = ownText(a.note);
  if (note) lines.push('>', `> > [!${CALLOUT.note}] Note`, ...quoted(note, '> > '));
  for (const t of thoughts) lines.push('>', ...thoughtCallout(t, '> > ', null));
  return lines;
}

/** A highlight with the thoughts on it, or a thought on a page (or on nothing: a general one). */
type Item =
  | { kind: 'quote'; annotation: Annotation; location: Location | null; thoughts: Thought[] }
  | { kind: 'thought'; thought: Thought; location: Location | null };

/** One page's items, under the page's own heading (`### p. 4`). */
interface Page {
  label: string;
  items: Item[];
}

/** The notebook's entries as items: each anchored thought goes into its highlight's item. */
function itemsOf(entries: readonly NotebookEntry[]): Item[] {
  const items: Item[] = [];
  for (const e of entries) {
    if (e.kind === 'annotation') items.push({ kind: 'quote', annotation: e.annotation, location: e.location, thoughts: [] });
    else {
      const last = items.at(-1);
      // buildNotebook puts a highlight's thoughts right after it.
      if (e.anchor && last?.kind === 'quote' && last.annotation.id === e.anchor.id) last.thoughts.push(e.thought);
      else items.push({ kind: 'thought', thought: e.thought, location: e.location });
    }
  }
  return items;
}

/**
 * The book's notebook as Markdown (spec §6, fork layout), in the reader's notebook order: general
 * thoughts under "Notes" first, then the placed entries page by page (`### p. 4`), under their outline
 * section (`## …`) when the book has one; entries before the first section come first, without one.
 * "Unanchored" highlights last. Each highlight is one callout holding its note and thoughts; a page's own
 * thoughts follow its highlights, outside them. Pure. The writer (writer.ts) adds the note's mark.
 */
export function generateNote({ book, annotations, thoughts, outline, boxImages }: NoteInput): string {
  const general: Item[] = [];
  const unanchored: Item[] = [];
  // Keyed by the outline entry itself, so two sections with the same title stay apart; null: before any.
  const sections = new Map<OutlineEntry | null, Map<string, Page>>([[null, new Map()]]);

  for (const group of buildNotebook(annotations, thoughts)) {
    const items = itemsOf(group.entries);
    if (group.key === 'general') general.push(...items);
    else if (group.key === 'unanchored') unanchored.push(...items);
    else {
      for (const item of items) {
        const path = item.location ? sectionPathAt(outline, item.location) : [];
        const section = path.length ? path[path.length - 1] : null;
        const pages = sections.get(section) ?? new Map<string, Page>();
        sections.set(section, pages);
        const page = pages.get(group.key) ?? { label: item.location ? placeLabel(item.location) : mdText(group.label), items: [] };
        pages.set(group.key, page);
        page.items.push(item);
      }
    }
  }

  const out = [
    '---',
    bookLine(book.path),
    `${PROPERTY.progress}: ${round2(book.progress ?? 0)}`,
    `cssclasses: [${CSS.noteClass}]`,
    '---',
    NOTE_NOTICE,
    `# ${mdText(oneLine(bookTitle(book)))}`,
  ];
  const write = (item: Item) => {
    const lines =
      item.kind === 'quote'
        ? quoteCallout(book, item.annotation, item.location, item.thoughts, boxImages)
        : thoughtCallout(item.thought, '> ', item.location ? pageLink(book.path, item.location) : null);
    out.push('', ...lines);
  };
  if (general.length) {
    out.push('', '## Notes');
    general.forEach(write);
  }
  for (const [entry, pages] of sections) {
    if (pages.size === 0) continue;
    // The title is book text: literal Markdown via mdText.
    if (entry) out.push('', `## ${mdText(oneLine(entry.title))}`);
    for (const page of pages.values()) {
      out.push('', `### ${page.label}`);
      page.items.forEach(write);
    }
  }
  if (unanchored.length) {
    out.push('', '## Unanchored');
    unanchored.forEach(write);
  }
  return `${out.join('\n')}\n`;
}
