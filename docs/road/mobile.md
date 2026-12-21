# Amby on the phone: plan

## Delivery status · 20 December 2026

Android is the 0.1.11 mobile target. The merged Tauri shell includes local app-private vaults,
offline editing, attachment imports, draft recovery, foreground refresh and sync. Emulator
runs cover the baseline. Real-device behavior and signed upgrades still require evidence.

- Cards 40–42 cover the [screen inventory](android-screen-inventory.md), lifecycle, keyboard,
  offline data and performance. Check the current shell against the latest owner decisions.
- Cards 43–44 cover signing custody, in-place upgrades and desktop convergence. M09, M12
  and M13 collect owner results. Distribution requires separate approval.
- Shared storage, web, iOS and Telegram are outside this release. See Z08 for later platforms.
  The original design below preserves earlier alternatives. Live cards supersede its schedule,
  proposed controls and open questions.

## Design history · 14 December 2026

- **0.1.11 — the Android app** (Tauri 2). Like Obsidian: a local vault in a folder on the phone, the
  same Rust core as on the computer, sync with the existing engine. Android only: the owner has no
  iPhone, and a version that cannot be used daily is not built first.
- The mobile interface is developed and tested in the browser first, as a development stand, not
  as a product.
- **Later:** the web version (online only, with a sync account), iOS, the Telegram Mini App.

Sync is ready (`GATES_PASSED = true`); the phone connects to it as one more device. The design is
worked out before code and approved separately (section 4). Work with data follows the "tests
first" rule (section 6 of the [sync plan](../sync-plan.md)).

## 1. The main points in brief

- **The phone is a full device, not a window into the server.** It keeps the vault as files, works
  without a network and syncs with the same Э3 engine as the desktop app. One sync client in Rust,
  covered by the existing tests, the simulation and the gates; no second client in TypeScript.
- **Why not a web version first.** A browser on Android or iOS cannot open a folder of files, site
  storage can be erased, and a web client needs its own sync client, encryption in WebAssembly and a
  page that cannot be swapped (О1). That is a separate, later step (section 7).
- **The design is a separate mobile shell, not a squeezed desktop screen.** Shared themes, icons,
  editor, storage and stores; its own navigation, screens and gestures. It is built in the browser on
  the existing browser adapter, then put into the Android app unchanged.

## 2. Promises on the phone

All sync promises hold on the phone as on the computer: the app uses the same engine and the same
vault format.

| Promise                          | On the phone                                                                                                                            |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| О1 "the server cannot read"      | Holds: encryption is native Rust, keys are in the Android Keystore.                                                                     |
| О4 "a full copy on every device" | Holds for notes. Attachments may be kept on the phone only on demand (a setting); a missing attachment is marked and downloaded on tap. |
| О5 "both versions on conflict"   | Holds: the engine's conflict rules, the conflict screen is adapted for a narrow screen (Д.2).                                           |
| О7 "byte for byte"               | Holds: unchanged blocks are written with the same bytes as on the computer (the Live Preview rule from AGENTS.md).                      |

One new risk: Android can kill the app at any moment, including in the middle of a sync pass or an
autosave. Both must survive it; this is tested before code (section 5, А4).

## 3. Step 0. What is needed before starting

- **A reachable sync server.** The existing self-hosted server is enough for the owner's phone; a
  public "Amby server" is not required for 0.1.11.
- **Android tooling on the Mac:** Android Studio, SDK, NDK, an emulator, the Rust target
  `aarch64-linux-android`; the owner's phone with USB debugging.
- **A signing key for the APK**, kept like the other release secrets (never in the repository).

## 4. Mobile version design

The design is done **before code** and passes the owner's stop point (Д.8). Below are the requirements for it.

### Д.0. Principles

- **The phone is for writing, reading and short edits.** Restructuring the vault, databases and canvases stay
  with the computer. The main scenario: take out the phone → in 3 seconds you are writing a thought.
- **One hand, the thumb.** Frequent actions at the bottom of the screen; at the top only the title, "back" and status.
- **It is the same Amby.** The same themes (tokens in `src/themes/`), `IconValue` icons, the note's font and appearance, properties,
  the notice light bulb. But not a shrunken copy of the desktop layout.
- **The data state is always visible:** synced / not sent yet / no network / conflict.
- **Platform habits:** the back swipe from the edge on iOS, the system "back" on Android, `BackButton` in Telegram.
- **An accidental edit is impossible.** Scrolling does not place the cursor or open the keyboard; the cursor is placed
  only by tapping the text (Д.9). This is about convenience and about data: an edit rewrites the block (О7).

### Д.1. Navigation

- Bottom bar: **Home**, **Notes** (folders), in the center the **"+" quick capture**, **Search**, **More**
  (settings, sync, trash, about).
- Screens stack and slide sideways; the folder path is abbreviated in the header, tapping shows all of it.
- Inside a note the bottom bar hides on scroll and comes back with a tap at the top of the screen.
- The desktop version's side panels (backlinks, table of contents, properties) become bottom sheets that
  pull up to half or the full screen.

### Д.2. Screens

| Screen                   | What is on it                                                                                                                                                                         |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| First launch and sign-in | choose a server ("Сервер Amby" (Amby server) / "Свой сервер" (own server)), create a vault on the phone or connect to a sync account; sign in by password or recovery code (QR later) |
| Home                     | daily note, recent, favorites and pinned, the "Входящие" (Inbox) folder, the "not sent" counter                                                                                       |
| Folder                   | a list with icons and edit date, sorting, long press — an action sheet (rename, move, add to favorites, move to trash)                                                                |
| Note                     | full-width text, links open on tap, tapping the text starts editing with a bar above the keyboard (Д.3); "…" — properties, links, history                                             |
| Search                   | a field at the top with immediate focus, recent queries, results by titles and by text, filter by tag and folder                                                                      |
| Quick capture            | an empty sheet with the keyboard; where to save ("Входящие" (Inbox), daily note, a chosen folder) is remembered; photos and attachments                                               |
| Note properties          | a sheet with properties from frontmatter; in the first version, editing simple types (text, number, date, checkbox, tags)                                                             |
| Conflict                 | blocks one under another instead of "side by side", each with "mine / other / both", "Готово" (Done) at the bottom; the same logic as in the desktop Live comparison                  |
| Notices                  | the light bulb in the note header opens a sheet with cards (conflict, changed on another device, recovery draft)                                                                      |
| Sync                     | status and "refresh", account and space on the server, which attachments to keep on the phone, devices, "disconnect this phone" (files stay)                                          |
| Settings                 | theme, text size, where quick capture saves, which attachments to keep on the phone, sync and devices                                                                                 |

Databases in the first version — viewing as a list and as cards; canvas, Excalidraw and the creative workshop —
an "open on the computer" label with a "copy link" button.

### Д.3. Touch editor

- **The bar above the keyboard** — a scrollable strip: undo, redo, "/" block insertion, heading,
  list, task, bold, `[[` link, photo and attachment, indent left and right, hide the keyboard. The set and
  order are configurable.
- **The "/" menu** and `[[` suggestions — as a bottom sheet with large rows, not a small list at the cursor.
- **Blocks:** long press on the handle → an action sheet (up, down, turn into…, copy link to block,
  delete). Dragging is also by the handle after a long press, with haptic feedback.
- **Columns** on a narrow screen are shown one under another; the file does not change.
- **Tables, formulas, code** scroll inside the block; the page does not move sideways.
- **The keyboard** does not cover the cursor: the visible area height comes from `visualViewport`, the line with the cursor is always
  above the bar.
- **Source mode** (CodeMirror) — under "…", not the main one.

### Д.4. Sizes and typography

- Touch targets are at least 44 × 44 pt, with at least 8 pt between neighbors.
- Input fields are at least 16 px, otherwise Safari zooms the page by itself.
- Note text 17 px, line height 1.5, side margins 16 px; text size is in settings (in the app —
  the system font size).
- Insets for the notch and the home indicator (`safe-area-inset-*`; in Telegram — its safe area insets).
- Theme follows the system; contrast is checked in bright sunlight. The desktop version's "Compact" density
  is not applied on the phone.

### Д.5. States and feedback

- The sync icon in the header: a cloud with a check mark, a send arrow, a crossed-out cloud, a conflict
  triangle. Tapping opens a sheet with details and "send now".
- No network — a thin strip at the top, not a window; all notes open and edit as usual, changes wait
  for the network; an attachment not kept on the phone is marked "not downloaded".
- Loading — gray row placeholders, no full-screen spinners. Empty screens explain what to do.
- Errors in plain words and with an action ("server unavailable — edits are saved on the phone").
- Animations of 150–250 ms, "reduce motion" is honored (`src/lib/motion-config.ts`).

### Д.6. Telegram

- Colors: Amby's own theme or "as in Telegram" using its theme colors (a setting).
- The Mini App expands to full screen; while there are unsent edits, swiping down does not close it, and
  closing asks for confirmation.
- Telegram's `BackButton` instead of our own "back" button; we keep our own bottom bar and do not use Telegram's
  `MainButton`.

### Д.7. How it is built in code

- A separate mobile shell (a root component and its own screens), chosen at startup by screen width
  and platform. The desktop `workspace.tsx` does not grow media queries.
- Shared with desktop: storage behind the `src/lib/storage/port.ts` port, Zustand stores, the Tiptap editor,
  autosave and recovery, themes and translations.
- Mobile tokens (touch sizes, insets, font) — in `src/themes/`, strings — in
  `src/locales/resources.ts` in all languages.

### Д.8. Process

1. Scenarios and the screen map (this section) — approval by the owner.
2. Mockups of 8–10 key screens in light and dark themes, then a clickable prototype that opens on a
   phone in the browser. **Stop point: the owner approves the mockups, only then code.**
3. Testing on the owner's Android phone and a narrow Android emulator; with one hand.
4. After each step — phone screenshots in the report, as for the desktop version.

### Д.9. What we take from Obsidian and Notion

We take techniques users are already used to. We do not copy their look or branding.

| Technique                                                                   | From whom | Decision                                                                                                                              |
| --------------------------------------------------------------------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Editing by tapping the text, without a separate mode                        | both      | **take**: tapping the text places the cursor at that spot; scrolling does not place the cursor. No "Edit" button needed (changes Д.0) |
| "New note" is a button in the bottom bar, not one floating over the text    | both      | **take**: "+" in the center of the bar; a floating button covers the text and duplicates                                              |
| The bottom bar hides when scrolling a note, a tap at the top brings it back | Obsidian  | **take**                                                                                                                              |
| Home: recent, favorites, "continue where you left off"                      | Notion    | **take**, plus an "open the last note" setting, as in Obsidian                                                                        |
| Search: before typing — recent notes and queries; title matches first       | both      | **take**                                                                                                                              |
| Bar above the keyboard: block "+", "Aa" style, indent, undo; configurable   | both      | **take**; indent left and right is mandatory in the bar, without it lists cannot be edited on a phone                                 |
| Long press on a block — a menu and dragging                                 | Notion    | **take** (already in Д.3)                                                                                                             |
| Backlinks and table of contents — a separate slide-out panel                | Obsidian  | **take as a bottom sheet**: opened by a button, not only by a gesture                                                                 |
| A side panel from a swipe off the left edge                                 | Obsidian  | **do not take**: it conflicts with the system "back" on iOS and Android, and it cannot be guessed                                     |
| Pull down — the command palette                                             | Obsidian  | **later**, as an additional gesture; everything it does must also be available as a button                                            |
| Tabs as on the computer                                                     | Obsidian  | **do not take**: on a phone the screen stack and "recent" are enough                                                                  |
| Inbox notifications, AI and meetings as separate tabs                       | Notion    | **do not take**: we have one owner; notices are the light bulb (Д.2)                                                                  |

What they lack and what we keep as our own: a note opens instantly from the cache and without a network, the sending state
is always visible (Д.5), a conflict is resolved block by block.

## 5. 0.1.11 — the Android app

### А1. Mobile shell in the browser (no risk to data)

- Built from the approved mockups (Д.8) on the existing browser adapter and the site demo; opened on
  the owner's phone over the local network while it is being built.
- The most labor-intensive part is the touch editor (Д.3).
- Features the phone does not have in 0.1.11 (canvas, Excalidraw, the creative workshop, plugins, AI,
  CLI/MCP) are hidden behind capabilities or shown as "open on the computer", never as broken buttons.

### А2. Rust on Android

- `tauri android init`; desktop-only parts behind `cfg(desktop)`: updater, single-instance, file
  dialogs, child processes, CLI path, MCP, plugin installation, dictation.
- `amby-core` and the sync crates build for `aarch64-linux-android`; the app starts in the emulator
  and on the owner's phone with the mobile shell from А1.
- A spike first, without merging: what does not build and why. The plan for А2 is fixed after it.

### А3. Local vault

- First the vault is a folder in the app's own storage, read and written through the existing
  commands with plain file I/O.
- A vault in a shared folder (`Documents/`, open to a file manager and other apps, as Obsidian does)
  needs the "all files access" permission, which Google Play checks separately; the Storage Access
  Framework gives `content://` addresses instead of paths and does not fit the Rust core. Decided after
  a spike in А3; not required for 0.1.11.
- No file watcher: a rescan when the app returns to the foreground.
- First launch: create an empty vault on the phone, or connect to a sync account and download the vault.

### А4. Sync

- The full Э3 engine: on open, on return to the foreground and on pull-to-refresh; no background sync
  in 0.1.11.
- Sign-in by password and recovery code; keys in the Android Keystore; the state is always visible
  (Д.5).
- **Tests first:** the app is killed in the middle of a sync pass and of an autosave (simulation
  scenarios and native checks); nothing is lost and nothing is applied twice.

### А5. Distribution

- A signed APK attached to the GitHub release; the app checks for updates and offers to download the
  new APK. Google Play ($25 once) later, after the APK has been used for a while.

**Done** when, on the owner's Android phone: a vault is created or downloaded, notes open without a
network, an edit reaches the desktop app and back, a conflict keeps both versions, killing the app in
the middle of sync or of an autosave loses nothing, "disconnect this phone" stops sync without
touching the files.

### Later in the app (not 0.1.11)

Sign-in by QR from the computer (Э2б), "Share to Amby" from any app, unlock by fingerprint, haptic
feedback, background sync, the quick-capture widget, Google Play.

## 6. Later: iOS

The same shell and Rust; Keychain, the Files app, TestFlight and the App Store (Apple Developer, $99 a
year). A vault inside iCloud Drive is not supported (it fights our sync). Needs an iPhone for daily
testing.

## 7. Later: the web version

Amby in any browser, online only, with a sync account; nothing is read from the device's disk. A wide
window shows the desktop workspace, a narrow one the mobile shell from А1.

- **Spike first: the whole Э3 engine in WebAssembly**, not only the cryptography. `sync/core` has no
  Tauri and does I/O only through its ports; if the engine builds for the browser with ports over
  `fetch` and in-memory storage, the web version reuses the tested engine instead of a second client
  in TypeScript. If not, a thin client: the change feed is the tree, a body is downloaded on open, an
  edit is a commit with a base version (Р3), a persistent queue of unsent edits.
- Encryption: the WebAssembly build passes the `sync/vectors/` vectors byte for byte.
- О1 holds only as long as the page code is honest; we say so plainly. Own server: the same Docker
  image serves the page. "Amby server": the page is served separately from the data server, with a
  version number, checksums and a reproducible build; strict Content Security Policy.
- Sign-in needs an account with a plan that allows sync (`sync: true`, appendix Н).

## 8. Later: Telegram Mini App

The web version inside Telegram's built-in browser. The bot is only an entry point and does not see
notes; signing in is the same as in the browser; storage inside Telegram is unreliable — the same
queue rules. Presentation specifics — Д.6. Depends on section 7.

## 9. Order and size

| Step                        | Size   | Risk to data  | Depends on      |
| --------------------------- | ------ | ------------- | --------------- |
| 0. Tooling, server, key     | small  | none          | —               |
| Д. Design and prototype     | medium | none          | —, start now    |
| А1. Mobile shell in browser | large  | none          | approved design |
| А2. Rust on Android (spike) | medium | none          | —, start now    |
| А3. Local vault             | medium | medium        | А2              |
| А4. Sync, kill tests        | medium | high (strict) | А3              |
| А5. Signed APK, updates     | small  | low           | А4              |

In parallel: design (Д) and the Android spike (А2) — they do not overlap in files; then the shell
(А1) while А3 is done.

## 10. Questions for the owner

1. Editing by tapping the text, without an "Edit" button, as in Obsidian and Notion (Д.9). Agreed?
2. Does quick capture save to "Inbox" or to the daily note by default?
3. Besides notes in 0.1.11: databases viewing only — enough? Tasks, the graph?
4. The vault in the app's own storage first, a shared folder later (А3) — agreed?
5. Attachments on the phone: all, or on tap by default?
