# Amby 0.1.10 — December 7, 2026

Amby 0.1.10 adds a first-launch wizard, a Plugin Store and 11 interface languages. It also brings a ready-to-use Task board and expands what people and agents can do from the command line.

## ✨ Highlights

- **Set up Amby on first launch.** Choose Minimal, Standard or Writer, then make the starting set your own by switching modules on or off.
- **Install plugins from Settings.** Download the signed Creative Workshop from the Plugin Store, or add community plugins from a ZIP, package file or GitHub. Community installs require a security confirmation, and the global switch starts off.
- **11 more interface languages.** Choose one in the welcome wizard or in Settings → Appearance.
- **A friendlier command line.** Get help in English or Russian, use shell completion, and read, edit or restore notes from the terminal.
- **A ready-to-use Task board.** Start with statuses, assignees, labels, dependencies, board and table views, and a task template. Agents can use names and claim tasks with a guarded change.

> **Important for Creative Workshop users.** The Creative Workshop now downloads separately in packaged builds. If you previously enabled the Workshop and need the package, look for “Needs download” and select **Download** in Settings → Plugins. Your Workshop files stay in the vault.
>
> **Important for MCP clients.** Creating a database row now applies the default template and rejects an existing title unless you explicitly allow duplicates.

## 👋 Welcome and presets

- **First-launch choices.** Pick your language, starting set, theme and accent, and optionally sign in to sync. Skip starts with Standard modules, the standard theme in System mode, a rose accent and sync off.
- **Writer starting set.** Start with the Creative Workshop, databases, templates, history, tags, links and favorites. Graph, AI and drawing start off.
- **My preset.** A vault without workspace settings starts from your welcome choice. Module switches edit that preset directly, and applying a preset updates the modules in order.
- **Existing presets.** Vaults using a built-in preset move to an editable copy on open, with their layout and module choices preserved and a backup saved. New presets can start from your current modules or from a starting set.
- **Compact startup window.** Welcome, loading and the vault picker share a centered window. Opening a vault restores your workspace window size. Windows and Linux also keep the intended window title.

## 🧩 Plugins

- **Plugin Store.** Install, enable and update compatible official plugins from Settings → Plugins. Existing installed packages are kept, and plugin updates and removal preserve vault files.
- **Store installs in released builds.** Official plugins from the store install and start in packaged builds: an empty upper version bound no longer reads as incompatible, and signature checks work inside the app window.
- **Plugin wording.** Install, update and removal messages say “plugin” for store plugins, in every interface language.
- **Workshop actions.** Presets that need the Workshop, including Writer, offer a download. Workshop pages can also offer Install or Enable when the plugin is unavailable.
- **Workshop files.** With the plugin inactive, its folders and notes open as ordinary vault content. Its panels, tree icons and editor mentions return when the plugin is enabled.
- **Community plugins.** “Add your own plugin” accepts Amby ZIP and package files or GitHub repositories. GitHub installs can check for updates, and installed community plugins are marked “Third-party.”
- **Third-party plugins switch.** Turn the switch off to stop all community plugins while keeping them installed.
- **Safe mode.** The app skips plugins in safe mode. A plugin that fails to load or activate shows a warning, and Amby remains usable.

## 🪶 Creative Workshop

- **Choose where the lists live.** The feather button switches between files and the Workshop in the file panel by default. In Workshop settings, you can give the lists their own “Workshop tree” dock button.
- **Workshop navigation.** The “Workshop” dock button opens the main Workshop page. Links to the Workshop tree open it in your chosen panel. Saved layouts move the old Workshop panel to that location when reopened.
- **Complete Workshop styling.** The plugin ships the styles its views use, so story lists, notes boards and galleries keep their grid layout.
- **Workshop search.** The lists, story headers and search results use tree rows. In the file panel, the same search covers files and the Workshop.

## 🌍 Languages

- **New interface languages.** German, Spanish, French, Italian, Polish, Brazilian Portuguese, Turkish, Ukrainian, Japanese, Simplified Chinese and Korean.

## ⌨️ Command line

### Help and everyday use

- **Command help.** `amby --help` is a compact overview, and `amby <command> --help` or `amby help <command>` explains one command with its options and examples. The CLI follows the language chosen in Amby or in Windows.
- **Usage errors.** Errors say which option or argument is wrong and offer the closest match; options accept both `--option value` and `--option=value`.
- **Terminal tables.** In a terminal, database rows, properties, note info, search results, `doctor` and history line up in columns; redirected output keeps its exact tab-separated format for scripts.
- **Shell completion.** `amby completions` prints completion scripts for PowerShell, bash, zsh and fish.
- **Vault diagnostics.** `amby vault current` prints the vault path, and `amby doctor` checks the vault, the connection to the open Amby, the modules and the index.

### Reading and editing notes

- **Markdown viewer.** Open a note, file or piped text with search and Russian-layout keys. Options show properties, print the formatted note or turn on mouse scrolling.
- **Edit in your own editor.** The command preserves properties and encoding, skips unchanged notes and refuses to overwrite a concurrent edit.
- **Work by section.** List headings, read a section, or append, replace and check off items by heading. Section edits preserve encoding and line endings, save a history version and support a dry run.
- **Exact fragment edits.** Replace a fragment without sending the whole note. Note commands also accept paths without the Markdown extension.
- **Read attachments.** Print text attachments, stream raw bytes or show a file description in the terminal.
- **Note history.** `amby history list`, `show` and `restore` browse saved versions and restore one, keeping a copy of the current text first.

### Databases

- **Database rows and views.** `amby db` lists, shows, filters and sorts rows, creates rows, databases and views, sets and links values with guards, deletes rows to the trash and reads long text from a file. Every change supports `--dry-run`.
- **Database structure.** Add fields, options and relations, or rename databases and fields. Unsupported option names still trigger a message, with instructions when the field has no options yet.
- **Agent instructions.** Use “Copy instructions for an agent” to get commands tailored to the database.
- **Short keys.** Give rows a short identifier in a text field named `Key` or `Ключ` and use it in commands. Duplicate keys are reported as ambiguous.
- **Clearer errors.** Invalid row titles name the unsupported filename characters, and guarded edits explain when a cell has already changed.
- **Archive paths and titles.** Archive and restore report the real archive path, and relations to archived tasks show their titles.

### Modules and Workshop

- **Module switches.** Change the active workspace’s modules from the terminal, preview dependency changes and see the same switches in Amby, MCP and the AI panel.
- **Workshop commands.** List and inspect workshops and stories, create workshops, sections, stories and text pages, and update Workshop names and tags, including while Amby holds the vault.
- **CLI and MCP guide.** The English and Russian user guides include worked examples for the CLI and MCP. The database guide pairs CLI steps with the corresponding MCP calls.

## 🤖 AI panel and MCP

- **More tools in the AI panel.** Browse attachments, templates, the archive, workshops and other vault content using the enabled modules.
- **Write previews.** Proposal cards show a diff or summary and affected files. A proposal expires if those files change, and note edits and creation from templates or daily notes can be undone.
- **Approval modes.** Automatic can apply content edits. Moves, renames, restores, bulk edits and database structure changes pause for approval unless you choose Without stops. Deletion and recovery always pause.
- **MCP edits.** Edit sections by heading with folder-scoped write access, guard appends and guard or batch database edits, and preview changes to rows, fields, options, databases, views and relations.
- **MCP guides and recovery.** Read the database guide, limit the number of history versions returned, or recover interrupted operations with write access to the whole vault. Read-only sessions hide write tools.
- **Cursor disconnect.** Disconnecting removes Amby’s MCP entry and preserves other servers.

## 🗃 Databases

- **Task board.** Status (To Do, In Progress, Review, Done), Assignee, Labels, Depends on / Blocks and Session, a Board view grouped by Status, a Table view and a task template, named in your language.
- **Default status.** Pages without a stored status appear and count in the default lane without rewriting their notes.
- **Default templates.** Every "add a page" button, including a board column's "+", starts from the default template.
- **Side and center peek.** The peek shows the full note header, you can drag it wider, and side panels follow the peeked note. Rows can also open as a full page or in a new tab.
- **Select and Status.** Sorting by Select or Status follows the order of the options, option names match in any case, and a wrong option is refused with the list of valid ones.
- **Cell values.** A value a property cannot read is no longer mistaken for an empty cell, and a new row keeps every value it was given.
- **Pasted numbers.** Number cells accept pasted digit groups such as `1 000` and `1,000.5`.
- **Ungrouped boards.** A board without a Status or Select property shows its setup hint above the board.

## 🗂 Interface

### File panel and tabs

- **One scroll area.** Bookmarks and files scroll together, and their section headings match the file rows.
- **Arrange sections.** Drag the headings or use the arrow keys in Panel settings. The gear also lets you hide sections, toggle the panel’s Create shortcut or restore the default order. Press Escape to cancel a drag.
- **Switch views.** The header names the current view. Use the bookmark or feather button to switch views and press it again to return to files.
- **Tree options.** The menu beside search combines sorting, filtering, auto-revealing the current file, and folding or unfolding all folders. A dot marks active filters or a changed sort order.
- **Create from the header.** The pen button opens the Create dialog even with the file panel closed. Right-click for shortcuts. Workshop creation tiles, including “Reference item,” appear when the plugin is enabled.
- **Steadier panels.** Opening the file panel and folding folders respond faster. Returning from Bookmarks or Workshop restores the files view with its scroll position and rows.
- **Steadier tabs.** A loading tab shows its page card immediately and adds a spinner for longer waits. The tab strip and page corner move with the side panel, and the note text stays steady.
- **Sharper controls on Windows.** The multi-note icon is easier to read at small sizes, and rows and controls stay sharp during hover and press feedback.
- **Dock buttons.** Saved shortcuts for disabled modules stay hidden until those modules are enabled.

### Navigation

- **New tabs.** Middle-click opens files, favorites, search results, links, tags and graph nodes in a new tab.
- **Name sorting.** Names sort numbers naturally, then Latin before Cyrillic, in the file tree, folder view and tags.
- **Keyboard focus.** Focus rings appear only while navigating with `Tab`, and closing a dialog returns focus to where you were.
- **Folder tabs.** A folder opened in a tab sits on the same panel as a note, and the file tree keeps its scroll position when folders open and close.

## 🎨 Appearance and settings

- **Accents in notes.** Links, inline code and tags follow your accent choice with readable contrast in light and dark themes. Rose is the default for new settings, and saved accents carry over.
- **System theme mode.** Catppuccin and Material Gruvbox can follow the system’s light and dark appearance, including during first launch.
- **System context menu.** The Debug switch exposes the system menu where Amby has no menu of its own. It starts off and applies to all windows immediately.
- **Start over.** Settings → About can reset local app settings and integrations, with options for sync sign-out, AI connections and pre-sync backups. Vaults and installed plugins are preserved.
- **Reset safeguards.** Start over is available once active writes and sync finish and you resolve unsaved edits or recovery drafts.

## 🛠 Fixes

- **Workspace undo.** Undo removes the card you just added. Outside text fields, `Ctrl+Z` can undo recent moves, renames, restores and deletions.
- **Vault switching.** Switching vaults releases the previous vault, so the command line no longer reports it as busy.
- **Windows shortcuts.** `Ctrl+P` reliably opens Quick Open, and the Print command has been removed. Shortcuts, including Redo (`Ctrl+Y`), work on any keyboard layout.
- **Windows saves.** Saving on Windows retries when another program briefly holds a file.
- **Deleting notes.** Deleting an open note no longer asks about unsaved changes that are already saved.
- **Shared vault access.** Commands wait briefly for another agent to finish using the vault.
- **Windows display.** Sharper rendering on high-DPI screens, and the settings window comes back in front when Amby is restored.
- **Plugin Store downloads.** Installing the Creative Workshop from the store works in packaged builds, including the 0.1.10 betas, and a missing release no longer shows as a version mismatch.
- **Tabs.** The active tab joins the page below it without a visible seam.
- **Long menus scroll.** Drop-down lists such as the interface language list scroll inside compact windows, so every option can be reached.

## 🔒 Security

- **Dependency updates.** Updated app and sync libraries to address security advisories.

## For developers

- **Plugin API.** `@amby/plugin-api` v1 includes testing helpers and a community starter. Plugins can ship scoped CSS, register their own translations, and build Tailwind utilities against the shared Amby theme preset.
- **Plugin repositories.** The Creative Workshop builds and releases independently in `AmbyNotes-CreativeWorkshop`. `AmbyNotes-Plugins` hosts the registry, and the store selects releases compatible with the app and API.
- **CLI and MCP contracts.** JSON stays at schema version 1. MCP accepts names for database operations and supports creating Task boards and views. Property writes save history when history is enabled. Text and section edits always save a version.
- **CI and documentation.** Updated GitHub Actions, restored sync dependency auditing, expanded tool parity and tree coverage, and refreshed the English release notes archive.
