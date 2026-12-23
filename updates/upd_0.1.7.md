# Amby 0.1.7 — October 11, 2026

Live mode opens almost every note and changes only the blocks you edit; the editor gains footnotes, math, diagrams, media and bookmarks; databases get manual row order, row menus and embedded views; the Creative workshop appears in the sidebar.

## ✨ Highlights

- **Live for almost every note.** Each block remembers its original text: an untouched block is saved exactly as it was, and only an edited block is rewritten. Saving without edits changes no bytes.
- **Richer Markdown in Live.** Footnotes, inline and block math, Mermaid diagrams, syntax-highlighted code, table alignment, audio, video, PDF cards and bookmark cards.
- **Faster writing.** `[[` suggests notes, `#` suggests tags, `Cmd/Ctrl+F` finds in the note, `/` filters blocks as you type, and pasted Markdown becomes real blocks.
- **Databases you can arrange.** Drag rows and gallery cards, select rows to delete them together, open a row menu, and embed any database view inside a note.
- **Creative workshop.** Create stories, universes and collections in the sidebar, with character and location sections and dossier pages.

> **Important.** Before the first save that rewrites a block in Live, Amby keeps the whole previous file in version history ("Before block rewrite"), even when history is turned off.

## ✏️ Editor

### Live mode and file safety

- Notes with sparse lists, `* * *`, `1)`, `===` headings or uneven tables now open in Live. A block Live cannot rewrite without changing its meaning is shown as its source text and saved as it was.
- Still opened in Source: notes with link reference definitions (`[name]: url`) or mixed line endings.
- Editing one list item rewrites only that item; the rest of the list stays as written.
- Link titles (`[text](url "title")`), numbered lists of ten or more items, nested bold and italic, inline math and empty lines inside columns are kept exactly.
- Trailing spaces and leading spaces, tabs and characters like `1)`, `+`, `#` are saved so the note reads back the same; typing never switches a note to Source.
- Two lists in a row stay two lists after you delete the paragraph between them.

### Typing and navigation

- `- [ ] ` makes a task and `- [x] ` a done task; `1) ` starts a numbered list; `*** ` and `___ ` make a divider.
- `Cmd/Ctrl+K` adds or edits a link, `Cmd/Ctrl+D` duplicates a block, `Cmd/Ctrl+Shift+↑/↓` moves a block. Backspace at the start of a heading first turns it into a paragraph.
- Tab indents plain text in Live and Source; in lists it still nests and in tables it moves between cells.
- `[[` lists matching notes by name and folder and inserts a link with a path when names repeat; `#` suggests tags.
- `Cmd/Ctrl+F` finds in Live and Read mode with a "2 of 7" counter; in Source it also replaces.
- Pasted Markdown becomes headings, lists, tables and code. Pasting from Obsidian or Notion keeps wiki links and callouts.
- The `/` menu filters by what you type after `/`, groups blocks (Text, Lists, Media, Embeds), shows each block's Markdown and closes when nothing matches. The block menus work with the keyboard and keep the selected row in view.
- An empty line under the cursor shows "Press / for commands". Clicking below the last line puts the cursor on an empty last line.
- Click a link to open it: web addresses in the browser, vault PDFs and media in the system app.

### Blocks

- Tables: a toolbar inserts and deletes rows and columns and sets column alignment; "+" strips at the edges add a row or column. Only the separator row changes in the file.
- Code blocks: syntax highlighting, a language label and a Copy button; the file is unchanged.
- Math: `$…$` and `$$…$$` render; click a block formula to edit its TeX with a live preview. Prices like `$5 and $10` are not treated as math.
- Mermaid code blocks draw the diagram above the code and keep the last good diagram on errors.
- Footnotes: `[^1]` shows as a small marker, definitions are edited in place, `^[text]` is an inline note; the `/` menu adds the next free number. `Cmd/Ctrl`-click jumps to the definition.
- Audio, video and PDF embeds (`![name](assets/file.mp3)` or `![[file.pdf]]`) show a player or a card; other files show a "File" card. Nothing is loaded from the internet, and videos show their first frame.
- A link alone in a paragraph with a quoted title becomes a bookmark card; insert one from the `/` menu. "Fetch title" reads the page's title and description once, on your click.
- "Open" on file cards uses the system app only for documents and media in the vault's `assets` folder; bookmarks open only `http` and `https` addresses.

## 🗃 Databases

### Rows and cards

- Drag rows in Table and List by the handle in the left margin, or cards in Gallery; the order is saved in the view and gives way to sorting until you remove it.
- Select rows with checkboxes and delete them together. Move a row with the arrow keys on its handle.
- The row menu (handle or right-click): rename, change icon, add to Favorites, edit properties, open (side, centre, full page, new tab, new window), copy link, duplicate, move to another database, delete.
- Click a row title to rename it in a large field. Page icons show in every layout.
- Edit properties directly on Gallery, Board and List cards; on Gallery and Board, click the pencil first so you do not change a card by accident.
- Board cards drag like a Kanban board, with auto-scroll and Esc to cancel. New page buttons sit under the cards in Gallery, Board and List.
- Open a record in a side panel, a centred window or a full page, chosen per view; all its properties show above its text.

### Views and properties

- Embed a database in a note with `/` → "Database view": pick a saved view or a layout, add tabs for other views or other databases, and filter to "Linked to this page". The old "Database" block is now "Simple table".
- The view settings are a side panel that stays open while you change layout, visible properties, grouping and how records open.
- Group Gallery and Board by a select or status property, reorder, hide or colour groups, and hide empty ones.
- "Visible properties" is one list per view and also controls card fields.
- Each property's header menu has "Edit property": options, number format, date and time format, formula, relation and rollup settings, applied at once.
- Create select, multi-select and status options right in a cell; rename, recolour, reorder and delete them in place. A renamed option keeps its records, and a deleted option's values stay as grey labels.
- Status options are grouped into Not started, In progress and Done, and an option can be the default for new rows.
- Dates show in the chosen format and open a date picker; time can be turned on or off only while the property has no values.
- Drag view tabs to reorder them. A database reopens on the view you used last.
- New section presets: Characters, Locations, Organizations and Items, with galleries, images and page templates.
- The table is denser (40 px rows) with cells centred vertically. Column pinning is off until it is reworked; saved pins are kept.
- All dropdowns in the app are Amby's own list, themed and keyboard-friendly.

## 🪶 Creative workshop

- The Workshop sidebar shows collections, stories, groups and sections; "New project" creates a story, a universe (shared characters and locations) or a collection.
- A project opens as a tab with an overview and one tab per section; each section is a normal database.
- Story text pages have levels (for example Book → Chapter); a page's parent must be one level higher.
- Character and location pages open as dossiers: portrait, key properties, a list of sections, "Appears in" and "Links". New character pages start with Basics, Personality, Appearance and Biography headings.

## 🛠 Fixes

- A new note no longer gets extra empty lines at the end.
- "Image from URL" in the `/` menu shows its address field again.
- Source mode no longer shows a second frozen caret, and is no longer rebuilt on open or lock; history and scroll survive locking.
- Opening a note no longer writes a file to `.amby/migrations` when nothing changes, so opening notes no longer slows down over time.
- Notes with several image links that have titles no longer freeze Live.
- Relation titles no longer stay on "loading…". A new property can reuse a name a renamed property still stores values under.
- Select, multi-select and status options can be created again, Board can choose its grouping property, and the List layout is full-width rows.
- Opening a database table no longer freezes with "Maximum update depth exceeded".
- Popovers in databases no longer stack. Select-all no longer selects the interface.
- On macOS, moving to the trash no longer depends on Finder, and a failure shows the real reason.
- Seeking in embedded audio and video no longer sticks to the mouse.
- The block handle follows the mouse, hides while typing and is easy to reach on databases in columns.
- Focus rings are 1 px. Screen readers hear the lock button's current label.

## For developers

- Block and list-item source tracking lives in `markdown-block-source.ts`; admission to Live checks byte-exact unedited saves and an independent markdown-it read (`markdown-meaning.ts`). Contract: `docs/markdown-compatibility.md`.
- WebKit browser tests (`npm run test:browser`, Playwright) run in CI on macOS; `AMBY_E2E_JANK=<ms>` simulates a busy main thread.
- New commands: `create_project`, `create_project_section`, `list_projects`, `refresh_projects`, `create_text_page`, `move_text_page`, `duplicate_database_row`, `list_note_references`, `open_attachment`, `open_web_address`. Queries accept `manualOrder`.
- The creative module was redesigned before release; format contract v2 in `docs/creative-format.md`. An editor audit is in `docs/editor-audit-2026-10/`.
- The dev server ignores `.claude`. KaTeX and Mermaid load on demand.
