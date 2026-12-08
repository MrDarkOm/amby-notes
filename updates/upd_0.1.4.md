# Amby 0.1.4 — September 20, 2026

A large release: databases keep their values in note frontmatter, the Canvas is rebuilt, and Excalidraw sketches arrive as a new layer.

## ✨ Highlights

- **Database values live in your notes.** Each row is a Markdown file whose property values sit in its YAML frontmatter; the schema and views are one `<Name>.json` file in the database folder.
- **Relations, formulas and rollups.** Link records across databases (one-way or two-way), compute formulas and roll up linked values with count, sum, average, min or max.
- **Rebuilt Canvas.** Undo and redo, a new toolbar layout, a minimap, auto-layout, starter boards and import of Mermaid flowcharts.
- **Excalidraw sketches.** Draw as a layer of a note or as a standalone `.excalidraw` file in the file tree.
- **Layers for every document.** Attach a note, canvas, sketch or database to a database, canvas or sketch, and switch between them from the document header.

> **Important.** Databases in the older format (`.ambd/records/`, `.ambd/views/`) still open. Moving their records and views to the new format is a separate migration that checks for conflicts first, makes a backup in `.amby/migrations/` and can be rolled back.

## 🗃 Databases

### Storage and safety

- Databases can stand alone, without a note: they show their own icon in the file tree and open in a tab. Renaming the folder renames the `<Name>.json` file too.
- A file inside a database folder is a row; `<Name>.md` and `<Name>.canvas` next to the schema are the database's own layers.
- New rows get readable file names ("Location", "Location 2"); the record ID is stored only in its metadata.
- Undo and redo for cell and relation edits (`Cmd+Z` / `Cmd+Shift+Z`, `Ctrl+Z` / `Ctrl+Y`). If the file changed outside Amby in the meantime, Undo is refused instead of overwriting it.
- Editing several cells or rows is all-or-nothing: if one file fails to write, the others are rolled back. Both sides of a two-way relation change together.
- Numbers keep their exact digits, dates keep ranges, times and time zones, and `0` and `false` are kept as values. Renaming a property's display name no longer rewrites every note.

### Relations, formulas and filters

- Set up a relation: pick the target database, limit it to one page or allow many, and make it two-way with a named property on the other side. Within one database, choose parent/child or a plain two-way link.
- Pick linked records from a searchable list, clear them all, open one in a new tab or create a new page by pressing Enter. Linked records show as chips.
- Changing a relation's target database keeps the saved links.
- Formulas are computed in dependency order and refuse circular references.
- Filters understand every property type, including dates (on, not on, after, before), multi-select and relations.

### Tables and views

- The view options menu holds layout (Table, Board, List, Gallery, Chart), visible properties per view, filters, sorting, copy link, lock, duplicate and delete.
- Click the active view tab to rename, change, duplicate or delete it, and to show it as icon and text, icon only or text only.
- The column menu hides and shows any column, with "Show all" and "Hide all".
- The "Name" column can be narrowed to 80 px, column dividers are easier to grab, and a horizontal scrollbar appears when the columns do not fit.
- Changing a property's type is refused when it would lose existing values. Unused menu items (AI fill, grouping, calculations) were removed.
- Property type icons are easier to tell apart, and the type list includes "Relation".
- When space is tight, the toolbar folds into one view button and one "Settings" button; the "New" button is shorter.
- The database layer has a status bar with row and property counts, undo and redo, the lock and content width.
- Export a database to CSV or SQLite.

## 🏷 Properties

- Note properties are stored in the note's YAML frontmatter and edited from the Properties panel; body text, line endings, comments and BOM are left untouched.
- Click a property's name to change its icon, rename it, change its type, set the options of a select or delete it.
- Checkboxes toggle with one click, numbers and dates are edited in place, and select properties are a dropdown.
- `amby-id` and `id` no longer appear among the properties; copy them from the "Info" block.
- In a database note, each schema property is shown once. Adding a property asks whether it is for the whole database or only this note.
- Properties stored earlier only in `.amby/properties.json` or the index are written into the notes' frontmatter, with a history snapshot.

## 🖼 Canvas

- Undo and redo (`Cmd+Z` / `Cmd+Shift+Z`); one move or resize is one step.
- Zoom, pan and selection no longer count as changes to the file. Removing a card removes it from the board only, never the note or file.
- Tools sit in the bottom-left corner and hide in Read mode or when the canvas is locked; the minimap sits bottom-right and collapses to a button.
- Settings include background styles (dots, grid, crosses, plain) with previews, snap to grid and guides.
- Insert a note with search that ranks by relevance and path; double-click a card to open the note.
- Note cards show the full Markdown with scrolling, the title and tags.
- Auto-layout arranges the board or a selection top-down or left-right, and starter boards include Process, Concept map and Project overview.
- Import a Mermaid flowchart: it warns about unsupported syntax and turns nodes and edges into cards.
- Groups are a light outline with a small title.
- Unknown JSON Canvas 1.0 data is kept.

## ✏️ Sketches (Excalidraw)

- Open a sketch as a note layer (pen button in the header) or as a standalone file; create one from the New menu or the file tree.
- Sketches follow the light or dark theme and the app language, save automatically and keep recovery drafts.
- Amby's own control bar replaces Excalidraw's native zoom, undo and main menu; the shape tools sit bottom-left, with an "Insert" menu (note, image, web embed) and one "Shape" button for rectangle, diamond and ellipse.
- A link popover shows the note's readable path and a "Browse" button to pick another note.
- A "Library" button opens the shape library as a floating card.

## 📄 Documents and layers

- Layers are named Text editor, Database, Canvas and Sketch and appear in the same order everywhere. Each keeps its own scroll, zoom, pan, minimap state and lock when you switch.
- Read mode locks a canvas or sketch, and unlocking switches back to editing. Undo and redo buttons hide while a layer is locked.
- The "…" menu shows only what fits the open layer: Source mode for notes only, PDF export for notes, CSV and SQLite for databases, PNG and JPG for canvases and sketches.
- Canvases, sketches and databases open with the full document header: back and forward, breadcrumbs, layer buttons and actions.
- Changes to `.canvas` and `.excalidraw` files made by other apps appear at once when the tab has no unsaved edits.
- "Refresh vault" rescans the disk fully after saving pending edits.

## 🗂 Interface

- A Help button in the dock opens the keyboard shortcuts for the layer you are in.
- Tooltips appear below or above by default, point at the centre of the button and no longer get stuck after you move away or switch windows.
- Compact density halves large gaps while keeping controls usable.
- In the light theme, teal, green and amber accents are deeper and easier to read.
- On narrow windows or split panes, cards shrink instead of being cut off, and the header folds breadcrumbs and layer buttons into a menu.

## 🛠 Fixes

- A note no longer shows the unsaved dot (●) right after opening; `Cmd+S` / `Ctrl+S` saves at once and clears it.
- Text typed into a new or empty note is no longer discarded, and typing no longer resets the text or stops autosave.
- Tabs no longer slide under an unpinned side panel.
- Opening or switching to a canvas or sketch no longer shows a false crash-recovery prompt or marks it unsaved; empty old drafts are removed.
- Canvas cards no longer show through other layers.
- Notes attached to canvases and sketches save again.
- Opening Excalidraw no longer crashes the app; if the sketch fails, only its area shows an error with a retry.
- "Loading rows…" no longer hangs, and fast trackpad scrolling no longer floods the database with requests.
- Deleting a database or folder closes its tabs and no longer shows "File deleted outside Amby"; a missing database shows "Database not found".
- "View revision conflict" no longer appears when you rename, change or delete a view, and "database was not found" no longer appears on start.
- Settings open inside the main window when a separate Settings window cannot be created.

## For developers

- SQLite is a rebuildable index for database queries and paging; opening or reindexing a vault no longer modifies database files.
- The database engine has typed queries and paging, backend filters and sorting, incremental updates, saved views, formulas and chart aggregations.
- Frontmatter keys resolve as `yamlBinding.key` → `propertyId` → case-insensitive `storageKey` → `name`; `amby-*` keys are reserved.
- A database stabilization audit and a staged database plan were added.
