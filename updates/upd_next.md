# Amby — Next version

## What's new

- **Sync:** custom icons and favorites now sync between devices. They move from the device-only session file into `.amby/icons.jsonl` and `.amby/favorites.jsonl` once, with a backup; older Amby versions no longer see them in a vault opened by this version.
- **Folders:** rename a folder right from its title on the folder page.

## Fixes

- **Properties:** the "old version of Amby" card in a note's notices goes away by itself after the automatic check and can be dismissed with "Got it"; notes that need a choice stay visible. Failed checks are now logged.
- **Block menu:** only one submenu is open at a time; opening "Turn into", "Align", "Caption and alt text" or the callout emoji closes the one that was open.
- **Block menu:** submenus now get the same blurred glass as the menu itself instead of plain transparency (most visible on Windows).
- **Tabs:** an open folder tab follows its folder when the folder is renamed, and a tab whose folder is gone says so instead of showing an empty page.
