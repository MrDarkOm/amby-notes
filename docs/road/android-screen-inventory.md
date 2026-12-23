# Android screen inventory

Review draft for 0.1.11 · 16 December 2026 · desktop reference `b2e844ae`

This inventory follows the 14 December revision of [the mobile plan](mobile.md).
It proposes navigation for review before drawing the light and dark mockups.
A second approval covers the clickable prototype before anyone builds the mobile shell.
The browser is the design and testing environment. Android is the delivery target.

## Decisions for the owner

| Decision                  | Options to compare                                            | What changes on screen                                                          |
| ------------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Enter editing             | Tap text or use an explicit Edit action                       | Cursor placement, link taps and the first keyboard transition                   |
| First capture destination | Inbox or daily note                                           | New note versus append, destination label and missing daily note handling       |
| Features beyond notes     | Read-only database lists and cards, optionally tasks or graph | Home shortcuts, search results and unsupported-item actions                     |
| Vault location            | App storage first or shared folder support from launch        | First-run choices, permissions and recovery when the folder becomes unavailable |
| Attachments               | Download all or fetch when opened                             | Initial download estimate, offline placeholders and storage controls            |

No option here selects a storage policy. The shared folder option needs a separate
filesystem feasibility check. A missing attachment must remain distinguishable from a
file that has never been downloaded.

### Owner decisions · 2026-12-16

The owner approved the navigation and screen map below as the basis for the mockups.
The mockups still pass their own approval before any mobile shell code.

- **Enter editing:** tap the text. A link tap follows the link and a scroll never places
  the cursor. Reading mode sits in the note menu.
- **First capture destination:** a new note in an Inbox folder, never an append to the
  daily note. Each capture is its own file, so it cannot conflict with a desktop edit.
- **Features beyond notes:** read-only database lists and cards. Canvas, Sketch and
  Workshop items show the desktop-only card.
- **Vault location:** app-private storage first. A shared folder remains a later,
  separate experiment. The W5 emulator smoke passed index, save, watcher, conflict and
  recovery checks in app-private storage.
- **Attachments:** images download automatically and other files when opened.
  Show a not-yet-downloaded file differently from a missing one.

## Navigation

Home, Notes, Capture (+), Search and More sit at the bottom. Capture opens over
the current view and returns there. Retain each tab's path and scroll position.
Back dismisses the keyboard, then the active menu or sheet, then the current
screen. Restore focus to the control that opened a sheet. A note reached from
search returns to the same results. Show a short path in folders with a way to
read the entire path. Hide the bar while reading and reveal it from the header.

Keep the sync state visible as text plus an icon. Distinguish pending changes,
offline work and conflicts. Opening a local note must work without the server.
Rescan on foreground entry. Trigger sync on open, resume and explicit refresh.
Use the desktop [save rules](../../src/components/workspace/autosave/MAP.md)
for drafts, serialized writes and external edits. Follow [notice rules](../notices.md)
for localized messages and a single announcement.

## Screen map

The links identify desktop behavior to inspect. They do not imply that a desktop
component can be mounted unchanged on a phone.

| Surface and entry     | Main action and return                                                                                                            | State to show in the prototype                                                               | Existing behavior                                                                                                                                  |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| First launch          | Create a local vault or choose server and sign in. Back returns one step.                                                         | Offline local creation, bad credentials, recovery code verification and interrupted download | [Session](../../src/components/workspace/vault/use-vault-session.ts), [wizard](../../src/components/workspace/sync/connect-wizard.tsx)             |
| Home                  | Open daily, recent, pinned or favorite notes. Return to the same group.                                                           | Empty vault with a first-note action, pending uploads                                        | [Favorites](../../src/components/workspace/use-icons-favorites.ts)                                                                                 |
| Notes and folder      | Enter a folder or open a note. Long press opens rename, move, favorite and trash actions.                                         | Empty folder, name collision and unavailable location                                        | [Folders](../../src/components/workspace/folder-view.tsx), [tree](../../src/components/workspace/tree/tree-row.tsx)                                |
| Read and edit         | Read full width, follow links, enter editing by the approved gesture. Back hides the keyboard before leaving.                     | Draft pending, save failed, external edit while dirty, source-only content                   | [Editor](../../src/components/workspace/editor/MAP.md), [Markdown](../markdown-compatibility.md)                                                   |
| Capture               | Focus the editor, display the destination, allow a folder choice and attach a photo. Return after save.                           | No destination, unavailable attachment and unsaved draft on cancellation                     | [Storage](../../src/lib/storage/MAP.md)                                                                                                            |
| Search                | Focus the field, filter by folder or tag, open a result and restore the query on return.                                          | No recent searches, no matches and partial indexing                                          | [Search](../../src/components/workspace/search-modal.tsx)                                                                                          |
| Note details          | Open properties, outline, backlinks or history from the note menu. Close back to the same block.                                  | Simple property fields, unsupported values preserved, empty history and restore preview      | [Panels](../../src/components/workspace/MAP.md), [history](../../src/components/workspace/panels/history-panel.tsx)                                |
| Notices               | Open the note's cards from its header or app-wide notices from More.                                                              | One actionable card per cause, including recovery and remote changes                         | [Note cards](../../src/components/workspace/note-notices/note-notices.tsx), [centre](../../src/components/workspace/notices/use-notices-centre.ts) |
| Conflict              | Stack versions vertically. Select one or both for each block, review the result, then finish.                                     | Unresolved choices survive inspection. Back leaves the conflict unresolved.                  | [Comparison](../../src/components/workspace/sync/compare/block-compare.ts)                                                                         |
| Sync and devices      | Inspect pending work, refresh, manage the connection or disconnect the phone while keeping files.                                 | Offline, paused, quota, recovery and conflict states                                         | [Sync settings](../../src/components/workspace/sync/sync-settings.tsx), [port](../../src/lib/sync/sync-port.ts)                                    |
| More                  | Open appearance, text size, capture preferences, sync, trash or About. Restore from trash to the original location when possible. | Empty trash, restoration collision, unavailable options                                      | [Settings](../../src/components/workspace/settings-dialog.tsx), [archive](../../src/components/workspace/panels/archive-panel.tsx)                 |
| Database, if approved | Browse lists and cards, open a record and return to the same position.                                                            | No records, unavailable projection and retry without an incomplete relation list             | [Query lifecycle](../../src/components/workspace/database/use-database-query.ts)                                                                   |
| Desktop-only content  | Offer a copyable link for a canvas, sketch or workshop item. Back returns to the list.                                            | Explain availability without enabling edits or conversion.                                   | [Module capabilities](../../src/lib/modules/MAP.md)                                                                                                |

## Interaction checks for the mockups

- A scroll never places the cursor. Keep the active line above the keyboard and
  formatting strip. Move slash commands and wiki suggestions into reachable sheets.
  Keep Source under the note menu.
- Stack columns visually without rewriting the file. Limit horizontal scrolling
  to wide blocks. Give every drag operation a menu equivalent.
- Check 44 × 44 minimum touch targets, 8 units between adjacent targets and
  16 px minimum input text. Test large type, focus order, TalkBack labels,
  reduced motion and both themes. Do not rely on color to signal sync failure.
- Review the notice trigger and conflict wording against the current desktop
  behavior. Use neutral version names when authorship cannot be established.

## Proposed review sequence

Start with ten frames in both themes. Walk through first launch, Home, folder,
note, keyboard editing, capture, search, note details, conflict and sync. Show
notices and interrupted work as alternate states of these frames. Verify Back,
resume and an offline edit in the clickable prototype before implementing A1.
The Android emulator and phone checks remain open until A2 can boot.

### Owner decisions · 2026-12-17

After reviewing the prototype the owner changed the navigation. This supersedes the earlier bottom bar.

- The bottom bar becomes a floating island, as in Telegram and Obsidian mobile. There is no Home button.
- The island holds Search, Create and Menu. Create opens a chooser (note, folder and other items). Menu leads to
  Settings and other app-level items.
- The header holds Back and Forward buttons.
- Swiping left or right opens a side panel. Panels have no dock buttons or dock panels.
- In a note the bottom bar also returns when scrolling up, not only after tapping the header.
- Only Obsidian's section switcher is taken: one rounded button at the very bottom of each panel shows the current
  section and opens a list of that panel's sections, Graph included; long-press moves a section to the other panel.
- Panel sections mirror the desktop panels, each with the desktop search field on top. The Files filter holds the
  desktop view options. The vault choice appears only in Files.
- One sync icon carries a dot for events; tapping it opens the details. Create → New note opens a blank note; quick capture is dropped for now.
- The app starts on the last note; Settings offers "last note" or "file list".
- The island adapts: in a note it adds Undo and Redo. The Menu button uses the desktop settings icon, and labels
  drop when space is tight. Note actions live in the bottom Menu, with Settings, Sync and Help as an icon row at
  its bottom. There is no Trash; Archive is a panel section.
- Keyboard toolbar order for now: Undo, Bold, List, Task, Link, Photo, Heading, /, Indent, Redo; Hide on the right.
- More detail will be agreed before shell code. The Д.8 approval point still applies.

## Shell inventory · 23 December 2026

What the shell built from the decisions above actually offers. **Available** means it works on the
phone, **read-only** that content is shown and cannot be changed, **hidden** that no control for it is
drawn. Evidence: phone browser tests in [tests/e2e/mobile](../../tests/e2e/mobile) (`e2e:` below, run with
`npm run test:browser:phone`), unit tests (`unit:`) and code. None of it was run on an emulator or a
phone for this inventory.

### Notes

| Action                                                  | State     | Evidence                                                                         |
| ------------------------------------------------------- | --------- | -------------------------------------------------------------------------------- |
| Create a note, folder, template note or daily note      | Available | `create` sheet in `mobile-layout.tsx`; e2e: `shell-smoke` (two notes, undo/redo) |
| Edit by tapping the text, undo/redo, keyboard toolbar   | Available | e2e: `shell-smoke` (undo/redo), `keyboard-toolbar`                               |
| Reading lock in the note menu; links still open         | Available | e2e: `shell-smoke` (search, then reading switch)                                 |
| Favorite, open in new tab, rename, archive (note menu)  | Available | `phoneActions` in `mobile-layout.tsx`; unit: `mobile-islands`                    |
| Source mode, split, export, move, merge, layers, delete | Hidden    | `phoneActions` allow-list; e2e: `shell-smoke` (no `view-source`)                 |
| Rename, clone, archive, delete from a Files row         | Available | long press in the Files panel; `tree-row.tsx`                                    |
| Attach a canvas, sketch, database or note layer         | Hidden    | `side-panel.tsx` passes no handler; e2e: `inventory` (no canvas or sketch)       |
| Search by name and text, filters, recent queries        | Available | e2e: `shell-smoke`; unit: `mobile-search-screen`                                 |
| Properties, links, history, attachments (right panel)   | Available | `mobile-panels.ts`; e2e: `shell-smoke` (move a section)                          |
| Note text size (Settings, Editor)                       | Available | `note-text-size.ts`; e2e: `inventory` (applies and survives a relaunch)          |
| Scroll position and caret after tabs, rotation, restart | Available | e2e: `position`                                                                  |

### Databases

| Action                                                   | State     | Evidence                                                                  |
| -------------------------------------------------------- | --------- | ------------------------------------------------------------------------- |
| List databases, open one, switch views, search, scroll   | Read-only | `databases-panel.tsx`; e2e: `inventory`                                   |
| Open a record as a note page (title or card)             | Available | unit: `database-workspace` (phone)                                        |
| Edit cells and cards, rename or delete records, drag     | Hidden    | `readOnly` in `database-workspace.tsx`, `linked-view-pane.tsx`; unit, e2e |
| New record, view management, filter, sort, view settings | Hidden    | same; unit: `database-workspace` (phone); e2e: `inventory`                |
| Database rename, icon and lock                           | Hidden    | same                                                                      |
| Create a database                                        | Hidden    | `side-panel.tsx` passes no `onNewDatabase`; `files-panel.tsx`             |
| Record property values in the note's Properties panel    | Available | "simple property fields" of the screen map; `info-database-rows.tsx`      |

The same holds for the Properties panel of a database and of a record (its columns, not its values)
and for a database shown inside a note: unit `info-panel`, `linked-database` (phone). Saved filters
and sorts of a view still apply. Column headers are plain text. A table row keeps the row menu
(a long press opens it) without changing the record's icon. The Files panel still renames and deletes
the folder of a database, as any folder. Not checked on a device: whether the documentation link
opens the browser.

### Canvas, sketch and Workshop

| Action                                          | State  | Evidence                                                                                            |
| ----------------------------------------------- | ------ | --------------------------------------------------------------------------------------------------- |
| Open a canvas, sketch or plugin (Workshop) item | Hidden | desktop-only card with copy-link and back; e2e: `shell-smoke` (sketch); unit: `single-pane-content` |
| Create a canvas or sketch                       | Hidden | e2e: `inventory`; the New tab screen shows an inactive "Desktop" row                                |

Known gap: a note whose saved active layer is a canvas or sketch would still mount that editor. The
phone offers no control that sets such a layer.

### Graph

| Action                                      | State     | Evidence                                                                   |
| ------------------------------------------- | --------- | -------------------------------------------------------------------------- |
| Open from the section switcher, open a note | Available | `side-panel.tsx` (only when the Graph module is on); `single-pane-content` |
| Graph without the module                    | Hidden    | same                                                                       |

### Plugins

| Action                             | State  | Evidence                                                             |
| ---------------------------------- | ------ | -------------------------------------------------------------------- |
| Install, update, remove, configure | Hidden | Settings, Plugins is one explanatory card (`mobile-settings-screen`) |
| Tabs contributed by a plugin       | Hidden | desktop-only card; unit: `single-pane-content`                       |
| Built-in module switches           | Hidden | Settings, Built-in modules is one explanatory card                   |

### Shell behavior

| Check                                             | Evidence                                                                 |
| ------------------------------------------------- | ------------------------------------------------------------------------ |
| 360 × 640 and 412 × 915 screens                   | e2e: `inventory`, `shell-smoke` (320, 360 and 390 wide)                  |
| Menus, sheets and settings fit in all 13 locales  | e2e: `inventory`                                                         |
| System bar insets                                 | unit: `native-insets`; screenshots with a simulated 32/48 bridge         |
| On-screen keyboard (imitated by a shorter window) | e2e: `keyboard-toolbar`                                                  |
| Back order, never finishing the activity          | unit: `back-stack`, `use-android-back` (the browser has no Android Back) |
| Drawers, tab strip and tab grid                   | e2e: `shell-smoke`                                                       |

Not provable in a browser: real system bars and keyboard, the Android Back gesture, the launcher icon,
opening the documentation link, TalkBack and performance.
