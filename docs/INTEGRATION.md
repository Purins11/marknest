# Bringing the book features into Marknest

Marknest is to get the book features of the Readside fork: PDF and EPUB reading, highlights and boxes on PDF
pages, text boxes, translation, the book notebook and book notes. The result is one plugin. This file holds
the decisions and the way of working; `src/names.ts` holds the names.

## Decisions

1. **Book data lives in an ordinary vault folder**, one JSON file a book, as Readside keeps them. The folder
   can be changed in the settings (`bookDataFolder`, default `Marknest data`). It is never inside the config
   folder or a dot folder, and never inside the book notes folder, or around it.
2. **Readside's data is imported by copying.** Readside's files are only read, never changed. Records keep
   their ids, so an import run again adds nothing twice. Until the switch, Readside alone is used day to day.
3. **Book notes are a new form**, with `cssclasses: [marknest]`, `[!mn-thought]` and `[!mn-note]` callouts and
   `marknest-book` / `marknest-progress` properties. Their colours are in the plugin's styles.css: no snippet.
4. **No offline translation at first.** Translation goes through one interface (a provider), so an offline
   one can be added later; today it is Google Cloud Translation only.
5. **Phones too.** Each stage ends with a list of what to check on an Android phone.
6. **Stored field names are not unified.** Markdown notes keep Marknest's block format; books keep Readside's
   book file format. Each is converted to one shared shape when it is shown, and back when it is saved.

## Way of working

- **First a note-only beta**, released and tagged from `main`. The book work then goes on in its own branch,
  so a fix to the note features can be released at any time.
- **The book features can be turned off** (`booksEnabled`). Off, nothing of them runs, and Marknest doesn't
  take the opening of PDF or EPUB files.
- **Adapted code says where it came from**: at the top of each file, the Readside file it comes from, the fork
  commit it was taken at, and Readside's copyright line (`Copyright (c) 2026 bilskyi. MIT License; see
  LICENSE.`). Readside's tests for that code come with it.
- **Both plugins can be installed at once.** No view type, link action, CSS name, callout, property, folder
  or window key of Marknest is one of Readside's (`test/names.test.ts`), and every rule in styles.css names
  a Marknest class.
- **Each stage stops** with a short report, the checks run, and the Android checks, before the next begins.
- **This repository is public**: no personal notes, vault files, keys or private paths, and no test books
  that are not free to share. `npm run check-public` runs before every commit and push. What the plugin
  bundles is listed in `THIRD_PARTY_NOTICES`.

## Stages

0. Names reserved (`src/names.ts`), this plan.
1. Note-only beta: release files, versions, tag.
2. Book data folder and store (Readside's book file format).
3. Import from Readside (copy, by id).
4. PDF reader: highlights, thoughts, notebook, keys, and boxes and text boxes on PDF pages (built into the
   reader, and already in imported books). 4a brings the code and its tests, not reachable yet; 4b opens it
   from Marknest: "Open in Marknest" in a PDF's menus, the setting "Open PDFs in Marknest" (off by default,
   and never taken from another plugin), `obsidian://marknest` links to places in books, and the notes that
   link into a book (Readside's links count too). Turning the books off closes the reader.
5. (Taken into 4 and 8.)
6. EPUB, opened as PDFs are (menus, the command, links). .epub opens in Marknest while the books are on, once
   every plugin has loaded, and only when no other plugin has it (Readside keeps it while it is installed).
7. Translation in books (Google; the provider interface). Books translate through the notes' provider
   (`TranslateProvider`, `src/translate/types.ts`), with their key and default target; no downloads and no
   ⌥-hover yet (they come with an offline provider).
8. Book notes, with the boxes' pictures in them. 8a writes
   each book's note ("Book notes" on by default, in the folder `Marknest`) a moment after the book changes,
   from the book's data only. Instead of a record per device, each note ends in a hidden mark with its book's id
   and a fingerprint of what Marknest wrote, so every device tells from the note itself which book it is and
   whether it was edited: an edited note is kept in a copy before it is written again, by the device where
   the change was made (a change synced from another device waits longer, and never makes a copy). A note
   without its book's mark is never taken over. 8b adds the boxes' pictures: PNGs in
   `Marknest/Marknest images/<note name>/`, found by their name, so a picture another device made (and the sync
   brought) is used, never drawn again; a note for another device's change waits a little for that device's
   pictures. A picture's width in the note comes from its pixels, the same on every device. Only this device's
   own pictures are on its record (in the vault's storage on the device, never synced), and only those are
   tidied: to the trash, once their box has been gone for 10 minutes, the file is unchanged and nothing else
   uses it.
9. The shelf and covers. 9a: the shelf ("Open shelf", the ribbon's button and the reader's Shelf button, only
   while the books are on), with each book's cover, where it is and its counts, a search of every highlight and
   thought, recent thoughts and a highlight from a while ago. A cover is automatic (a PDF's first page, an EPUB's
   cover picture), the colour tile, an image from the vault or a pasted picture. The first-page thumbnails are
   each device's own (in the plugin folder, made in the background); a chosen cover is kept where every device
   has it, one small record a book in the book data folder's `covers/`, beside the pasted pictures, and each
   device's index takes it from there. A deleted image changes no choice (on another device the deletion may be
   only Obsidian Sync on its way): the card shows the automatic cover while the image isn't there. 9b: the
   Highlights & thoughts view and its notes hub (Inbox, today's highlights to read again, topics, a book's
   entries, what relates to one, thoughts written there into the book). An Inbox mark ("Done, nothing to add")
   is kept for every device, a file a book in the book data folder's `hub/`; each mark keeps when it was made,
   so two devices' files merge by taking the newer mark of each highlight. Readside's marks are not imported.
10. Switch over: the test vault, then the everyday vault, with a backup first. 10a: the books merged into main and
    released as 0.2.0-beta.1 (off by default). 10b: once every plugin has loaded, while Readside is off, Marknest
    opens Readside's links (`obsidian://readside?…`, `obsidian://margin?…`), so notes keep their links without
    being rewritten; it lets go of them the moment Readside (turned on) registers them, and takes them only at
    start, so a Readside turned off needs Obsidian restarted. Then the switch rehearsed in the test vault. 10c: the
    everyday vault, backed up first; the switch is made in the user's own Obsidian, and checked by reading only. 10b
    was released as 0.2.0-beta.2. 10c is done on the computer and the phone: every book, highlight and thought
    matched by id, Readside's files were not changed, and Readside is turned off, not uninstalled. A fix found in
    use went out as 0.2.0-beta.3: pressing a button on a margin note pushed below its line (the ⋯, the name)
    moved the focused note to its line under the pointer, and the release on empty margin added a thought; now a
    press that began on a note or a button adds nothing, and a press on a button in the note's bar doesn't focus
    the note until its click.
