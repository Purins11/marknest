# Marknest

Highlight and annotate your Markdown notes in Obsidian, with everything kept inside the note itself.

> **Beta.** This is the first test release, notes only. Try it on a copy of your notes or in a test vault
> first, and keep a backup.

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
- PDF and EPUB are not part of this release.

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
different ids, views, commands, CSS names and folders, and neither reads or changes the other's data.

## License

MIT. Parts of Marknest are adapted from Readside, by bilskyi, also under the MIT License: see
[LICENSE](LICENSE). The bundled libraries and their licenses are listed in
[THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES).
