# Marknest

Highlight and annotate your Markdown notes in Obsidian, with everything kept inside the note itself, and
read PDF and EPUB books with highlights and thoughts of their own.

> The books are newer and still a beta: they are off until you turn them on. Keep a backup of your notes and
> book data, as with any plugin that writes to them.

![A note with yellow, blue and green highlights, and the notebook beside it listing them with their notes and thoughts](images/notes.png)

## What it does

- **Highlights in five colours.** Select text in reading view and a menu offers yellow, green, blue, pink
  and purple, Note, Thought, Translate and Copy. Tap a highlight to change its colour, write a note on it, or
  delete it. A deletion can be undone.
- **Notes and thoughts.** A note belongs to a highlight. A thought can be on a selection, on a paragraph,
  or on the whole note.
- **The notebook.** All of a note's highlights, notes and thoughts in one list. On a wide screen it sits
  beside the note; on a phone a button switches between the note and the notebook.
- **Translate** a selection with Google Cloud Translation, using your own key (see below).
- **Made for desktop and phones.** On a phone, select with your finger, and a button switches between the
  note and the notebook.

Commands: *Open notebook*, *New thought*, and *Repair git conflicts in highlights*.

## Books (beta)

Turn them on in Settings → Marknest → *Books (beta)*. Off, nothing of the books runs, and Marknest opens no
PDF or EPUB.

![A PDF page with a box drawn around a formula, and a thought on the box in the margin](images/pdf.png)

- **A reader for PDF and EPUB**, with the same five colours, notes and thoughts, the notebook beside the
  page, contents, find, zoom and focus mode. On a PDF page you can also draw a box or put a text box.
  Open a PDF with *Open in Marknest* in its file menu, or turn on *Open PDFs in Marknest*. An EPUB opens in
  Marknest by itself, unless another plugin opens EPUBs.
- **Cover areas to hide** on a PDF page (the toolbar's *Cover* button, or *Toggle cover drawing*): drag over
  printed text or a figure to make a blank, as many as you like; press *Cover* again or Esc to stop. On a
  phone one finger draws while *Cover* is on, and scrolls again when it is off. Out of practice a cover is a
  faint dashed frame, so the page stays readable; choose one by its number to move, resize or delete it
  (a deletion can be undone).
- **Practice mode** on a PDF (the toolbar's *Practice* button, or *Toggle practice mode*): every text box and
  cover is hidden, numbered in reading order. Tap or click one to see it, again to hide it; *Show all* and
  *Hide all* are on the small Practice bar. While practising, nothing can be drawn, moved or deleted, and the
  text under a cover can't be selected or copied, and search doesn't find it. Nothing is saved: practice ends
  when the book closes. Covers stay out of the notebook, *Highlights & thoughts* and the book notes.
- **The shelf** (*Open shelf*, or the ribbon's library button): every book with its cover and where you are,
  a search of all highlights and thoughts, and *Highlights & thoughts*: an Inbox of highlights with nothing
  written yet, a few older highlights to read again each day, topics from your `[[links]]` and `#tags`, and
  each book's entries, where a thought can be written.
- **A note for each book** (*Book notes*, in the folder `Marknest`), written a moment after the book changes,
  with `cssclasses: [marknest]`, so its colours come from the plugin. A box on a PDF page goes into the note
  as a picture. A note you edited is copied aside before it is written again.
- **Translate** in books too, with the same key.

![The shelf: five books with their covers, how far each is read, and recent thoughts](images/shelf.png)

The books' data goes into an ordinary vault folder (*Book data folder*, `Marknest data` at first): a file
a book, the chosen covers and the Inbox marks. Obsidian Sync or git carry it to your other devices like any
other file. Each device keeps its own index of where the books are, and its own first-page thumbnails.

## How it stores things

Nothing is written next to the note. A note's highlights and notes go in one block at its end, inside an
Obsidian comment:

```
%% marknest v1 · Highlights and notes by the Marknest plugin. Deleting this block deletes them.
{"id":"…","type":"highlight","color":"yellow",…}
%%
```

- The note's own text is never changed. Without the plugin, reading view shows the note as it was, and the
  block stays hidden.
- Each record is one line, so two devices that sync with git usually change different lines and git merges
  them by itself. When git does stop with conflict markers inside the block, Marknest rebuilds the block from
  both sides and keeps the highlights of both. A conflict in the note's own text is left for you.
- Deleting the block deletes the note's highlights and notes.

## Limits

- Colours are shown in reading view only.
- In live preview and source mode, the block is visible at the end of the note.
- The books are new: expect rough edges, and keep a backup of the book data folder.
- Practice mode hides text boxes and covers only: a highlight's quote in the notebook still shows the text
  under a cover. Covers are drawn on PDF pages, not in EPUBs.
- Covers came in 1.6.0: use it on every device. 1.5.0, with the book open, can drop a cover drawn on another
  device (opening the book on 1.6.0 brings it back).
- No offline translation yet.

## Install

Obsidian 1.15.0 or later is needed.

**From Community plugins** (once Marknest is in the list)

1. In Settings → Community plugins, choose *Browse* and search for **Marknest**.
2. Install it, then enable it.

**With BRAT**, to try beta releases (desktop or phone)

1. Install and enable **BRAT** from Settings → Community plugins.
2. In BRAT's settings, choose *Add beta plugin* and enter `Purins11/marknest`.
3. Enable **Marknest** in Settings → Community plugins.

**By hand**

1. From the [latest release](https://github.com/Purins11/marknest/releases), download `main.js`,
   `manifest.json` and `styles.css`.
2. Put them in a folder named `marknest` in your vault's plugin folder: `.obsidian/plugins/marknest/`
   (your config folder may have another name).
3. Restart Obsidian, or reload the plugins, and enable **Marknest** in Settings → Community plugins.

## Translation and privacy

- Marknest uses the network only for Translate, and only when you press it. Nothing else is sent anywhere,
  and there is no telemetry.
- Translate sends the text you chose (up to 5,000 characters at a time) to Google Cloud Translation. It
  counts toward your Google Cloud project's quota and billing.
- You need your own Cloud Translation API key. In Marknest's settings, choose or create an Obsidian secret
  that holds it. Obsidian keeps the key; Marknest's settings file holds only the secret's name. The key is
  sent in a request header, never in the address.

## With Readside

Marknest can be installed beside [Readside](https://github.com/bilskyi/obsidian-readside). The two use
different ids, views, commands, CSS names and folders. Marknest never changes Readside's data, and never
takes PDFs or EPUBs from it.

*Import from Readside* (in the books' settings) copies Readside's books, highlights, thoughts and chosen
covers into Marknest's book data folder. Readside's files are only read. Running it again adds nothing twice:
books are told apart by their ids. Notes that link to places in Readside's books are listed in Marknest's
reader too. While Readside is on, its links open in Readside; once it is off, Marknest opens them, so your notes'
links keep working after you switch.

## License

MIT: see [LICENSE](LICENSE). Parts of Marknest are adapted from
[Readside](https://github.com/bilskyi/obsidian-readside), by bilskyi, also under the MIT License; that is the
second copyright in LICENSE, and each adapted file says so at its top. The bundled libraries and their licenses
are listed in [THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES).
