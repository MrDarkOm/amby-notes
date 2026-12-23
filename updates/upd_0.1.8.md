# Amby 0.1.8 — October 16, 2026

The Creative workshop is rebuilt: one folder per vault, a database for each kind of thing, characters and places linked to stories, and plot held together by anchors and arcs.

## ✨ Highlights

- **One workshop per vault.** "Initialize" creates the Workshop folder with every section at once: Stories, Characters, Locations, Universes, Arcs, Anchors, Notes.
- **Characters belong to stories, not folders.** Link a character, location or custom entry to one or more stories, and a story to a universe.
- **Anchors and arcs.** Key events and storylines are attached to chapters and shown next to the text you are writing.
- **Notebooks.** Sort notes into notebook folders and link them to stories.
- **Selection and Backspace fixed.** A selection across lines stays when you release the mouse, and Backspace before a heading no longer deletes it.

> **Important for earlier Workshop users.** Projects in the old format (folders with `amby-project.json`) are not converted automatically. Their files are intact and open as ordinary folders and databases; the panel lists them under "Old-format folders".

## 🪶 Creative workshop

### How it is organized

- The workshop is an ordinary folder in the vault that you can move as a whole; change its location in Settings → Modules → Creative workshop.
- A story is a folder with text pages and a story card. Choose its levels when you create it: Novel, Short story, Comic (Book → Volume → Chapter → Page) or your own.

### Panel

- Two cards: "Stories" on top (all or one) and "Universes" below, whose first item is always "Standalone stories". The choice is remembered.
- Characters, locations, notes, anchors and arcs are filtered to the chosen story or universe; pages without a story are grouped under "No story".
- Hover a card to reveal an arrow that opens the story, universe or "Standalone stories" page.
- Create an entry right in the list: type a name and press Enter. It is linked to the selected story or universe.
- With no stories, the panel offers "Create your first story" and hides empty sections.

### Story text

- The whole text is one page tree with drag-and-drop and word counts.
- Page statuses Draft, In progress and Done show as a coloured dot in the tree.
- Reorder pages without a mouse: Up, Down, Indent and Outdent in the row menu (`Shift+F10`).
- The story desk shows "Continue with…", progress and "Compile manuscript" into one Markdown file.

### Plot: anchors and arcs

- An anchor is a key event the text builds towards; an arc is a storyline of a character or the whole story.
- Drag an anchor or arc onto a chapter, or pick it from the chapter's "Anchors ▸" / "Arcs ▸" menu. The tree shows an anchor icon and coloured arc dots on chapters.
- Beside a chapter's text: "Starting from" and "Heading towards", the nearest anchors before and after it.
- The desk's anchor timeline marks the ones already reached; an arc's page shows its anchors and chapters.
- Universe events are anchors attached to the universe, shown on its page.

### Notes and notebooks

- A notebook is a folder inside Notes and can be nested.
- Move a note by dragging or with "Move to notebook"; links to it are updated.
- Deleting a notebook never deletes its notes: they move up a level and the folder goes to the trash.

### Pages

- A universe has its own page with its stories, events and world; "Standalone stories" has the same page for stories without a universe.
- Section tabs on these pages show only what belongs there; "Whole database" shows everything.
- A character's dossier shows its arcs.

## ✏️ Editor

- A selection across several lines no longer resets when you release the mouse.
- Backspace at the start of a heading removes an empty line above it and keeps the heading. With text above, the heading first becomes plain text and the next Backspace joins the lines.
- The block handle appears with a short delay, next to the line a click would land on.
- A system tooltip no longer covers the "Unlink" button on wiki links.

## 🗂 Interface

- Turn off the right panel completely in Settings → Interface → Right panel.
- A new empty tab offers actions: new note, database, canvas, go to file.
- Filter the file panel by type: notes, databases, canvases, sketches.
- An empty database opens in its view with room for the first row, without a banner.
- Right-clicking where there is no menu no longer opens the window's system menu.

## 🛠 Fixes

- Theme and settings no longer reset when you resize the side panel.
- Renaming a page with an explicit title also changes its name in database lists.

## 🔒 Security

- Updated libraries with known vulnerabilities: KaTeX, the Rust network libraries `rustls` and `quinn`, and Excalidraw's dependencies. Math renders as before.

## For developers

- Creative format v3: `amby-workshop.json` marker, `amby-story.json` story settings, a story is an attached database inside "Stories". Contract: `docs/creative-format.md`.
- New journaled operations with rollback: `init_workshop`, `complete_workshop`, `create_story`, `create_workshop_section`, `add_story_links`, `ensure_plot_links`, `create_workshop_entity`; reads: `list_notebooks`, `list_text_stats`, `resolve_workshop_folder`.
- `contract_test.rs` builds a real workshop in Rust and checks the UI model on its data (`real-workshop.fixture.json`).
- Release build with 300 stories of 50 pages: first open about 3.3 s, repeat about 2.2 s (`docs/performance-baseline.md`).
- `AmbySelect` gained `renderValue`, `action`, `onOpenChange`, `listWidth` and `chevronClassName`. A Windows CI test that failed while cleaning its temp folder is fixed.
