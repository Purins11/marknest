// Adapted from Readside (https://github.com/bilskyi/obsidian-readside), as changed in a personal fork
// at commit 51f9634: obsidian/test/generate.test.ts.
// Copyright (c) 2026 bilskyi. MIT License; see LICENSE.
// Changed for Marknest: import paths, and Marknest's note form (marknest-book and marknest-progress, cssclasses: [marknest], no tag, [!mn-note] and [!mn-thought], its notice).
import { describe, expect, it } from 'vitest';
import { pdfLocation, serializeLocation } from '../../src/books/model/location';
import type { Annotation, Book, Location, OutlineEntry, Thought } from '../../src/books/model/types';
import { buildObsidianUrl } from '../../src/books/links';
import { generateNote, NOTE_NOTICE } from '../../src/books/notes/generate';
import { epubLocation, epubPoint } from '../../src/books/model/location';

const PATH = 'Books/Walden.pdf';
const book: Book = {
  id: 'b1', contentHash: 'h', path: PATH, format: 'pdf', title: 'Walden', author: null, lastLocation: null,
  addedAt: 't0', openedAt: null, zoom: null, progress: 0.4234,
};
const outline: OutlineEntry[] = [
  { title: 'Economy', page: 1, children: [] },
  { title: 'Where I Lived', page: 5, children: [] },
];
const at = (page: number, start = 0, end = 0) => pdfLocation({ page, start, end });
const annotation = (id: string, location: Location, quote: string, extra: Partial<Annotation> = {}): Annotation => ({
  id, bookId: 'b1', location: serializeLocation(location), quote, color: 'yellow', note: null, unanchored: false,
  createdAt: id, updatedAt: id, ...extra,
});
const thought = (id: string, extra: Partial<Thought>): Thought => ({
  id, bookId: 'b1', body: '', anchorId: null, location: null, position: 1, createdAt: 't', updatedAt: 't',
  labelSection: null, labelSnippet: null, labelCustom: null, ...extra,
});
const L = (loc: Location) => buildObsidianUrl(PATH, loc);

describe('generateNote', () => {
  it('writes the notebook as Markdown (golden)', () => {
    const a1 = at(2, 0, 19);
    const a2 = at(6, 4, 23);
    const pin = at(5);
    const md = generateNote({
      book,
      outline,
      annotations: [
        annotation('a1', a1, 'Simplify, simplify.'),
        annotation('a2', a2, 'I went to the woods', { note: 'deliberately' }),
        annotation('a3', at(9, 0, 9), 'Lost line', { unanchored: true }),
      ],
      thoughts: [
        thought('g1', { body: 'Overall idea', position: 1 }),
        thought('t1', { anchorId: 'a1', body: 'Less is more.\n', position: 2, labelSection: 'Economy', labelSnippet: 'p. 2 · “Simplify, simplify.”' }),
        thought('t2', { location: serializeLocation(pin), labelCustom: 'My pin', position: 3 }),
      ],
    });
    expect(md).toBe(
      [
        '---',
        'marknest-book: "[[Books/Walden.pdf]]"',
        'marknest-progress: 0.42',
        'cssclasses: [marknest]',
        '---',
        NOTE_NOTICE,
        '# Walden',
        '',
        '## Notes',
        '',
        '> [!mn-thought] Thought',
        '> Overall idea',
        '',
        '## Economy',
        '',
        '### p. 2',
        '',
        `> [!quote|yellow] [p. 2](${L(a1)})`,
        '> Simplify, simplify.',
        '>',
        '> > [!mn-thought] Thought',
        '> > Less is more.',
        '',
        '## Where I Lived',
        '',
        '### p. 5',
        '',
        `> [!mn-thought] My pin [p. 5](${L(pin)})`,
        '',
        '### p. 6',
        '',
        `> [!quote|yellow] [p. 6](${L(a2)})`,
        '> I went to the woods',
        '>',
        '> > [!mn-note] Note',
        '> > deliberately',
        '',
        '## Unanchored',
        '',
        '> [!quote|yellow]',
        '> Lost line',
        '',
      ].join('\n'),
    );
  });

  it('an empty book: front matter, notice and title; the title falls back to the file name; the path is YAML-quoted', () => {
    const md = generateNote({ book: { ...book, title: null, path: 'Books/He said "hi".pdf', progress: null }, annotations: [], thoughts: [], outline: [] });
    expect(md).toBe(
      ['---', 'marknest-book: "[[Books/He said \\"hi\\".pdf]]"', 'marknest-progress: 0', 'cssclasses: [marknest]', '---', NOTE_NOTICE, '# He said "hi"', ''].join('\n'),
    );
  });

  it('without an outline the pages follow the title, with no "No section"; a thought body is verbatim inside its callout', () => {
    const md = generateNote({
      book,
      outline: [],
      annotations: [annotation('a1', at(2, 0, 1), 'Q')],
      thoughts: [thought('t1', { anchorId: 'a1', body: '## Heading in a body\n- item' })],
    });
    expect(md).toContain('\n# Walden\n\n### p. 2\n\n> [!quote|yellow] [p. 2](');
    expect(md).not.toContain('No section');
    expect(md).toContain('\n> > [!mn-thought] Thought\n> > ## Heading in a body\n> > - item\n');
  });

  it('a path a wikilink can’t hold (| # ^ ]]) is written as the plain quoted path; the YAML stays one valid line', () => {
    for (const path of ['Books/a|b.pdf', 'Books/a#b.pdf', 'Books/a^b.pdf', 'Books/a]]b.pdf', 'Books/"q" #1.pdf']) {
      const md = generateNote({ book: { ...book, path }, annotations: [], thoughts: [], outline: [] });
      const line = md.split('\n')[1];
      expect(line).toBe(`marknest-book: ${JSON.stringify(path)}`);
      expect(JSON.parse(line.slice('marknest-book: '.length))).toBe(path);
    }
    const plain = generateNote({ book: { ...book, path: 'Books/a [draft] (1).pdf' }, annotations: [], thoughts: [], outline: [] });
    expect(plain.split('\n')[1]).toBe('marknest-book: "[[Books/a [draft] (1).pdf]]"');
  });
});

describe('generateNote: an epub', () => {
  it('files each entry under the outline entry its exact target puts it in', () => {
    const toc: OutlineEntry[] = [
      { title: 'Loomings', page: 2, children: [], at: epubPoint(2, 0) },
      { title: 'The Carpet-Bag', page: 2, children: [], at: epubPoint(2, 400) },
    ];
    const md = generateNote({
      book: { ...book, path: 'Books/Moby.epub', format: 'epub' },
      outline: toc,
      annotations: [
        annotation('e1', epubLocation({ section: 2, start: 10, end: 25 }), 'Call me Ishmael'),
        annotation('e2', epubLocation({ section: 2, start: 500, end: 520 }), 'Nantucket'),
      ],
      thoughts: [],
    });
    const loomings = md.indexOf('## Loomings');
    const carpet = md.indexOf('## The Carpet-Bag');
    expect(loomings).toBeGreaterThan(-1);
    expect(carpet).toBeGreaterThan(loomings);
    expect(md.indexOf('Call me Ishmael')).toBeGreaterThan(loomings);
    expect(md.indexOf('Call me Ishmael')).toBeLessThan(carpet);
    expect(md.indexOf('Nantucket')).toBeGreaterThan(carpet);
  });
});

describe('generateNote: an epub book (E7)', () => {
  it('writes the notebook grouped by TOC sections, links named § N carrying the epub location (golden)', () => {
    const MOBY = 'Books/Moby.epub';
    const moby: Book = { ...book, id: 'm', path: MOBY, format: 'epub', title: 'Moby-Dick', author: 'Herman Melville', progress: 0.25 };
    const toc: OutlineEntry[] = [
      { title: 'Etymology', page: 1, children: [] },
      { title: 'Loomings', page: 2, children: [{ title: 'The Carpet-Bag', page: 2, children: [], at: epubPoint(2, 400) }] },
    ];
    const h1 = epubLocation({ section: 2, start: 0, end: 15 });
    const h2 = epubLocation({ section: 2, start: 410, end: 420 });
    // A stored label that is not § N: the link still names the section.
    const pin: Location = { ...epubPoint(1, 0, 0.5), label: 'stale' };
    const E = (loc: Location) => buildObsidianUrl(MOBY, loc);
    const md = generateNote({
      book: moby,
      outline: toc,
      annotations: [annotation('h1', h1, 'Call me Ishmael'), annotation('h2', h2, 'a shirt or two')],
      thoughts: [
        thought('t1', { anchorId: 'h1', body: 'Opening.', position: 1, labelSection: 'Loomings', labelSnippet: '§ 2 · “Call me Ishmael”' }),
        thought('t2', { location: serializeLocation(pin), labelCustom: 'Whale words', position: 2 }),
      ],
    });
    expect(md).toBe(
      [
        '---',
        'marknest-book: "[[Books/Moby.epub]]"',
        'marknest-progress: 0.25',
        'cssclasses: [marknest]',
        '---',
        NOTE_NOTICE,
        '# Moby-Dick',
        '',
        '## Etymology',
        '',
        '### § 1',
        '',
        `> [!mn-thought] Whale words [§ 1](${E(pin)})`,
        '',
        '## Loomings',
        '',
        '### § 2',
        '',
        `> [!quote|yellow] [§ 2](${E(h1)})`,
        '> Call me Ishmael',
        '>',
        '> > [!mn-thought] Thought',
        '> > Opening.',
        '',
        '## The Carpet-Bag',
        '',
        '### § 2',
        '',
        `> [!quote|yellow] [§ 2](${E(h2)})`,
        '> a shirt or two',
        '',
      ].join('\n'),
    );
    const u = new URL(E(h2));
    expect(JSON.parse(u.searchParams.get('loc')!)).toEqual({ kind: 'epub', value: { section: 2, start: 410, end: 420, v: 3 }, label: '§ 2' });
  });
});

describe('generateNote: book text is literal Markdown (E7 fix round 1)', () => {
  it('a hostile title and TOC entry are escaped: no remote image, HTML tag, wikilink or tag reaches the note (golden)', () => {
    const md = generateNote({
      book: { ...book, title: '<img src=https://x/t.gif> ![](https://x/a.png) [[x]] #tag', path: 'Books/Evil.epub', format: 'epub', progress: 0 },
      outline: [{ title: 'Part_1 | *bold* `code` \\ <b>', page: 1, children: [] }],
      annotations: [annotation('a1', epubLocation({ section: 1, start: 0, end: 3 }), 'Hi!')],
      thoughts: [],
    });
    const loc = epubLocation({ section: 1, start: 0, end: 3 });
    expect(md).toBe(
      [
        '---',
        'marknest-book: "[[Books/Evil.epub]]"',
        'marknest-progress: 0',
        'cssclasses: [marknest]',
        '---',
        NOTE_NOTICE,
        '# &lt;img src=https://x/t.gif> \\!\\[\\](https://x/a.png) \\[\\[x\\]\\] \\#tag',
        '',
        '## Part\\_1 \\| \\*bold\\* \\`code\\` \\\\ &lt;b>',
        '',
        '### § 1',
        '',
        `> [!quote|yellow] [§ 1](${buildObsidianUrl('Books/Evil.epub', loc)})`,
        '> Hi!',
        '',
      ].join('\n'),
    );
  });

  it('an ordinary title and TOC entry come out byte for byte as before', () => {
    const md = generateNote({ book: { ...book, title: 'Walden; or, Life in the Woods (1854) — “Economy”' }, outline: [{ title: 'Where I Lived, and What I Lived For', page: 1, children: [] }], annotations: [annotation('a1', at(1, 0, 1), 'Q')], thoughts: [] });
    expect(md).toContain('\n# Walden; or, Life in the Woods (1854) — “Economy”\n');
    expect(md).toContain('\n## Where I Lived, and What I Lived For\n');
  });
});

describe('generateNote: quoted book text can’t load anything (E7 fix round 2)', () => {
  it('a hostile quote: < becomes &lt;, ![ becomes !\\[, everything else verbatim; a stored snippet is not written (golden)', () => {
    const a1 = at(1, 0, 40);
    const md = generateNote({
      book,
      outline: [],
      annotations: [annotation('a1', a1, '<img src=https://x/t.gif> and ![](https://x)\nWow! [a] *b* _c_ #d')],
      thoughts: [thought('t1', { anchorId: 'a1', body: 'mine <b>', position: 1, labelSnippet: 'p. 1 · “<img src=https://x/t.gif> ![](https://x)”' })],
    });
    expect(md.split('\n').slice(7).join('\n')).toBe(
      [
        '',
        '### p. 1',
        '',
        `> [!quote|yellow] [p. 1](${L(a1)})`,
        '> &lt;img src=https://x/t.gif> and !\\[](https://x) Wow! [a] *b* _c_ #d',
        '>',
        '> > [!mn-thought] Thought',
        '> > mine <b>',
        '',
      ].join('\n'),
    );
  });
});

describe('generateNote: comments and wikilinks in book text (final review A4)', () => {
  it('%% becomes %&#37; and the second [ of [[ is escaped, in quotes, snippets and titles; no raw %% or [[ is left (golden)', () => {
    const a1 = at(1, 0, 40);
    const md = generateNote({
      book: { ...book, title: 'Odd %%hidden%% title' },
      outline: [{ title: 'Part %%% one', page: 1, children: [] }],
      annotations: [annotation('a1', a1, 'see [[Secret note]] and [[[x]]] %%comment%% 100%%%\r\nnext line\rthird')],
      thoughts: [thought('t1', { anchorId: 'a1', position: 1, labelSnippet: 'p. 1 · “[[Secret note]] %%c%%”' })],
    });
    expect(md.split('\n').slice(6).join('\n')).toBe(
      [
        '# Odd %&#37;hidden%&#37; title',
        '',
        '## Part %&#37;% one',
        '',
        '### p. 1',
        '',
        `> [!quote|yellow] [p. 1](${L(a1)})`,
        '> see [\\[Secret note]] and [\\[\\[x]]] %&#37;comment%&#37; 100%&#37;% next line',
        '>',
        '> third',
        '>',
        '> > [!mn-thought] Thought',
        '',
      ].join('\n'),
    );
    const body = md.slice(md.indexOf(NOTE_NOTICE) + NOTE_NOTICE.length);
    expect(body).not.toContain('%%');
    expect(body).not.toContain('[[');
  });

  it('ordinary PDF prose (spacing, single % and [) is kept; only its line ends are joined', () => {
    const a1 = at(1, 0, 40);
    const quote = 'Wow!  two  spaces, 50% off [sic]\n\tindented line ';
    const md = generateNote({ book, outline: [], annotations: [annotation('a1', a1, quote)], thoughts: [] });
    expect(md).toContain(`\n> [!quote|yellow] [p. 1](${L(a1)})\n> Wow!  two  spaces, 50% off [sic] indented line\n`);
  });

  it('lines are joined before the text is made safe: a %% or [[ that only the join makes is escaped too', () => {
    // A soft hyphen at a line end joins the lines with nothing between them.
    const md = generateNote({ book, outline: [], annotations: [annotation('a1', at(1, 0, 9), 'see [\u00AD\n[x]] and 50%\u00AD\n%')], thoughts: [] });
    expect(md).toContain('\n> see [\\[x]] and 50%&#37;\n');
    const body = md.slice(md.indexOf(NOTE_NOTICE) + NOTE_NOTICE.length);
    expect(body).not.toContain('%%');
    expect(body).not.toContain('[[');
  });
});

describe('generateNote: EPUB quotes are shown without source indentation (final review A3)', () => {
  const EB = 'Books/Moby.epub';
  const moby: Book = { ...book, id: 'm', path: EB, format: 'epub', title: 'Moby-Dick' };
  const RAW = 'end.\n\t\t\tNext   para.\r\n   \n\nLast\tone ';

  it('each line collapsed and trimmed, blank lines dropped, each line its own paragraph; anchored and unanchored alike', () => {
    const h = epubLocation({ section: 2, start: 0, end: 30 });
    const md = generateNote({
      book: moby,
      outline: [],
      annotations: [annotation('h1', h, RAW), annotation('h2', h, RAW, { unanchored: true })],
      thoughts: [],
    });
    expect(md).toContain(`\n> [!quote|yellow] [§ 2](${buildObsidianUrl(EB, h)})\n> end.\n>\n> Next para.\n>\n> Last one\n`);
    expect(md).toContain('\n> [!quote|yellow]\n> end.\n>\n> Next para.\n>\n> Last one\n');
  });

  it('the same quote in a PDF: its lines are joined, a blank line ends a paragraph, spacing inside a line is kept', () => {
    const md = generateNote({ book, outline: [], annotations: [annotation('a1', at(1, 0, 30), RAW)], thoughts: [] });
    expect(md).toContain('\n> end. Next   para.\n>\n> Last\tone\n');
  });
});

describe('generateNote: the notebook-panel layout (fork)', () => {
  const lines = (md: string) => md.split('\n');
  /** The note's lines from `first` on, `count` of them. */
  const from = (md: string, first: string, count: number) => {
    const all = lines(md);
    const i = all.indexOf(first);
    expect(i).toBeGreaterThan(-1);
    return all.slice(i, i + count);
  };

  it('each highlight is one callout in its colour; the link keeps its page', () => {
    const colors = ['yellow', 'green', 'blue', 'pink', 'purple'] as const;
    const md = generateNote({
      book,
      outline: [],
      annotations: colors.map((c, i) => annotation(`a${i}`, at(3, i * 10, i * 10 + 5), `Q${i}`, { color: c })),
      thoughts: [],
    });
    for (const [i, c] of colors.entries()) {
      expect(md).toContain(`\n> [!quote|${c}] [p. 3](${L(at(3, i * 10, i * 10 + 5))})\n> Q${i}\n`);
    }
    // One page heading for the page, not one per highlight.
    expect(md.match(/^### /gm)).toHaveLength(1);
  });

  it('a thought’s code block, table, quote, paragraphs, list and maths sit line by line inside the highlight’s callout', () => {
    const body = [
      'First paragraph.',
      '',
      'Second paragraph with [a link](https://example.com) and [[A note]].',
      '',
      '```js',
      'const x = 1;',
      '',
      'if (x > 0) {}',
      '```',
      '',
      '| a | b |',
      '| - | - |',
      '| 1 | 2 |',
      '',
      '> quoted line',
      '> > deeper',
      '',
      '- item',
      '  - nested',
      '1. one',
      '',
      '$$',
      '\\Delta = \\sum_i \\delta_i',
      '$$',
      '',
      '',
    ].join('\n');
    const md = generateNote({ book, outline: [], annotations: [annotation('a1', at(2, 0, 5), 'Quote')], thoughts: [thought('t1', { anchorId: 'a1', body })] });
    expect(from(md, '> > [!mn-thought] Thought', 25)).toEqual([
      '> > [!mn-thought] Thought',
      '> > First paragraph.',
      '> >',
      '> > Second paragraph with [a link](https://example.com) and [[A note]].',
      '> >',
      '> > ```js',
      '> > const x = 1;',
      '> >',
      '> > if (x > 0) {}',
      '> > ```',
      '> >',
      '> > | a | b |',
      '> > | - | - |',
      '> > | 1 | 2 |',
      '> >',
      '> > > quoted line',
      '> > > > deeper',
      '> >',
      '> > - item',
      '> >   - nested',
      '> > 1. one',
      '> >',
      '> > $$',
      '> > \\Delta = \\sum_i \\delta_i',
      '> > $$',
    ]);
    // Trailing blank lines go; the callout ends with the body.
    expect(md.endsWith('> > $$\n')).toBe(true);
  });

  it('a highlight with a note and several thoughts: the note first, then the thoughts in their order, each its own callout', () => {
    const a1 = at(2, 0, 5);
    const md = generateNote({
      book,
      outline: [],
      annotations: [annotation('a1', a1, 'Quote', { note: 'my note\nsecond line' })],
      thoughts: [
        thought('t2', { anchorId: 'a1', body: 'Second thought', position: 2, labelCustom: 'Named one' }),
        thought('t1', { anchorId: 'a1', body: 'First thought', position: 1 }),
      ],
    });
    expect(from(md, `> [!quote|yellow] [p. 2](${L(a1)})`, 13)).toEqual([
      `> [!quote|yellow] [p. 2](${L(a1)})`,
      '> Quote',
      '>',
      '> > [!mn-note] Note',
      '> > my note',
      '> > second line',
      '>',
      '> > [!mn-thought] Thought',
      '> > First thought',
      '>',
      '> > [!mn-thought] Named one',
      '> > Second thought',
      '',
    ]);
  });

  it('a page’s own thought follows the page’s highlights, outside them, with its link; an unclosed code fence stays in its callout', () => {
    const pin = at(2);
    const md = generateNote({
      book,
      outline: [],
      annotations: [annotation('a1', at(2, 0, 5), 'One'), annotation('a2', at(3, 0, 5), 'Two')],
      thoughts: [thought('p1', { location: serializeLocation(pin), body: 'Summary\n- point\n```\nunclosed' })],
    });
    const all = lines(md);
    const head = all.indexOf(`> [!mn-thought] Thought [p. 2](${L(pin)})`);
    expect(head).toBeGreaterThan(all.indexOf('> One'));
    expect(all.slice(head - 1, head + 7)).toEqual(['', `> [!mn-thought] Thought [p. 2](${L(pin)})`, '> Summary', '> - point', '> ```', '> unclosed', '', '### p. 3']);
    expect(md).toContain(`\n### p. 3\n\n> [!quote|yellow] [p. 3](${L(at(3, 0, 5))})\n> Two\n`);
  });

  it('only these headings: the title, sections, pages, Notes and Unanchored; entries before the first section come first, without one', () => {
    const md = generateNote({
      book,
      outline: [{ title: 'Chapter 2', page: 4, children: [] }],
      annotations: [
        annotation('a1', at(2, 0, 5), 'Before any section'),
        annotation('a2', at(4, 0, 5), 'In chapter 2'),
        annotation('a3', at(9, 0, 5), 'Lost', { unanchored: true }),
      ],
      thoughts: [
        thought('g', { body: 'General' }),
        thought('t1', { anchorId: 'a1', body: 'On the first', labelSnippet: 'p. 2 · “Before any section”' }),
      ],
    });
    expect(md.match(/^#+ .*$/gm)).toEqual(['# Walden', '## Notes', '### p. 2', '## Chapter 2', '### p. 4', '## Unanchored']);
    expect(md).not.toContain('No section');
    expect(md).not.toContain('“Before any section”');
  });

  it('a box shown as text is joined like a highlight, its first line able to be a heading', () => {
    const box = pdfLocation({ page: 4, start: 0, end: 60, box: { x: 0.1, y: 0.1, w: 0.4, h: 0.2 } });
    const quote = '4.3.2 行送り\n2 段組を採用しており，左右の段で行の基準線の位置が\n一致することを原則としている．';
    const md = generateNote({ book, outline: [], annotations: [annotation('b1', box, quote, { boxAs: 'text' })], thoughts: [] });
    expect(md).toContain('\n> 4.3.2 行送り\n>\n> 2 段組を採用しており，左右の段で行の基準線の位置が一致することを原則としている．\n');
  });

  it('a saved translation is a Translation callout, named so even when renamed or rewritten; the reader’s own stay Thought', () => {
    const a1 = at(2, 0, 5);
    const pin = at(3);
    const md = generateNote({
      book,
      outline: [],
      annotations: [annotation('a1', a1, 'Quote'), annotation('a2', at(3, 0, 5), 'Other')],
      thoughts: [
        thought('t1', { anchorId: 'a1', body: 'Цитата', position: 1, source: 'translation' }),
        thought('t2', { anchorId: 'a1', body: 'My own words now', position: 2, source: 'translation', labelCustom: 'Kept' }),
        thought('t3', { anchorId: 'a1', body: 'Mine', position: 3 }),
        thought('p1', { location: serializeLocation(pin), body: 'Сторінка', position: 4, source: 'translation' }),
      ],
    });
    expect(from(md, `> [!quote|yellow] [p. 2](${L(a1)})`, 11)).toEqual([
      `> [!quote|yellow] [p. 2](${L(a1)})`,
      '> Quote',
      '>',
      '> > [!mn-thought|translation] Translation',
      '> > Цитата',
      '>',
      '> > [!mn-thought|translation] Translation · Kept',
      '> > My own words now',
      '>',
      '> > [!mn-thought] Thought',
      '> > Mine',
    ]);
    expect(md).toContain(`\n> [!mn-thought|translation] Translation [p. 3](${L(pin)})\n> Сторінка\n`);
  });

  it('a PDF text box (fork) is a Text callout at its page, renamed after a " · ", its maths as typed; an unboxed one stays Thought', () => {
    const box = pdfLocation({ page: 3, start: 0, end: 0, y: 0.4, box: { x: 0.1, y: 0.4, w: 0.3, h: 0.03 } });
    const md = generateNote({
      book,
      outline: [],
      annotations: [],
      thoughts: [
        thought('x1', { location: serializeLocation(box), body: 'Energy: $E = mc^2$\n$$\\int_0^1 x\\,dx$$', position: 1, textBox: { color: 'blue' } }),
        thought('x2', { location: serializeLocation(box), body: 'Named', position: 2, textBox: { color: 'yellow' }, labelCustom: 'Key' }),
        thought('x3', { location: serializeLocation(at(3)), body: 'No box', position: 3, textBox: { color: 'yellow' } }),
      ],
    });
    expect(md).toContain(`\n> [!mn-thought|text] Text [p. 3](${L(box)})\n> Energy: $E = mc^2$\n> $$\\int_0^1 x\\,dx$$\n`);
    expect(md).toContain(`\n> [!mn-thought|text] Text · Key [p. 3](${L(box)})\n> Named\n`);
    expect(md).toContain(`\n> [!mn-thought] Thought [p. 3](${L(at(3))})\n> No box\n`);
  });

  it('a source it does not know is an ordinary thought', () => {
    const md = generateNote({
      book,
      outline: [],
      annotations: [annotation('a1', at(2, 0, 5), 'Quote')],
      thoughts: [thought('t1', { anchorId: 'a1', body: 'x', source: 'web' as never })],
    });
    expect(md).toContain('\n> > [!mn-thought] Thought\n> > x\n');
    expect(md).not.toContain('translation');
  });

  it('the stored quote is left as it was', () => {
    const a = annotation('a1', at(1, 0, 5), 'two\nlines');
    generateNote({ book, outline: [], annotations: [a], thoughts: [] });
    expect(a.quote).toBe('two\nlines');
  });
});
