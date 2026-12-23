# Amby 0.1.10 — December 13, 2026

A first-launch wizard, a plugin store, 11 new interface languages and a refreshed look. Amby is also faster and lighter with large vaults, and the Task board, the command line and the AI tools do much more.

## Highlights

- **Plugins.** Browse official and community plugins with their GitHub README, install them in one click and keep them updated automatically.
- **First launch.** Pick a language, a starting set (Minimal, Standard or Writer), a theme and an accent.
- **New look.** Calmer colours, a theme editor and optional glass styles.
- **11 new languages.** German, Spanish, French, Italian, Polish, Portuguese (Brazil), Turkish, Ukrainian, Japanese, Chinese and Korean.
- **Faster with large vaults.** Database search, saving long notes and opening a vault take less time, and many open tabs use far less memory.

> **Before you update.** The Creative Workshop is now a plugin: if it shows **Needs download** in Settings → Plugins, select **Download**. Your Workshop files stay in the vault. Custom themes move to a new format once, with a backup.

## What's new

### Plugins

- **Browse** in Settings → Plugins: search, filter official or installed plugins, and see version, author, size, last update and the README as GitHub shows it.
- **One place for actions:** install, update, open settings, turn on or off, remove or share a plugin. Check all updates at once or turn on automatic updates.
- **Community plugins** from the store, a ZIP or GitHub. They are marked “Third-party” and ask for consent once.
- **Safe mode** turns off every plugin without removing it.

### Writing

- **Creative Workshop** has its own dock button and panel, with search across all its lists.
- **Editor:** type `/` → Date to insert today’s date; highlight text with `==text==` or `Mod+Shift+H`.
- **Task board** with status, assignee, labels and dependencies, a board and a table view, and a default template for every new page.
- **Databases:** a wider, resizable peek, sorting by option order, and pasted numbers like `1 000`.
- **Database pages** open at full width like Notion: tables and boards start in line with the title and scroll out to the window edge, boards scroll as one, and the last rows clear the status bar.
- **Boards** get a Status property automatically when a database has nothing to group by.

### Interface

- **One frame** for the panels and editor, dock tabs joined to their panels, and the same buttons, menus and fields everywhere.
- **File panel:** bookmarks and files in one scroll area, sections you can reorder or hide, and one menu for sorting and filtering.
- **Middle-click** opens files, links, tags and search results in a new tab, and `Cmd+Shift+T` (`Ctrl+Shift+T` on Windows and Linux) reopens a closed tab with its history.
- **Settings** opens inside the main window: drag it, resize it from any edge or maximize it, and it remembers where it was. Search finds every setting by name or description, even with a typo.
- **Settings also has** a theme editor with 18 primary colours, glass styles (off by default, marked Experimental), and Start over to reset the app without touching your vaults.
- **Default widths** for notes and for databases in Settings → Interface; About shows the version next to Updates.
- **Quieter tooltips:** a label shown in full no longer repeats itself, and tooltips on wide rows appear by the pointer.

### Command line, AI and MCP

- **Friendlier CLI:** help in English or Russian, clear errors, aligned tables and shell completion.
- **Notes from the terminal:** read, edit in your editor, work by section, view history and restore versions.
- **Databases and the Workshop from the terminal:** rows, views, fields and relations, all with `--dry-run`.
- **AI panel:** more vault tools, previews of every change, and approval modes that always stop before deleting.

## Fixes

- **Windows:** `Ctrl+P` and shortcuts work on any keyboard layout, saves retry when a file is briefly locked, the Recycle Bin is checked before deleting, and high-DPI screens are sharper.
- **Saving:** changes made with the mouse alone always reach the file, and the slash menu inserts the block you picked even when Enter follows at once.
- **Undo** removes a card you just added and can undo moves, renames (also letter case only), restores and deletions; it never overwrites a file that appeared in the same place since.
- **Vaults:** switching vaults releases the previous one, so the command line no longer reports it busy.
- **Notes:** deleting an open note no longer asks about changes that are already saved, and a required Status can no longer be cleared.
- **Plugins:** the Creative Workshop downloads even when the plugin registry is unreachable, simultaneous installs no longer lose a change, and a plugin is turned off only after three failed starts in a row.
- **Command line and MCP:** section edits leave headings inside comments and code examples alone, files starting with a BOM work, and previewing a version restore writes nothing.
- **Look:** no seam between the active tab or dock and its panel, solid switches under glass, long drop-down lists scroll in small windows, and secondary text is easier to read in Catppuccin Light and Gruvbox Light.
- **Glass:** dark glass on macOS follows the theme and keeps the desktop's tint instead of turning grey over a bright background; submenus open on hover again, and floating cards no longer show the content through.
- **Emoji picker:** no extra dark panel, a visible scrollbar and search fields like everywhere else.
- **Settings backups** of a damaged settings file go to the right vault.
- **Properties:** the "old version of Amby" card disappears once the check is done and has a "Got it" button, so it no longer stays in a note forever.
- **Properties:** a new vault no longer says in every note that its properties were converted to a new format; the notice appears only when values differed.
- **Note notices:** a notice says its title for a few seconds and then folds into a small circle with the icon of its level; point at it to read it again, click it to open the cards.
- **Tabs:** an open folder tab follows its folder when you rename the folder, instead of showing an empty page.
- **Windows:** a file Amby had just created could not be replaced for about a second ("access denied"), so creating Workshop sections, stories and links failed now and then and was rolled back. This no longer happens.
- **Sync:** moving a folder keeps all of its files together when another folder sorts between its old and new names, and the command line's temporary files from a letter-case rename are never synced.
- **Sync:** "Save both" for a conflict no longer adds another copy on every try when the first file is gone.
- **Large vaults:** vaults with more than 32,766 notes are indexed completely, and many changed notes are refreshed in seconds instead of half a minute.
- **History:** renaming or moving a folder that updates links in many notes is much faster and keeps every version safe if Amby stops halfway.
- **Database export:** CSV and SQLite files contain every row of the view you are looking at, not only the rows already on screen. If the data changes during the export or cannot be read in full, Amby tells you and writes no file.
- **Database export:** checkboxes, select, status and multi-select options, the end of a date range, files, related pages and formula and rollup results are no longer left empty. A failed formula or rollup is written as `#ERROR`.
- **Database export:** a property called "Title", or two properties that differ only in letter case, no longer produce a SQLite file that cannot be loaded.
- **Databases:** a filled Files property shows the file names in a table instead of a dash.
- **Databases:** a table reports an error instead of showing incomplete related rows when they cannot be read, and a batch edit that could not save a version can be retried at once.
- **Databases:** if Amby stops while creating a two-way relation or changing related rows, the same action can be repeated afterwards instead of failing.
- **Folders:** a new folder's name can no longer contain `/` or `..`, so it is always created where you asked, including through plugins.
- **File tree:** changing only the letter case of a name outside Amby no longer shows the file twice, and the keyboard works in the tree: `Tab` enters it once, the arrow keys move between folders and files.
- **Pasting:** a pasted link keeps its address even when its text looks like another address, and pictures copied from a browser or a screenshot tool can be pasted on Windows.
- **Pictures:** click beside a picture to put the cursor there and keep typing.
- **Recovery:** a draft restored after a crash is not offered again once it is saved.
- **Recovery:** text typed without a pause now reaches the recovery draft about once a second, so a crash no longer loses everything since the last pause.
- **Recovery:** when a note is open in two windows and one is closed with an unanswered conflict, its text is kept and offered in the window that is still open; typing there no longer deletes it.
- **Editor:** text with underline or colour keeps its link, bold, italic and strikethrough when the note is saved.
- **Pasting:** pictures inside text pasted from Word for the web are saved as attachments; if one cannot be saved, the text is still pasted and Amby says so.

## Security

- Updated app and sync libraries to address security advisories.

## For developers

- **Releases** start with a download table and one-line terminal installers for macOS, Linux and Windows.
- **Plugin API** `@amby/plugin-api` v1 with testing helpers, scoped CSS, translations and the shared Tailwind preset. The Workshop and the plugin registry live in their own repositories.
- **CLI and MCP** JSON stays at schema version 1; MCP can create Task boards and views and preview database changes.
- **Design system** on Tailwind CSS 4.3 with semantic tokens and theme format 2; tests check the text contrast of every built-in theme.
- **Section edits** in `amby-core` use `pulldown-cmark`; dev builds have their own opt-in update channel.
