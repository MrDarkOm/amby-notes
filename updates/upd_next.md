# Amby — Next version

- Reopen a closed tab with Cmd+Shift+T on macOS or Ctrl+Shift+T elsewhere. The tab keeps its Back and Forward history, and you can change the shortcut in Settings. A note restored from the trash in the meantime opens with its text.
- Settings → Appearance marks glass as Experimental.
- Saving a long note with many code blocks takes less time.
- Text search in large databases returns results faster.
- Opening a vault no longer reads every note an extra time before loading the index.
- Typing in large notes in Source mode uses less memory between saves.
- Keeping many Markdown tabs open uses less memory. Returning to a tab restores its scroll position and caret.
- Autosaves finish without waiting for the properties panel to refresh. A change that touches only some notes refreshes only their properties panels.

### Data safety

- Formatting and other changes made with the mouse alone are always saved. On a busy computer they could stay on screen without reaching the file.
- The slash menu inserts the block chosen with the arrows even when Enter follows at once.
- Undoing a delete never overwrites a file that has appeared in the same place since.
- Undoing a note drop is refused before anything moves when the folder has gained other files, and it no longer reports a rollback that did not happen.
- Notes of an archived folder are searchable again right after Undo.
- Undo works for a rename that only changed letter case.
- A required Status can no longer be cleared by a value of another type.

### Command line, AI and MCP

- Section edits and checklists follow the Markdown structure: headings in HTML comments and checkboxes in code examples are left alone, and an edit inside an unclosed code block or comment is refused.
- The first heading of a file that starts with a BOM is found.
- Previewing a version restore through MCP writes nothing to the vault.

### Plugins

- The Creative Workshop can be downloaded when the plugin registry is unreachable: the built-in link points at the published release.
- Installing, updating and removing plugins at the same time no longer loses one of the changes.
- Only three failed starts in a row turn a plugin off; a successful start resets the count.
- The plugin list keeps entries and fields written by a newer Amby.
- A refused plugin install leaves no temporary copy behind.

### Interface

- The glass style "Clear" hides the text under menus and dialogs.
- Secondary text is easier to read in Catppuccin Light and Gruvbox Light.
- Compact density: the open dock button stays inside its strip.
- Long database titles and text cells end with an ellipsis; text values line up in the side peek.
- Settings: lists fit long values and number fields no longer show native arrows next to the digits.
- The block grip has an accessible name and opens the block menu with Enter or Space.
- English calls the feature "Sketch" and Russian «Набросок» everywhere; the Archive button is a verb in every language.
- First launch: two-line theme labels are centred.
- Settings: each section opens at the top instead of keeping the previous section's scroll position.
- The browser graph resolves links much faster in large vaults.
- The workspace loads with less JavaScript. Settings, plugin browsing, and the log viewer load when opened.
- Settings opens inside the main window instead of a separate one. Drag it by its top bar, resize it from the edges, maximize it; it remembers its size and position. The search field sits in the top bar, and on macOS Settings stays clear of the window buttons.
- Settings search finds every setting by its name or its description, forgives a mistyped letter in longer words, and lists name matches first.

### For developers

- Section edits use `pulldown-cmark`, already part of the command line, in `amby-core`.
- New tests check the text contrast of every built-in theme and Tailwind spacing values that emit no CSS.
- Dev tags use the package version on dev. The Dev update option requires an opt-in or an existing Dev selection.
- Promotion waits for frozen beta to receive its final tag. Beta carries its own code maps and agent instructions.
- Database benchmarks generate valid select and multi-select values and verify property-search matches.
- The debug health module is no longer part of the startup bundle.
