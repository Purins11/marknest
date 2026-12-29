# Marknest

Highlight and annotate your Markdown notes in Obsidian, with everything kept inside the note itself, and
read PDF and EPUB books with highlights and thoughts of their own.

> **Beta.** This is a test release. The books are new in it and off until you turn them on. Try it on a copy
> of your notes or in a test vault first, and keep a backup.

## What it does

- **Highlights in five colours.** Select text in reading view and a menu offers yellow, green, blue, pink
  and purple, Note, Thought, Translate and Copy. Tap a highlight to change its colour, write a note on it, or
  delete it. A deletion can be undone.
- **Notes and thoughts.** A note belongs to a highlight. A thought can be on a selection, on a paragraph,
  or on the whole note.
- **The notebook.** All of a note's highlights, notes and thoughts in one list. On a wide screen it sits
  beside the note; on a phone a button switches between the note and the notebook.
- **Translate** a selection with Google Cloud Translation, using your own key (see below).
- **Made for desktop and phones.** On a phone, finger selection and the notebook button are part of what
  this beta is testing.

Commands: *Open notebook*, *New thought*, and *Repair git conflicts in highlights*.

## Books (beta)

Turn them on in Settings → Marknest → *Books (beta)*. Off, nothing of the books runs, and Marknest opens no
PDF or EPUB.

- **A reader for PDF and EPUB**, with the same five colours, notes and thoughts, the notebook beside the
  page, contents, find, zoom and focus mode. On a PDF page you can also draw a box or put a text box.
  Open a PDF with *Open in Marknest* in its file menu, or turn on *Open PDFs in Marknest*. An EPUB opens in
  Marknest by itself, unless another plugin opens EPUBs.
- **The shelf** (*Open shelf*, or the ribbon's library button): every book with its cover and where you are,
  a search of all highlights and thoughts, and *Highlights & thoughts*: an Inbox of highlights with nothing
  written yet, a few older highlights to read again each day, topics from your `[[links]]` and `#tags`, and
  each book's entries, where a thought can be written.
- **A note for each book** (*Book notes*, in the folder `Marknest`), written a moment after the book changes,
  with `cssclasses: [marknest]`, so its colours come from the plugin. A box on a PDF page goes into the note
  as a picture. A note you edited is copied aside before it is written again.
- **Translate** in books too, with the same key.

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

## Limits of this beta

- Colours are shown in reading view only.
- In live preview and source mode, the block is visible at the end of the note.
- The books are new: expect rough edges, and keep a backup of the book data folder.
- No offline translation yet.

## Install

Marknest is not in the community plugin list yet. Obsidian 1.15.0 or later is needed.

**With BRAT** (desktop or phone)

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
reader too; the links themselves still open in Readside.

## License

MIT. Parts of Marknest are adapted from Readside, by bilskyi, also under the MIT License: see
[LICENSE](LICENSE). The bundled libraries and their licenses are listed in
[THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES).
