# Amby 0.1.10 — December 10, 2026

A first-launch wizard, a plugin store, 11 new interface languages and a refreshed look. The Task board, the command line and the AI tools also do much more.

## Highlights

- **Plugins.** Browse official and community plugins with their GitHub README, install them in one click and keep them updated automatically.
- **First launch.** Pick a language, a starting set (Minimal, Standard or Writer), a theme and an accent.
- **New look.** Calmer colours, a theme editor and optional glass styles.
- **11 new languages.** German, Spanish, French, Italian, Polish, Portuguese (Brazil), Turkish, Ukrainian, Japanese, Chinese and Korean.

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
- **Middle-click** opens files, links, tags and search results in a new tab.
- **Settings:** a theme editor with 18 primary colours, glass styles (off by default), and Start over to reset the app without touching your vaults.
- **Default widths** for notes and for databases in Settings → Interface; About shows the version next to Updates.
- **Quieter tooltips:** a label shown in full no longer repeats itself, and tooltips on wide rows appear by the pointer.

### Command line, AI and MCP

- **Friendlier CLI:** help in English or Russian, clear errors, aligned tables and shell completion.
- **Notes from the terminal:** read, edit in your editor, work by section, view history and restore versions.
- **Databases and the Workshop from the terminal:** rows, views, fields and relations, all with `--dry-run`.
- **AI panel:** more vault tools, previews of every change, and approval modes that always stop before deleting.

## Fixes

- **Windows:** `Ctrl+P` and shortcuts work on any keyboard layout, saves retry when a file is briefly locked, the Recycle Bin is checked before deleting, and high-DPI screens are sharper.
- **Undo** removes a card you just added and can undo moves, renames, restores and deletions.
- **Vaults:** switching vaults releases the previous one, so the command line no longer reports it busy.
- **Notes:** deleting an open note no longer asks about changes that are already saved.
- **Plugin store:** installing the Creative Workshop works in packaged builds, and the retired sync module no longer shows up as a third-party plugin.
- **Look:** no seam between the active tab or dock and its panel, solid switches under glass, and long drop-down lists scroll in small windows.
- **Glass:** dark glass on macOS follows the theme and keeps the desktop's tint instead of turning grey over a bright background; submenus open on hover again, and floating cards no longer show the content through.
- **Emoji picker:** no extra dark panel, a visible scrollbar and search fields like everywhere else.
- **Settings backups** of a damaged settings file go to the right vault.

## Security

- Updated app and sync libraries to address security advisories.

## For developers

- **Releases** start with a download table and one-line terminal installers for macOS, Linux and Windows.
- **Plugin API** `@amby/plugin-api` v1 with testing helpers, scoped CSS, translations and the shared Tailwind preset. The Workshop and the plugin registry live in their own repositories.
- **CLI and MCP** JSON stays at schema version 1; MCP can create Task boards and views and preview database changes.
- **Design system** on Tailwind CSS 4.3 with semantic tokens and theme format 2.
