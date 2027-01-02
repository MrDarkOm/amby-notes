# Amby — Next version

## What's new

- **Developer tools are opt-in** — On desktop, enable Developer Tools in Settings → Debug to open the inspector. The setting is saved on this device. Turning it off disables the inspector in the main window and all detached notes.
- **Web page tabs on macOS and Windows** — Turn on Browser in Settings → Modules, then press “+” next to the tabs, type a site address and choose “Open in browser”. Any other query can be searched with “Search in browser” (Google by default, or DuckDuckGo or Bing). The module's settings clear cookies and site data or the cache of web tabs, and show the history of visited pages: open or remove an entry, clear it all, or stop recording it. The history stays on this computer, never in the vault and never synced; “Start over” removes it together with the web data. Cookies and cache are kept on this device, apart from Amby's own data (macOS 14 or later, and Windows), and turning off the module closes all its tabs.

- **Android look follows the new design** — Settings pages are redrawn as grouped cards with large rows, and floating buttons lost their borders. Drawer lists use large rows and every empty section says how to fill it. A section's search, sorting and tabs open from the round button beside the section switcher. Note properties are cards, with their own menu for metadata, hidden properties and adding one. Choosing a vault is a card over the drawer, and "Manage vaults" is a full screen.

- **Android workspace folders** — On Android 11 and later, choose or create an empty local folder in the system file picker. Amby works directly in that folder with all-files access. After access is revoked, startup skips the shared workspace. Tap its saved entry to restore access. The private Amby folder remains available without this permission.

- **Faster note opening** — Opening a Markdown note now fetches its text, metadata and properties in one background request with a single disk read and frontmatter parse instead of three separate main-thread calls. Reopening recently viewed notes reuses a bounded cache of parsed documents, and off-screen note images decode lazily.

- **Smoother UI during indexing and search** — Vault reindexing, active-vault refreshes, watcher path refreshes, tag listing, and note search now run on background threads instead of blocking the main window thread, eliminating UI and typing stalls while a vault reindexes.

- **Drafts during Start over and vault switches** — A recovery draft can no longer be written between Start over checking the drafts and deleting them, and a vault switch waits for pending draft saves and removals.

- **Smoother note and database reads during reindexing** — `read_note`, `get_note_metadata`, `get_note_properties`, `query_database`, and `aggregate_database` now run off the main window thread, eliminating UI freezes when they wait behind a vault reindex. Vault tree refreshes and path patches run in a single queue so no update is dropped or applied out of order.

- **Dragging and scrolling** — Tabs, files and board cards follow the pointer without redrawing the whole view on every move. Split panes, database columns, side previews and images save their size on release. Scrolling a long note reuses its outline until the text changes. Moving a picture in the viewer or panning the graph updates only the moving content.

- **Smoother sidebar resizing** — Dragging either sidebar now updates only the panel and its header as the pointer moves. The width is saved when you release the divider.

- **Safer copying and restoring** — “Save a copy” onto the original file no longer empties it, and a copy that fails leaves the older file as it was. Restoring a version now waits, and says so, while the vault still has to finish an earlier operation. Restoring from the trash never replaces a file that has taken the same name, and undoing an unfinished database conversion keeps changes made in the meantime.

- **Clearer notices when something could not be stored** — A picture or file that could not be added now says that the note has not changed and suggests checking the free space and access to the folder. When the note cannot be saved, the warning about the crash safety copy no longer says that the note is saved as usual.

- **Data and devices guide** — A new guide in English and Russian says where notes are kept on a computer and on Android, how to make copies and set up a second device, and what to do about conflicts, read-only databases, plugins and your own sync server. The site and the README link to it, and now say that Excalidraw is a plugin.

- **Updates on Android** — Amby finds new versions by itself and shows them in Settings → Updates, with an Update button and download progress. Android asks you to confirm the installation. Downloads wait for Wi-Fi unless you allow mobile data. Amby now has its permanent app ID, so an earlier test build stays a separate app and its notes do not move by themselves.

- **Settings window on macOS** — Settings has its own close and maximize buttons in the top left corner, like a Mac window. The search field now sits below them, above the list of sections. Windows, Linux and phones keep their layout.

- **New app icon** — Amby has a new main icon: an axolotl in profile with rose gills, white on the dark version and grey on the light one. Each platform has its own drawing: macOS, Windows and Linux tiles with separate artwork at 16, 32 and 64 pixels, full squares for iPhone and iPad, and Android layers that fit round masks, with a single-colour layer for themed icons. The previous main icon stays available as "Legacy" in the icon picker. The Minimal icon is gone; anyone who had chosen it now gets the new one.

- **App icon switching (Desktop & Android, Light & Dark pairs)** — Fixed the Android default launcher icon (replaced the leftover Tauri placeholder with Amby's icon), added full Android 8+ adaptive icons (`mipmap-anydpi-v26`) and `roundIcon` entries for all 3 styles (`default`, `writer`, `legacy`) in both light and dark variants (6 aliases total), and deferred alias switching to `onStop` so OEM launchers do not kill Settings mid-tap. Added desktop App Icon switching under Settings → Appearance with Dark (the default) / Light / Auto (follows the theme, only once chosen) mode for the 3 built-in presets plus custom image upload (PNG/JPEG/WebP/SVG), applying immediately at runtime (macOS Dock, Windows/Linux windows) and persisting to macOS `.app` bundles (`NSWorkspace.setIcon`), Windows Desktop/Start Menu shortcuts, and Linux/Wayland `.desktop` overrides.

- **Canvas templates and Mermaid** — the canvas toolbar has Templates (process, topic map, project overview) and Insert Mermaid. Mermaid import reads chains and quoted labels, names the line it cannot read, and explains when a diagram is not a flowchart. Inserted objects appear in the centre of the visible canvas, and one undo removes them.
- **Note pages from templates** — In a note with pages, “+” → “Page from template” adds a page after the last one, filled from the chosen template. Existing pages stay as they are, and one undo removes the new page.

- **Files in database tables** — A filled Files property now shows the file names in Table instead of a dash.

- **Complete database exports** — CSV and SQLite files now include checkboxes, select, status and multi-select options, the end of a date range, files, related pages and formula and rollup results. Files and related pages are written as paths inside your vault. A cell whose formula or rollup has failed is written as `#ERROR`.

- **SQLite export with similar property names** — A property called "Title", or two properties that differ only in letter case, no longer produce a file that SQLite refuses to load.

- **Android app icon picker** — Added alternate axolotl launcher icons (Writer, Legacy) alongside the main icon, cleaned for full-bleed Android launcher masks, with `<activity-alias>` switching via `MainActivity` and an icon picker under Mobile Settings → Appearance.

- **Mobile header, menu, help, vaults and settings** — Combined the bottom navigation into one compact 48px icon-only floating island (Undo · Redo · Search · + · Tabs `[N]` · Menu) with always-visible disabled Undo/Redo and Back buttons, slimmed the header islands to 44px (with a bell for notifications or a cloud when sync is configured), removed visible title/close headers from bottom sheets, added a full-screen 2-column Tab Overview grid and New Tab screen, merged the side-panel section switcher popup into its bottom pill, reworked the bottom Menu with 2-column panel tiles, a Reading mode lock switch (removing Source mode on phones), and Help / Refresh / Settings tiles, pinned Sync status to the bottom of the Notifications sheet, replaced the native vault dropdown with a custom Vaults sheet, added a mobile Help sheet linking to Android docs with an offline gesture cheat-sheet, and mirrored desktop Settings sections on phones with UI/note font-size sliders and a drag-to-reorder (`⋮⋮`) keyboard toolbar configurator.

- **Mobile note title** — Tap the title to expand the folder path. The title now widens and shrinks smoothly while the text and icons keep their proportions.

- **Android system bars** — Status icons follow the background of your Amby theme, including when Android uses a different light or dark mode.

- **Mobile scrolling** — Amby updates the saved reading position less often during a swipe. Switching notes or sending the app to the background still captures the latest position.

- **Android sync** — Fixed a first-time backup failure that could prevent sync from starting even in an empty vault. Amby now resolves Android’s app data path before looking for a backup that has yet to be created.

- **Interrupted writes** — Archive now shows temporary files recovered after an interrupted save. When Amby finds one older than 24 hours, you can preview it and restore a separate copy beside the original. Deleting the recovery entry requires confirmation.

- **Android secure storage** — If saved credentials stop working, you can reset them in Sync settings. After confirmation, Amby stops sync, signs out locally and clears saved sync and AI keys on this device. Vault files and recovery copies stay in place.

- **Android editing** — A formatting toolbar appears above the keyboard with lists, links, photos, headings, indentation, undo and redo. Returning to a note restores the cursor and scroll position. Restoring a scrolled note keeps navigation visible.

- **Android navigation** — Back closes the current menu, search or panel before leaving the note. At the root it sends Amby to the background. Search uses the full screen and an empty workspace shows the vault files.

- **Mobile recovery and attachments** — Amby writes recovery drafts sooner while typing. Android imports use the file name supplied by the document provider when available. Failed imports show a notice.

- **Returning to Amby on Android** — Amby checks the active vault for missed edits when you return to the app. If sync is running, it schedules a pass using the usual safety checks.

- **Android imports** — Amby can read photos, attachments and JSON settings from Android document providers. A picked attachment can be imported once and only into the vault where you picked it. Failed reads leave no partial attachment in the note.

- **Sync recovery checks** — Added tests for interrupted uploads, downloads and recovery of temporary files. On Android and desktop, the tests stop the sync process during a transfer and after publication. They check that restarting preserves the original in history, creates one new version and keeps unfinished files local.

- **Android controls** — Pull down to dismiss a bottom sheet. The open-tabs list keeps close buttons in view on narrow phones. A cloud shows sync status. Context menus have larger touch targets and Settings fills the screen. The system workspace picker lists saved vaults and opens vault management.

- **Android note screen** — The header islands, tab strip and bottom islands float directly over the note, as in the approved design: the text fills the whole screen and passes under them, with plain strips behind the status bar and the gesture bar. The islands slide away when you scroll down and return when you scroll up, even during slow swipes. Small finger movements keep them steady. Closing the keyboard brings the controls back even if the editor scrolled to keep the cursor visible.

- **Android motion** — Sheets, side panels, search, tabs, islands, notifications and note switches now enter and leave smoothly at the phone timings of the approved design. The system "remove animations" setting is respected and desktop timings are unchanged.

- **Android side panels** — Drag across a note to pull a panel into view. Drag back to close it or flick to finish the movement. The note now uses the full width of the phone without the desktop frame.

- **Android navigation** — Search opens vault results. The note menu switches between Live, Source and reading modes and offers Settings, Sync and Help. Swipe across the page or use the menu to open a side panel. The full-width section switcher opens over the panel. Hold a section to choose whether to move it.

- **Android preview:** the phone workspace has a collapsible breadcrumb trail, a tab strip and a centered create button. The active note supplies touch-friendly undo and redo controls.

- **Sync:** custom icons and favorites now sync between devices. They move from the device-only session file into `.amby/icons.jsonl` and `.amby/favorites.jsonl` once, with a backup; older Amby versions no longer see them in a vault opened by this version.
- **Folders:** rename a folder right from its title on the folder page.
- **Canvas:** cards now tint both the full border and background fill, render Markdown typography cleanly, and support horizontal/vertical text positioning, bold styling (`Cmd/Ctrl+B` while editing or via the selection bar), and text color.
- **Canvas:** trackpad two-finger scroll pans smoothly in all directions, pinch-to-zoom and `Cmd/Ctrl` + scroll zoom around the pointer, and zoom range now extends down to 5% (0.05×) and up to 400% (4×).
- **Excalidraw:** Obsidian `.excalidraw.md` files (`compressed-json` and `json` fences) now open directly in the Excalidraw editor and save edits back inside their Markdown wrapper without losing frontmatter or comments.
- **What is still loading** — when a large vault opens, a small line at the bottom of the window says what Amby is still loading (databases, the graph of links). It updates itself and disappears when everything is ready.

- **Plugin API for boards, AI and voice** — Canvas and Excalidraw now plug into Amby through the same editor interface a plugin can use, the first step to moving them out of the app. Plugins can ask the AI models you have connected without seeing your keys, only while the AI module is on, and on a Mac can start the system's dictation.

- **Plugin commands, shortcuts and settings** — Commands added by plugins appear in search and in Settings → Shortcuts, where you can give them your own keys. Plugins can keep their own settings, for the vault or only for this computer, and put text at the cursor of the open note in Live Preview and Source; one Undo takes it back.

- **Plugins can use the internet** — A plugin can now talk to web services, for example to translate or import, and keep its keys in the password store of your system. The warning before you install a community plugin says that it can read your notes and send them anywhere.

- **Pinned tabs** — Right-click a tab → “Pin tab”. Pinned tabs stand first as icons, stay in place while the others scroll, and are left out of “Close other tabs” and “Close all tabs”. A middle click or the Delete key does not close them, another page opens in a tab of its own, and they are still pinned after a restart.

- **Many open tabs** — When tabs no longer fit, the menu button shows how many are open and the edges of the strip fade where more are hidden. The menu now starts with a list of tabs with a search: type a part of the name and press Enter. Tabs can be closed right in the list; the commands are below it.

- **Low windows** — When the section buttons of a side dock do not fit, the last ones move into “More sections”. The open section and all the action buttons at the bottom always stay in view.

## Fixes

- **Web pages that cannot be loaded (Windows)** — A page that never arrives now shows Amby's own notice instead of the browser engine's error page, and its address is no longer added to the history.

- **Opening a note that another program is saving** — A change that lands while Amby is still opening a note is read again, so the editor no longer shows the older text.

- **Sync server: disconnected devices** — A part uploaded by a device that was disconnected during the upload no longer replaces the file on the server.

- **Plugin settings** — When several quick changes to one setting cannot be saved, the field returns to the last saved value. A cancelled jump from the settings search no longer leaves the setting highlighted.

- **Boards with many groups** — Changing a filter or loading more cards keeps at most six requests running.

- **"What's new" fixes** — Releases skipped when updating from a version without the page are unfolded, the page also opens from Settings while no vault is open, closing the app on it no longer changes which note is selected at the next start, and its changelog button leads to the same notes as the site.

- **Ordered background writes and vault-switch safety** — All vault-mutating desktop commands running on the blocking pool now share one FIFO ordering queue with vault open/switch transitions and capture the active vault generation at invocation time, refusing with a stale-generation error if the vault switches or closes while a write is queued. Watcher stop/start and database module toggles also serialize transitions on the frontend.

- **Old drafts no longer offered** — After keeping your version in a conflict or restoring a deleted note, the outdated recovery draft is removed.

- **Outside changes in order** — Changes made by other programs are now applied one batch after another.

- **Sync keeps renamed files** — Other devices keep their copy when a file is renamed and then becomes unreadable or grows past the sync limit. While a blocked file has no known original, sync waits before sending deletions that could belong to that rename.

- **Sync and folder names** — Changing only the letter case of a folder no longer removes an empty folder or gets undone.

- **Sync retries** — While a problem persists, the pauses between retries now grow.

- **Moving notes and sketches** — Recovery drafts follow moved notes, and a move waits for canvas and sketch saves.

- **Switching vaults and conflicts** — A slow canvas or database load no longer lands in the next vault, and conflict dialogs keep opening after a note is removed.

- **Titles and numbers** — A custom note title stays in lists after saving, and database minimum and maximum compare numbers as numbers.

- **File tree during a slow reload** — A note created, renamed or deleted while the tree was still reloading is no longer undone by the older answer.

- **Enabling sync on Windows** — Creating the safety copy before enabling sync no longer fails on an open vault: Amby skips its own lock files (`.amby/operation.lock`, `.amby/text-write.lock`, `.amby/history/.lock`, `.amby/sync/lock`, and `.amby/sync/session.lock`), which Windows holds with mandatory locks while the vault is open.

- **Navigating folded notes** — Clicking a heading keeps the outline open while the pointer is over it. In Source, deleting the line of a folded heading opens the section first and leaves the text intact.

- **Linux launcher icons** — Restoring the default icon now refreshes the launcher caches when files change. If the desktop data folder is empty or relative, Amby uses the standard folder under your home directory instead of writing to the folder where you started the app.

- **Mac icon** — The light and dark axolotl icons fill a single rounded tile in the Dock and Finder, without the extra silver border.

- **Icon depth** — The gill on the far side of the axolotl's head is smaller, lower and closer to the others, so it no longer looks like it is in front. All sizes, platforms and both tones are updated.

- **Menu of the file tree** — A right click anywhere in the empty space below the files opens the menu of the vault: new note, folder, database, sorting and filters. Before, only a narrow strip under the last row did.

- **Quieter vault switcher** — The button at the bottom of the file tree shows only the name of the vault, without the “Workspace” caption.

- **Edges of panels in dark themes** — the side panels, the page with its tab, the dock and the settings panel have a visible outline, as in light themes.

- **Edges of menus in dark themes** — context menus, popovers, dialogs and floating bars have a thin visible border, as in light themes.
- **Hints of shortcuts** — both explanations stand above the list, and a refused shortcut is explained in its own row.

- **Menus stay in the window** — the panels of the text and picture toolbars, the icon pickers of a folder, a database and a property, and the canvas menus open upwards when there is no room below, move away from the side edges, and scroll when neither side is tall enough.
- **Floating bars in the window colour** — the bar at the foot of a page, the canvas tools and its map use the background of the window around the panels.

- **Emoji scrolling in menus** — the wheel scrolls the emoji grid opened from a context menu; the open menu used to cancel it.

- **Quieter settings** — explanations of settings moved behind a question mark beside the name, shown at once on hover or a tap even with tooltips off; those that repeated the name are gone. Only live states (a path, a status, an error) stay under a name. Rows share one minimum height.

- **Auto-reveal in the view options** — "Auto-reveal current file" has its icon and a check mark on the right, as in the context menu of the tree; shorter names in Russian and Ukrainian.

- **Workspace at the foot of the panel** — the workspace is a flat row under a dividing line at the bottom of the file panel; the framed button is gone. A switch in Settings → Interface pins it, so that it closes every panel on the left. A file panel docked on the right has its own switch, "Show the workspace", in the panel's settings. The list of workspaces opens at the pointer, as the context menus do. The Create button at the foot of the file panel is off until it is turned on in the panel's settings; Create stays in the window header. The metadata of a note is the same kind of row at the foot of the right panel, and opens upwards. Both rows are highlighted as the rows of the file tree are. A long ID stays on one line, whole in its tooltip.

- **Create menu** — “Create” in the file panel and in the window header opens a short menu instead of a window full of tiles. Templates are in a submenu, and so is what each plugin adds. The Workshop is always there: with its panel closed it offers a new story and a new universe, and from its next version everything it can create.

- **Reset a preset** — “Reset preset…” in the preset menu of the dock and in Settings → Modules puts the running preset back to Minimal, Standard or Writer: the layout only, or the layout and the modules. With the layout only, the modules stay on; Minimal then hides the buttons of the built-in modules, never those of plugins.

- **Help and notifications on the right** — In the standard layout these two buttons now stand at the bottom of the right dock. A layout you already have stays as it is until you reset it.

- **Submenus** — When the pointer moves from an open submenu to another item and stops there, that item takes over. Before, the first submenu stayed open until the pointer moved again. This applies to every context and dropdown menu.

- **Dragging dock buttons** — Holding or dragging the sync or presets button no longer opens its menu. The menu opens on a click.

- **Interrupted renames** — Recovery checks that the note at the new path belongs to the interrupted move before changing its title, links or history. If another note has taken its place, recovery stops.
- **New files on exFAT** — If Amby stops while creating a file, look in the archive’s recovery list when you reopen the vault. You can restore the complete copy immediately, leaving any later changes at the original path untouched.

- **Plugins in beta and Dev builds** — A plugin that needs Amby 0.1.11, such as Excalidraw, now installs in the beta and Dev builds of 0.1.11. Before, they refused it as made for a newer version.

- **Update at startup** — While Amby downloads and installs a new version, the window shows the progress. Before, it stayed empty, for up to a minute on a slow network.

- **Calmer notices** — Notices, the notification centre and the event log no longer have a coloured bar on the left. The icon shows how serious a notice is.

- **Tabs menu from the keyboard** — Enter on the tabs menu button opens the menu; before, it closed again at once.

- **Database settings in narrow panes** — Opening Filter or Sort closes the settings panel behind it. Escape returns keyboard focus to the toolbar. This also works in embedded tables and after the pane changes width. A second click on Filter or Sort closes it.

- **Settings and database details** — On clear glass the header of a table no longer looks like a dark band. The panel with row counts hides the rows under it, and Files properties show their name in the list of types. In sync settings “Switch on again” stands beside the switch and backups are at the bottom of the card. The menu of plugin actions for selected text opens under its button.

- **Database search** — Closing the search in a database shows every row again. The table used to stay filtered with nothing on the page to say why. The button that empties the search field now has a name for screen readers, and labels and links in a row’s properties line up with their names.

- **Narrow settings and plugin menus** — Sync sign-in no longer leaves a large gap above the tabs. Vault actions wrap to the next line when space is tight. Plugin labels stay aligned even when a custom icon renders nothing.

- **Plugin actions in the selection menu** — Short and long commands now line up, including commands without their own icon.

- **Pages from templates** — Move through templates with the arrow keys and cancel while a page loads. Amby keeps placeholder text in titles literal and refuses a template if its properties are malformed or it would split a page unexpectedly.

- **Concurrent saves and restores** — Amby checks for another save before restoring a local or synced version. On Mac disks that support atomic file exchange, it also catches an edit made at the instant a note is replaced, reports the conflict and keeps the other app’s version in history, even when automatic history is off. On a Mac, exFAT and FAT disks cannot do this. There Amby checks the old file right after replacing it, and puts the other app’s text back if it changed. A gap of 1 to 2 milliseconds remains: if another app replaces the same note while Amby is replacing it, that app’s save can be lost without a notice. Restoring a version there still creates a separate copy, says its name and leaves the note as it is. Sync does the same when it replaces a note with a version from another device: a note saved or created at that instant stays, and the next sync compares it again.

- **Database format upgrade keeps a change made meanwhile** — If a database description is changed while it is being converted to the newer format, the change stays and the conversion can be run again.

- **`amby prop set` that is refused leaves the note alone** — Creating a new property through the command line or an AI agent writes the property and its value in one step, so a refusal no longer leaves an empty property behind.

- **The unsaved-version card says when the file changed since** — If the note was changed after the unsaved version was written, the card now says so, and that restoring keeps the current text in the history. Drafts left by earlier versions of Amby make no such claim.

- **A deletion or move that did not happen is said where you asked for it** — From a note or a database row, the reason now appears in the note or above the database, not only under the file tree, which may be hidden. It names the reason when it is known: an unfinished recovery, no access, or a trash that refused. Nothing is changed by a refused deletion. A failed move follows the same rule, and when the trash refused database rows the message above the database offers to move them to the archive.

- **A database that is being recovered no longer looks editable** — When an unfinished change keeps a database read-only, its page and its linked views inside notes now say so, lead to the archive, and offer nothing that would change it; the lock button cannot override this. As soon as "Try again" in the archive succeeds, the database can be edited again without restarting. The file tree and the page menu no longer offer to rename, move, archive or delete the database, its pages or a folder around it (F2, Delete and dragging in the tree say why instead), or to add, detach or delete their layers; the app now refuses those layer changes before any file is touched, and says why when a layer action fails, and a page of such a database says in the info panel why its fields are inactive. In a narrow panel the button stands below that text instead of squeezing it. "Open archive" now also works in focus mode and on Android.
- **Read-only database, last gaps** — the header's layer buttons of a held page no longer offer to detach or delete; a list of held databases that could not be read is asked for again; a refusal under the file tree that came from the hold goes away once nothing is held.
- **App icon settings** — the section no longer touches the edge of its frame.

- **Faster databases with renamed properties** — When a Select or Multi-select property had been renamed, Amby counted every value of it as a conflict in the background. No value was changed, but large databases opened and searched much more slowly. These false conflicts are gone, and existing vaults need no action.

- **Secure connections on Android** — sync with a server, AI, the plugin store and page titles never got an answer over HTTPS on Android. They now use the certificate store of the phone.

- **Note open in two panes** — When text in both panes could not be saved, saving one of them could mark the whole note as saved, and the text in the other pane could be lost. Each pane now keeps its own text and stays unsaved until that text is written.

- **Plugin edits next to a note that cannot be saved** — A problem in one note no longer stops a plugin from editing another one.

- **App icon on Linux** — Going back to the default icon now restores the icon your launcher had before, including one you set yourself. Your other launcher edits and the icons of its actions stay as they are.

- **Markdown files from plugins** — A plugin can no longer add a Markdown file as an attachment that it then cannot read. It gets a clear refusal, nothing is created, and it can make a note instead. Adding Markdown files yourself works as before.

- **Workshop installation checks** — The browser test now verifies that the Workshop tree button appears on installation and disappears on removal.

- **Android crash recovery** — Amby starts saving a recovery draft as soon as the editor sends the Markdown. Discarding a draft also waits for a pending replacement so it does not reappear after restart.

- **Recovery drafts and plugins** — Plugins can no longer edit a note while you decide whether to restore or discard its recovery draft.

- **Launch measurements** — Separate cached index rebuilds from first launch and show how long each stage took in two recorded launches with 100,000 notes.

- **Keep unsaved text during conflicts** — If Live Preview cannot convert edits to Markdown, Amby keeps them available for retry when files change or you try to merge, archive or delete notes. Choosing the disk version explicitly discards the pending edits.

- **Android editing and Back** — Compact editing keeps the first line below the status bar after rotation. Search leaves room for system navigation. Back closes the section chooser before closing its drawer.

- **Plugin access to notes** — Switching vaults cancels pending plugin reads, even if the new vault has a note with the same ID. Stale requests to create notes or add attachments are refused before they can write into another vault.

- **Live Preview** — If Amby cannot turn an edit into Markdown, closing a tab or changing views keeps the text available for another save attempt. Other panes cannot overwrite the unsaved text.

- **Note properties** — When another program creates a property file at the same time as Amby, Amby keeps unrelated entries and stops if both programs changed the same entry. This also protects properties during migration.

- **Try again in a database:** when a database or view is not found, "Try again" rebuilds the database index in every interface language. It did so only in English; in the others it just repeated the query.
- **A folder without access:** one folder that Amby cannot read no longer keeps the whole vault from opening. The rest opens, the bell names the folder, and its notes stay in the file tree and are not treated as deleted. Databases can be viewed; changes in them, workshops and sync wait until the folder can be read.
- **Android build:** importing files and pictures compiles again after the change of error types.
- **Properties with several lines:** a text property or a wrapped text cell of a table with line breaks is saved now; it was refused before and the file kept the old value. An Enter left at the end of the field is not saved as a part of the value.
- **A note that cannot be read:** a click on it says so under the file tree instead of doing nothing.
- **Messages of the file tree:** a failed archive no longer says that the item could not be deleted, and a refused move says when the name is taken at the destination.
- **Saving a copy of an attachment:** when the copy cannot be written, Amby says so and suggests checking the chosen folder. It used to say that the file did not open.
- **Plugin installation errors:** when a plugin from the catalog cannot be installed, updated or rolled back, Settings names the real reason (damaged files, unconfirmed signature, wrong Amby version, a missing plugin it needs, no such release) instead of one general message. In the code, the package manager reports a typed `PackageError` with stable codes; nothing depends on the wording of its messages any more.
- **Typed errors in the backend, second part:** opening attachments and web addresses, the AI chats and consents, and the ID migration of a vault report typed errors with stable codes. The sentence about a file or an address that did not open is chosen by the code, so a word in the name of a file can no longer change it. "The vault is busy" and "the vault needs recovery" are codes of `StorageError` now.
- **Backend map split:** `src-tauri/src/MAP.md` is an overview that names every file with one line. Its explanations moved unchanged into maps beside the code: `commands`, `ai`, `sync` and `package_manager`. The rule for other large maps is in `docs/ai/agent-context.md`.
- **Core map split:** `crates/amby-core/src/MAP.md` names every file of the core; the explanations moved unchanged into maps of `index`, `vault`, `structural` and `vault_tools`.
- **Typed errors in the backend, the note index:** the index and the opening of a vault fail with `IndexError`. Opening a vault, reading a note, its properties, search, tags, the link graph and the file list send a code; the refusal "notes need IDs first" is recognized by its type and no longer by a sentence.
- **Typed errors in the backend, databases:** the projection, formulas, rollups, vault discovery and recovery of value batches fail with `Refusal`. A refresh of a database now says whether a file is damaged, unreadable or changed instead of a general failure.
- **Database map split:** `crates/amby-core/src/database/MAP.md` is an overview; writes with recovery and the projection with queries have maps of their own. The core map uses lists, because formatting pads tables past the size limit.
- **Interface maps split:** the maps of storage, modules, the workspace, the editor, Tiptap, databases, notices, note notices, the phone and the workshop backend say where each file is. Their explanations moved unchanged into `details/MAP.md` beside them. The AI panel, panels, orchestration, vault session, file tree and database layouts have maps of their own.
- **Remaining maps split:** shared services, themes, scripts, tests, saving and the sync interface have an overview and `details/MAP.md`. The sync workspace has a map for each crate, and `npm run docs:check` now checks the links and the size of its maps too.
- **Recovery test made stable:** the test helper takes the ID of the file it has just recovered. It used to take the first entry of the list, which could be another file recovered in the same millisecond.
- **Typed errors in the backend, paths and files:** the path guards, the text lock, atomic writes and the journal helpers fail with `FileError`, whose kind (the operating system, an unsafe path, a taken place) decides the code. A path through a symbolic link is now an invalid path and no longer a general failure.
- **Typed errors in the backend, version history:** keeping, listing, reading, restoring and deleting versions fail with `HistoryError`, and the history commands send a code: a missing version, a damaged list, a denied file.
- **Typed errors in the backend, properties of notes:** the property engine fails with `PropertyError`. The commands send codes, and the CLI, MCP and the AI take theirs from the kind of the failure instead of words in its sentence. A damaged properties file is now `propertyRejected` for them and no longer `invalidArguments`, as if the request were wrong; a reserved property name is `invalidArguments`.
- **Typed errors in the backend, create, rename and move:** they fail with `ItemError`, and the bodies of the structural commands with `StorageError`. The commands of note layers, canvases and sketches send a code. When a folder rename is rolled back, the cause (no access, a taken name) keeps its code.
- **Typed errors in the backend, icons and favorites:** they fail with `IconsError`, and their commands send a code: no access, a path that is not allowed, a held file. They sent one general code before.
- **Typed errors in the backend, drafts after a crash:** drafts and recovered files fail with `RecoveryError`, and their commands send a code: no access, not found, an identifier that is not allowed. A retry of the recovery sends one too.
- **Typed errors in the backend, archive and old trash:** listing, preview, restore and removal send a code. A refusal of the system trash while an archived file is removed has its own code, and the file stays in the archive.
- **Typed errors in the backend, notes, attachments and the vault:** reading a note and its details, a conflict copy, importing and exporting files, and loading, refreshing, reindexing and watching the vault send a code.
- **Typed errors in the backend, settings:** reading and saving the settings of the app and of a vault send a code: no access, a name that is not allowed.
- **Typed errors in the backend, the header of a note:** the functions that read and rewrite frontmatter fail with one typed error that says its kind; the twin functions that returned text are gone. Writing a text file keeps the kind of the failure.
- **Typed errors in the backend, the file tree, the open vault and the system trash:** the tree fails with the error of the system, a command without an open vault with `NoVaultOpen`. When the system trash refuses a note layer, the command sends the code of the trash and not a general failure.
- **Tests:** the browser test of the settings sections waits for the app to load before it opens Settings; it sometimes pressed the neighbouring button.
- **Notes with a plugin's own block** — a note containing a block or formatting of a plugin is saved, as ordinary text. Such a note stopped saving without a word, and turning the plugin off lost the text typed since. If a note cannot be written, Amby says so and the note stays unsaved.
- **Conflict window** — it no longer reacts to Space or Enter when it opens while you type, and the typing does not reach the note behind it.
- **Properties with a taken name** — adding a property whose name the note already has no longer overwrites its value. The form shows a hint and does not save until the name is free.
- **Simultaneous changes** — icons, order and settings of properties, two-way relations and first-open migrations no longer overwrite changes that sync, the CLI or another program saved at the same moment. An interrupted relation change no longer leaves databases read-only when Amby can prove that nothing was applied.
- **Side panels with Liquid glass** — the floating panels are readable again in a narrow window.
- **Settings** — plugin names no longer break inside a word, and after closing Settings opened from the dock you can keep typing in the note.
- **Text added while Amby changes the same note** — a bulk edit of a database, an edit of a property or a rename that updates links could replace text that the CLI, an AI tool over MCP or another program had just saved to the same note, and no version of it was left. Amby now checks the file right before replacing it: a single edit is made again on the new text, and a bulk edit stops, changes nothing and can be repeated.
- **Canvas and sketch after "do not overwrite"** — when another program changed an open canvas and you did not overwrite it, Amby stopped saving that canvas without saying so. The note now shows that saving waits, with a button to decide, and saving works again after the choice or after reopening.
- **Overwriting a version from outside** — when you choose to overwrite, the replaced version is kept in the history even if the history is switched off.
- **Damaged drafts** — a recovery draft that cannot be read is no longer deleted when the vault opens. It stays in `.amby/recovery/` with `.unreadable-` in its name.

- **Many open tabs** — In a narrow window the tab you are on now stays in view with its close button, and the other tabs scroll sideways instead of turning into empty gaps.

- **Sync messages** — When a conflict cannot be opened or resolved, or the server gives up waiting for an upload, Amby now says what happened and what to do instead of showing a general error. "Save both" no longer adds another copy on every try when the first file is gone.

- **File tree:** Changing only the case of a file or folder name on a case-insensitive Windows or macOS volume can trigger a full refresh to avoid duplicate entries. Tab enters the tree at one row, arrows move between rows, and Escape reduces a multiple selection to the focused item.
- **Editor:** Pasted links keep their original destination even when the visible label looks like an image URL. Clipboard images can also be read from the file list when the WebView supplies no image items.
- **Images** — Click just outside the right edge of a standalone picture to place the caret. Typing or pressing Enter starts a line below. Drag the handle inside the picture to resize it.
- **Large notes** — Amby can now check edits to footnote definitions and nearby paragraphs without reparsing the entire note.
- **Draft recovery** — After a successful save, Amby clears the draft in the active vault even when the editor started before the vault opened.

- **Indexing:** Amby checks up to 512 changed paths in one database query and skips repeated folder scans when a parent already covers the change. It also checks for a busy database before adding missing IDs during a rebuild.
- **History:** a missing snapshot file keeps its history entry and no longer blocks automatic cleanup for other notes.
- **Sync:** moving a folder now includes all its contents even when a sibling such as `A-old` sorts between `A` and `A/`.
- **File changes:** large sync batches merge repeated notifications by path and vault generation while preserving their original order.
- **Databases:** if Amby cannot read reciprocal links, it shows a retry option instead of an incomplete result.
- **Large vaults:** an ID missing near the end of a new index build no longer forces Amby to repeat the whole scan when the remaining notes fit in memory and the text lock is free.
- **Search:** Quick Open, note links and tags keep only the best matches while typing. The file tree checks whether a name needs a tooltip when you hover over it.
- **Live Preview:** opening a large note can reuse the parsed document from its compatibility check. Each editor receives its own copy, and changing the text invalidates the match.
- **Large vaults:** reopening an unchanged vault skips redundant index writes and file checks. For 100,000 generated notes, the median index refresh fell from 737 to 391 ms and tree construction from 660 to 343 ms.
- **Databases:** scrolling to the next page of a database view reuses the row count from the first page instead of counting every matching row again, and two-way relations load with one query per page instead of one per relation property.
- **Sync:** a sync cycle that has nothing to download lists the vault once instead of twice, which halves the file checks of idle cycles on large vaults. Files are still read and hashed again before each upload.
- **Databases:** rebuilding a database's search projection is about 40% faster for databases with many properties (60 properties and 10,000 rows: 64 → 37 seconds). Amby uses a larger SQLite page cache only while rebuilding, reuses its insert statements, and prepares formulas and rollups once per database instead of once per note (about 35% less time in that step); the rebuilt data is identical.
- **Word count:** the bottom bar counts words in a single pass over the note and skips the work while the bar is hidden. A 6.7 MB note took 16 ms instead of 58 ms.
- **History:** automatic cleanup after a batch of link updates now publishes all removals together. With 100 notes at their version limit, saving versions and pruning old ones took two history manifest writes instead of 101.
- **Recovery:** sync leaves recent temporary writes alone and moves stale staging files into local recovery with their original paths.
- **Canvas:** resetting a style in a file with both legacy and Advanced Canvas settings now keeps the default when you reopen it.
- **Startup:** Source mode, AI and History load on first use. Phones also defer loading the emoji picker.
- **Phone:** the phone shell is translated into German, Spanish, French, Italian, Japanese, Korean, Polish, Portuguese (Brazil), Turkish and Chinese; about 65 of its labels were still in English.
- **Sketch:** opening a standalone drawing still loads its sibling Markdown note, while an Obsidian drawing does not open itself as a second note.
- **Canvas:** holding Space to pan no longer flickers, lags, or accidentally triggers focused toolbar/menu buttons (such as the `...` menu), and inactive Canvas tabs no longer bleed through onto other tabs (such as Excalidraw).
- **Excalidraw:** eliminated heavy lag on large sketches by skipping JSON serialization on pan/zoom/hover frames, debouncing scene persistence during rapid edits, filtering DOM observer updates, keeping element caches warm during macOS trackpad pinch-zoom (`shouldCacheIgnoreZoom`), and removing costly `backdrop-blur` passes over the active canvas.
- **Code blocks:** stopped running full-grammar auto-detection on unknown or unspecified languages (such as Obsidian Excalidraw's `compressed-json` blocks) and skipped syntax highlighting for oversized blocks (>64 KB) to eliminate multi-second freezes when opening or editing them.
- **Properties:** the "old version of Amby" card in a note's notices goes away by itself after the automatic check and can be dismissed with "Got it"; notes that need a choice stay visible. Failed checks are now logged.
- **Block menu:** only one submenu is open at a time; opening "Turn into", "Align", "Caption and alt text" or the callout emoji closes the one that was open.
- **Ctrl and a click on Windows and Linux:** opens links, bookmark cards and footnotes in a note again. The editor took it for a right click, which is true only on macOS.

- **Window buttons:** on Windows and Linux the button that closes the app is now labelled “Close” instead of “Close settings”.

- **Block menu:** submenus now get the same blurred glass as the menu itself instead of plain transparency (most visible on Windows).
- **Tabs:** an open folder tab follows its folder when the folder is renamed, and a tab whose folder is gone says so instead of showing an empty page.
- **Large vaults:** opening a vault with more than 32,766 notes no longer fails while Amby refreshes its search index.
- **Large vaults:** Amby checks notes for database membership in parallel. In three runs with 100,000 generated notes, median time to reopen the vault fell from 4.4 to 3.2 seconds.
- **Large vaults:** rebuilding an empty search index reads one note at a time when no new IDs are needed. Peak memory during a cold open of 50,000 generated notes fell from 324 MB to 141 MB.
- **Large vaults:** building the search index writes each link's target once instead of clearing and rewriting every link. In a generated 10,000-note vault the index refresh took 1.8 seconds instead of 2.2.
- **Large vaults:** when many notes change at once — a sync download, a folder move or edits from another app — Amby refreshes its index without rescanning every link for each note. In a generated 10,000-note vault, applying 2,000 changed notes fell from 32 seconds to 2.4.
- **Large vaults:** in a generated 100,000-note test the Links filter fell from about 26 seconds for ten key presses to 22 ms.
- **Large vaults:** the file tree is built about three times faster, because Amby reads each entry's type once instead of at every comparison while sorting (50,000 notes: 0.7 → 0.2 seconds).
- **Folder renames:** when renaming or moving a folder updates links in many notes, Amby now saves all their previous versions with one history update instead of rewriting the version list once per note. In a generated 10,000-note vault, renaming a folder and back fell from 110 seconds to 30.
- **Large notes:** long notes open and save much faster. Amby no longer splits the whole note into lines again for every table, and writing Markdown no longer copies everything written so far after each block. In tests a 390 KB note parsed in 0.12 seconds instead of 1.2, checking an unchanged note before saving took 31 ms instead of 0.77 seconds, and the compatibility check of a 640 KB note took 0.6 seconds instead of 1.8–3.3.
- **Sync:** a temporary file left by a command-line rename that changes only letter case is no longer uploaded as a separate file.
- **Security policy:** styles that components add while running, such as the scroll lock under dialogs and menus, the emoji picker and the code editor, are no longer refused. Scripts are still limited to the app's own files.
- **Database and property recovery:** Interrupted database edits now hold only the affected databases read-only until recovered, retry safely without overwriting recovery records, and show a clear message when recovery is needed. Unreadable or unrecognized property-edit recovery files are kept safely in quarantine and reported when opening the vault instead of being deleted.
- **Database undo and redo:** If Amby stops in the middle of undoing or redoing a change to several linked rows, the next opening puts all of them back together. A note edited elsewhere in the meantime is never overwritten, and undo waits while a database needs recovery.
- **Option names:** Amby no longer lets a Select, Multi-select or Status option take the former name of another option while rows still use it, so rows cannot silently change option. The message asks for a different name.
- **Database recovery files:** Records of finished group edits are removed after 30 days when the vault opens. Unfinished and unreadable ones stay.
- **Archive:** restoring the last file of an archived folder now brings its empty subfolders back too. Before, they stayed hidden in `.amby/archive`. Deleting the last file from the archive removes them.
- **Databases:** On narrow windows, tables, lists, boards, galleries, charts, and the floating toolbar keep their controls and values readable without collapsing or clipping, and views restart cleanly from page one if pagination resets. Opening a note or the info panel now includes linked records from the reverse side of two-way relations.
- **Mobile search:** Panel search styling no longer triggers expensive page-wide style recalculations while keeping icon alignment and touch-target sizes unchanged.
- **Plugins and open notes:** Enabling, reloading, or disabling plugins no longer remounts open notes, shifts scroll position, or clears undo history across single or split panes. Cross-pane sync updates only changed blocks so local edits stay independently undoable while keeping exact external Markdown formatting on untouched blocks.
- **Long notes:** Scrolling down a long note no longer jumps backwards when delayed saved scroll positions arrive, while reopening tabs and switching views still restore the right position.
- **Database exports:** Exporting a database to CSV or SQLite now includes all pages of filtered and sorted results, refuses incomplete or stale snapshots safely, and targets the exact view open in the current pane even when the same document is open in split panes.

- **Refused changes in a database cell** — When Amby refuses to change a relation or a checkbox, the cell now shows a warning mark with the reason. Before, the value went back without a word.

- **Failed deletion** — When none of the selected files could be deleted, the message says that everything stayed in place. It used to say that the rest had been handled.

- **Notices after switching vaults** — Recovery and read-only notices of the previous vault no longer stay in the list, and long words in a notice wrap whole.
- **First opening of a large vault is about twice as fast** — Amby reads the notes on several processor cores and prepares the search once at the end.
- **Databases are ready sooner when a vault opens** — Amby no longer reads every note a second time to find the rows; only changed notes are read.
- **First opening of a large vault without a freeze** — the window no longer freezes while Amby reads the notes for the first time: a line at the bottom counts them. Every opening reads the notes once instead of twice, so later openings are faster too.
- **Opening a large vault** — the note you left open no longer waits for the check of the database format, and the window no longer freezes for about two seconds after it opens while the list of databases and the link graph are read (measured with 100,000 notes).
- **Faster start with a large vault** — the note you left open is ready to edit almost twice as fast (100,000 notes: 4.0 → 2.3 seconds). The window no longer goes through every note to look for layer settings that are not there, or prepares the list of the move and merge dialog before you open it, and it gets a smaller answer from the core. The file tree and the databases are now prepared at the same time. While another vault is being opened, the notes, canvases and sketches of the old one are read only in every window, and the other windows save first, so nothing can be typed or drawn that could no longer be saved.
- **List of databases** — Amby reads only the notes inside database folders to build it, so in a large vault with few database notes it is ready almost at once after opening.
- **Move and merge dialog** — while it closes, it keeps the list it showed instead of switching to another one for a moment.
- **Narrow windows** — a settings row with wide buttons moves them below its text, plugin details fit the window, and long plugin and module names wrap instead of being cut.
- **Mermaid in the canvas** — arrows and quotes that macOS changes while you type are read correctly, and two cards with an unknown arrow between them are reported instead of becoming one card. Statements divided by semicolons on one line, as in `graph TD; A --> B; B --> C`, are read too. Cmd+Z works right after the insertion.
- **Settings and the note** — after a plugin is turned on or off, closing Settings returns the cursor to the note. With glass in the light theme the top bar of Settings has the colour of the rest of the window.
- **App icon variants** — the default, writer and legacy icons are kept in `src-tauri/icons/variants` for macOS, Windows, Linux and Android. The desktop app does not offer the choice yet.
- **Tabs after a restart** — canvases, sketches and database pages come back with the notes, and the page that was in front stays in front.

- **AI on a new installation** — a model added in the settings is kept, and Claude Code and the ChatGPT sign-in are offered. Since 0.1.9 a profile without earlier AI settings showed the old models screen, and everything entered there was lost. That screen is removed.

- **AI sign-in** — when signing in to or out of Claude Code or Codex fails, the message says so instead of "Could not load models". Cancelling a sign-in shows no error.

- **Formatting toolbar** — its last button (AI) no longer hides under the icon rail on the right when the selected text is near the edge of the note.

- **Plugins and composed text** — with Japanese and similar input, a plugin switched on or off in the middle of a word now takes effect at once, and accepting a word with Enter no longer adds an empty line when a plugin changes at that moment.

- **Pictures and files that could not be added** — the answer now appears in the note, not only in the bell. Dropping or pasting a picture that cannot be stored used to say nothing at all; now it does, and one bad file no longer stops the others that were pasted with it.

- **Phone: panels open again after adding a photo** — a selected photo no longer blocks the swipe that opens a side panel. Selected text still does.

- **Phone: the theme can be changed again** — light, dark and system in the phone settings now apply and stay after a restart. The choices for the app icon tone look like buttons, and the handles of selected text no longer lie over the settings.

- **Task lists with an empty item** — a list that ends with an empty task keeps its checkboxes after the note is opened again. Before, every item turned into a bullet with `[ ]`. The file itself was never changed.

- **A database with thousands of rows** — the note that holds the database also drew one hidden button for each row. With 10,000 rows this took about 400 MB, and on a phone Amby could close by itself. The buttons of the notes inside a note are now drawn only while the text of the note is shown, 100 at a time, with a button for more.
- **Menu items of plugins** — in the file tree they stand above the file actions, as in the menu of the open note; an item without an icon gets the puzzle.
- **Focus and Escape** — the accent border on tabs, buttons, switches and selects appears only while you move with Tab. Escape closes the emoji and icon picker wherever the focus is.
- **Phone** — databases are read-only, as planned, and a record opens as a page. Actions that did nothing or belong to the desktop are gone (new canvas, sketch or database, layers). The note text size setting now changes the note. Long menu rows wrap instead of being cut, and search has one clear button.
- **Folding** — a heading's section and a `<details>` block can be folded in Live Preview, Read and Source, with the arrow or with Cmd+Option+[ and ] (Ctrl+Shift+[ and ] elsewhere). Folding never changes the note. A fold opens by itself when the caret, search or an edit reaches the hidden text, and no key pressed in a folded heading deletes the section it hides.
- **Note outline** — dashes at the right edge of the note stand for its headings, and the one you are reading is lit. Point at them to open the list and go to a heading. On a phone the list is in the note's information. Links to headings and blocks now work in Source mode too.

## For developers

- **Server, release and smaller fixes** — Account writes recheck a revoked token, conflict sets cannot point at excluded files, releases run the sync checks with the pinned toolchain, plugin setting declarations are validated, and board queries and the database cache are bounded.

- **Sync server and release checks** — Blob parts respect the large-body limit, the last `X-Forwarded-For` value is used, `sync/Cargo.lock` is audited, and only publishing jobs may write to the repository.

- **Dependencies (Linux)** — `zbus` 5.19.1 fixes RUSTSEC-2026-0724. The unused half of keyring 3 is replaced by an empty crate, so the old `zbus` 4 is out of `Cargo.lock`.
- **Dev builds** — the release page links to the list of changes instead of repeating it: the text of a whole cycle is too long for the Windows build.

- **Database benchmark fixture** — it now writes the current database layout with values in the note headers. Older benchmark figures are not comparable; see `docs/performance-baseline.md`.
- **Plugin trust documents** — The data-safety contract, the web access rules and the plugin guide now describe the model Amby uses: community plugins run without a sandbox after a warning and a one-time permission. They also separate the window policy from `api.network.fetch`, which Safe mode and disabling a plugin cancel.

- **Plugin network access** — Documented the network and font permissions shared by the whole window, including in Safe mode. Added WebKit and native checks for blocked remote content.

- **Smaller modules (no change in behaviour):** the header tabs, vault data hook, browser storage adapter, storage facade and workspace orchestration are split by responsibility. Canvas and sketch commands, delete and archive, and the two relation recovery journals share their common parts, with new tests for refused removals and unreadable journals.
- **Code cleanup (no visible change):** about 4,700 lines fewer. Unused Rust code (with the test-only writers of the old `properties.json`), UI modules, exports, props, phone styles, 83 texts in each language, the old log parser and the finished token codemod are gone. Repeated helpers and the two copies of Canvas/sketch creation are merged; YAML value conversion and the delete/archive commands have their own files.
- **Typed Rust errors (no visible change):** the trash, the archive and the structural journal in `amby-core` report their own error types instead of plain strings. The text that reaches the interface is the same, and tests pin it.
- **Knip works again:** four guard tests read the sources with `import.meta.glob`, which made every file count as used. They read from disk now, and the 170 unused exports Knip then found are removed. All script tests run in CI.
- **Checked replacement:** writers of existing files in `amby-core` and the desktop commands use `atomic_fs::replace_bytes`, which takes the shared `.amby/text-write.lock` and compares the current bytes right before the rename. The lock can be held for a whole operation (`paths::hold_text_write`), and taking it twice is an error instead of a hang.
- **Plugin screens:** plugins can add their own panel with a dock button, open their own tabs, add items to the menu of a note and to the toolbar over selected text, and learn when a note is opened or saved or files change. A tab of a plugin that is turned off says so. The plugin API README has examples.
- **Large plugins:** a plugin package can keep heavy code in a second file and load it with `api.package.load` only when it is needed. Plugins also get a popover, a toolbar button, a note picker, the theme state and the functions that read and save `.excalidraw` files. The plugin API README has examples.
- **Network inside plugins:** code of plugins can use `fetch`, web sockets and fonts from the web directly, so libraries they bundle work as in a browser. Excalidraw shows its hand-drawn font again when you are online. Pictures, media, frames and scripts from the web stay blocked in the window.
- **Excalidraw is a plugin:** the editor of drawings moved to its own repository, `MrDarkOm/AmbyNotes-Excalidraw`, and the app no longer contains it. A drawing opened without the plugin offers to install it and stays unchanged; new vaults start without it. The package must be signed and published before a version of Amby with this change is released.
- **Excalidraw plugin 0.0.1:** the plugin and its descriptions in every language say that it is Excalidraw modified for Amby. Its first version is 0.0.1.
- **Building plugins:** `amby-plugin build` accepts libraries that load React with `require`, and dynamic imports that end up in the same file.
- **Notes and files for plugins:** `api.notes` lists, reads, creates and edits notes; an edit waits for the text just typed, never overwrites a change made elsewhere and leaves a version in History. `api.attachments` reads and adds images and other files up to 25 MB. The plugin API README has examples.
- **Plugin files:** `api.getFileRevision(path)` and `api.writeFile(path, contents, { expectedRevision })` let a plugin refuse to replace a file that changed since it was read. `writeFile` resolves to the new revision. The plugin API README has an example.

- **Package manager:** the 5,200-line backend file is split into focused files (manifest, verification, installation, publication, versions, GitHub, community) with no change in behaviour. The database projection (2,200 lines) is split the same way into rebuild, incremental, inputs, publication, insert, keys and diagnostics.
- **Import boundaries:** lint now fails when app code imports native file access or generated bindings outside the storage layer, when `src/lib` imports UI components, or when the plugin API imports app internals. Today's exceptions are listed in `eslint.config.js`.
- **Dependency checks:** removed 15 obsolete Rust advisory exceptions. The three remaining exceptions have a review date.
- **Native tests:** the storage check waits for a real batched watcher notification. Sync checks observe uploads and verify the peer's file contents.
- **CI pins:** release and audit workflows take the Node version from `.nvmrc`, and the sync simulation gates build with `--locked`.
- **Sync measurement:** a simulation test pins how many times one sync cycle lists the vault and reads files (idle, local edit, remote edit, folder move), as the baseline for skipping the second listing on idle cycles.
- **Database benchmark:** `npm run db:benchmark -- --properties 60` adds a wide 60-property fixture, and the report now includes page payload size and next-page timing.
- **Scale benchmark:** `npm run scale:benchmark` builds deterministic vaults of 1,000 to 100,000 notes under `target/scale/` and times opening, indexing, point updates, folder renames, search, tree and database queries, with peak memory and CPU per phase. Skipped frontend benchmarks cover the tree, Links panel, Quick Open, link suggestions and large notes.
- **Android sync tests** — A new two-vault check covers resuming offline, retrying after reconnect and preserving edits from both devices without sending them twice.
- **Desktop WebView** — The native check verifies editor styles and blocks inline scripts without a nonce. The audit handoff records the shared fixes tested separately on dev.
- **Android handoff:** recorded the isolated worktrees, verified results, remaining blockers and next checks after W5.
- **Android build experiment:** use the kernel's exclusive rename for journaled moves on Android. A concurrent publication test checks that the losing source and winning destination both survive.
- **Android file creation:** when Android denies a hard link, Amby copies the prepared file into a separate staging file, syncs it and publishes it with one exclusive rename. A note appears whole or not at all, even if Android stops the app mid-copy. The prepared source is kept and a competing file is never overwritten.
- **Android startup experiment:** isolated desktop dialogs, menus, single-instance registration and CLI startup. Verified the linked ARM64 Tauri library in an Android 36 emulator.
- **Android packaging experiment:** the isolated Gradle project now builds an ARM64 debug APK through the Tauri CLI under the temporary local.amby.spike ID. A disposable debug key, authorized for the isolated emulator only, signs it. The app starts on the Android 36 emulator and shows onboarding. Cold start took a median of 290 ms over five runs. Data stays in app-private storage, with no outbound traffic while sync is off.
- **Android shell:** the automatic and manual update checks, window size restore and desktop window resizing are skipped in a mobile WebView. Back on the root screen moves the app to the background instead of ending the process, which previously aborted while other threads were still running.
- **Android vault:** the Android build opens one vault in app-private storage instead of asking for a folder. It creates the folder only when missing, never replaces or follows a link, and grants it like a picked folder. On the emulator a new note survived a forced stop and relaunch.
- **Android backups:** Android cloud backup and device transfer are off for the app, so notes, recovery data and the index never leave the device outside end-to-end encrypted sync.
- **Android release build:** a release-profile ARM64 APK of the experiment is 50.7 MB instead of 498 MB for debug. On the emulator the file tree appears about 400 ms sooner (847 ms median over seven launches) and the app uses about a quarter less memory. The generated release build has no signing configuration yet.
- **Android sync secrets:** on Android the sync account key and device token are stored with Android Keystore encryption in app-private preferences instead of keyring's in-memory fallback, which lost them on restart. Desktop key storage is unchanged. On the emulator a stored secret survived a forced stop and relaunch and was removed with the app data.
- **Isolated Android experiment:** documented the ARM64 builds, emulator storage checks and Tauri library load.
- **Startup tests:** compared two smaller CodeMirror and Tiptap builds in WebKit and the native host. Neither improved median time to an editable note in the screening run.
- **Drawing tests:** edit and reopen an Obsidian drawing in WebKit. Check the original Markdown wrapper, BOM, line endings and stale-write handling through native storage.
- **Android and startup:** recorded the arm64 build blockers and the effect of automatic chunk splitting on the combined build.
- **Native sync checks:** use elapsed deadlines, remember upload events across empty passes and wait for watcher delivery after the sync batch.
- **Startup measurements:** compare static and deferred assets and measure a disposable macOS WebView session with both chunking strategies.
- **Android planning:** mapped screens, navigation, offline states and five decisions for design review.
- **Icon loading:** the complete Lucide catalog now loads as one deferred chunk on first use. Saved icon values are still recognised immediately. Startup JavaScript fell from 4,396,988 to 3,818,643 bytes. A generator script and a drawing-parity test keep the catalog in step with lucide-react. Launch timing on the Android emulator did not change beyond noise.
- **Emoji lookup:** the interface emoji resolver now uses a compact table generated offline from the Noto manifest. It resolves exactly the same files for all 5,235 sequences. Startup JavaScript fell by another 171,221 bytes to 3,647,422.
- **Canvas format:** canvas parsing imports only types from the diagram library, so the library no longer loads at startup. Startup JavaScript fell by another 118,259 bytes to 3,529,163. A test pins the arrow marker value to the library's own constant.
- **Chunking trial:** splitting CodeMirror out of startup with Rolldown code-splitting groups cut another 293,450 bytes. It did not make launch faster on macOS (20 launches each) or on the Android emulator (7 each), so the build configuration stays unchanged. The patch is kept for a test on a real phone.
- **Style scanning:** generated icon data is no longer scanned for Tailwind classes, so icon names stop adding unused utilities to the stylesheet. The style boundary test mirrors the exclusion.
- **Browser tests on every system:** the suite picks the engine of the desktop webview (WebKit on macOS and Linux, Edge on Windows) and the right keys by itself. System differences live in `tests/e2e/platform.ts`, and a test refuses a hard-coded Cmd or Ctrl in the specs.

- **Windows checks:** Android rename fallback tests and their helper compile only on Unix hosts, and recovery and import tests close database and temporary file handles before checking cleanup. The checks of secure connections and blocked databases no longer depend on path separators, line endings or held lock files.
- **Android Back:** Separately built Android frontends now register the Back listener. Back dismisses open screens and panels and follows note history before sending Amby to the background.
- **Mobile controls:** Menu tiles, vaults, settings and tab controls share keyboard focus and disabled styles. The tab overview replaces the unused tab sheet.
- **Android builds:** The CI workflow locates the SDK manager on hosted runners and requests the same Android 37.0 platform package as local builds.
- **Mobile translations:** The tab overview, keyboard toolbar reset and empty settings search now show translated labels in all 13 languages.
- **Linked tables:** Embedded tables now load only visible values. Hidden properties still participate in filters and sorts. CSV and SQL exports reload complete rows and stop if the data changes during export.
- **Performance checks:** The application-wide audit now prioritizes wide tables and large vaults. Local scale reports can be compared by phase, with repeat measurements suggested when elapsed time or peak memory rises by more than 10%.
- **Database views:** The full database view now loads only the values its layout shows. The record panel still loads the complete record before editing.
- **Database errors:** Property edits, option edits and value writes now carry their failure reason. Messages and error codes are unchanged.
- **Database rebuilds:** A full rebuild now creates value indexes once after loading rows and reads records on several threads. A 10,000-row table with 60 properties rebuilt about 25% faster.
- **Database properties:** Creating a property or changing its type or settings now reports a stable failure reason even when the wording changes.
- **Databases:** wide databases rebuild faster by indexing stored and calculated values together.
- **Databases:** opening a row from a view with hidden columns now loads its complete properties in the desktop app.
- **Sync:** regression tests now check that moving many folders preserves their files and picks up edits made during sync.
- **Editor:** new large-note checks verify that editing one heading leaves the other 9,999 blocks intact, including distant footnotes and original line endings.
- **Browser workspace:** new canvases and sketches avoid names already used by notes, folders and drawings, matching desktop behavior.
- **Plugins:** database queries can specify which properties to load in TypeScript, and plugins can reliably recognize host errors with `instanceof`.
- **Database rows:** creating or duplicating a row reports consistent error codes in the desktop app, CLI and MCP.
- **Database errors:** views, database setup, YAML sync, relations, assets, rollups and history preserve error categories across wording changes. Malformed relation cursors are rejected safely.
- **Architecture:** desktop commands now live behind storage ports. The workspace supplies plugin UI and shares its contracts with the host. Removed all 24 dated import exceptions.
- **Folders:** creating a folder from the app or plugin API refuses names containing path separators on desktop and in the browser.
- **Benchmarks:** added a repeatable warm-open check for missing and duplicate note IDs and recorded results for 50,000 notes.
- **Indexing:** opening a vault after many notes lose their Amby IDs now saves history in bounded groups and checks each file again before writing.
- **Database errors:** file format and read failures carry typed reasons. An unexpected format name can no longer be mistaken for a revision conflict.
- **Database values:** if a version cannot be saved to history, a batch edit now changes nothing and can be retried right away.
- **Database errors:** relation recovery, value writes and several desktop commands now report their failure reason directly. Codes and messages are unchanged.
- **Database errors:** a property whose name contains words such as "not found" or "revision conflict" no longer changes the reported error when its YAML value cannot be written.
- **Database errors:** every database failure now carries its reason from the place it happens, and the reason is no longer guessed from the message. A folder or note called "is locked" or a busy index is no longer reported as a locked database, an unreadable file as a revision conflict, or an incomplete rollback as an ordinary conflict: it now asks for recovery. Damaged JSON is reported as an invalid value.
- **Databases:** if Amby stops while creating a two-way relation or changing relation values, the same action can be repeated afterwards instead of failing. New tests stop the process at every write of multi-file database edits and check that recovery leaves each file whole.
- **Databases:** if an interrupted change to linked databases cannot be finished, the vault still opens. Only those databases become read-only, with a notice, and Amby tries again each time the vault opens.
- **Planning:** The task board now tracks release dependencies, review assignments, regression cases and hands-on Android checks. Earlier audits are archived for reference.
- **Typing speed:** menu and dialog styles of the phone layout use a marker on the page body instead of a page-wide `:has()` rule. On Windows that rule restyled the whole page each time the unsaved dot of a tab appeared or disappeared. A test refuses new rules of this kind.
- **Databases:** new tests pin how option names, former names and old option IDs are read in Select, Multi-select and Status after an option is renamed and its old name is used again.
- **Sync:** new tests cover icons, favourites and icon images between devices, a crash while a conflict copy is written, a conflict copy that arrives in pieces, and files saved while remote changes are applied. Behaviour did not change.

- **Native checks in the background** — `AMBY_NATIVE_KEEP_VISIBLE=1` keeps a strip of the test window on screen so macOS goes on drawing it behind other windows. The task-board and UI runners start with the onboarding completed.
- **Unfinished operations in the archive** — the archive panel now lists operations that Amby could not finish after a crash: which databases are read-only because of them, why, when it happened and where the data is kept. "Try again" runs the recovery without reopening the vault, and "Show the data" opens the folder. Nothing is deleted. The notice about read-only databases opens this list.
- **Lost story settings** — if a Workshop story loses its `amby-story.json`, the file can be rebuilt from a saved version or from the text database. The rebuild shows what it found first, refuses when anything is uncertain or another file claims the same story, and never replaces an existing file. A damaged copy of the story note that still carries the story ID also stops the rebuild. The button is in the Workshop panel's warnings and needs the next plugin version.
- **Deleted files noticed on macOS** — a file that Amby had just created and another program then deleted left no file event on macOS, so the tree and the Workshop kept showing it. New files are now published by an exclusive rename there, which macOS reports correctly; an existing file is still never replaced.
- **Folder names** — a new folder no longer keeps spaces at the edges of its name, and it is not created inside a folder that is already gone.
- **Browser development build** — it now refuses what the desktop refuses: moving a folder into itself (the folder used to disappear), items in a missing folder, and metadata files Rust does not know. Both adapters run the same four new contract scenarios.
- **Bulk edits from the terminal and AI clients** — a note that cannot be read (locked or damaged) is now listed as failed instead of being skipped in silence, and a filter that finds more than 200 notes says so instead of "unavailable".
- **Test tooling** — the bundled CLI check knows the current help header, and the large-vault test closes the vault before it opens it again.
- **Test tooling** — the native UI harness can run plugins from a development folder.
- **Plugin API design** — `docs/road/plugin-api.md` describes the next plugin capabilities in stages: hotkeys, text at the cursor, local speech recognition, own tabs, notes, network, AI tools and file formats.
- **Shortcuts in Settings** — on macOS, clicking a shortcut now starts recording at once; before, the keys you pressed could go nowhere.
- **Plugin API guide** — `packages/plugin-api/README.md` explains commands and shortcuts, settings, text at the cursor and error codes, with examples.
- **Test tooling** — the WebKit browser job in CI may run for 35 minutes; the grown suite no longer fitted in 20.
- **Properties** — a new or converted vault no longer shows "Properties converted to the new format" in every note. The notice appears only when values differed and you may want the old ones.
- **Crash while typing** — on the desktop, text typed in Live Preview without a pause reached neither the file nor the recovery draft, so a crash lost everything since the last pause. The draft now follows nonstop typing about once a second, without slowing it in a note of 10,000 blocks.
- **Note notices** — a notice above the bottom bar says its title for a few seconds and then folds into a small circle with the icon of its level. Point at it to read the title again, click it to open the cards.
- **Underline and colour** — text with underline or colour no longer loses its link, bold, italic or strikethrough when the note is saved. `<u>**text**</u>` from other programs is shown as bold underlined text.
- **Text of a closed window** — when a note was open in two windows and one was closed with an unanswered conflict, typing in the other window deleted the text the closed one had kept. A window now touches only its own recovery draft, and the note that is still open offers the text of the closed window.
- **First opening of a large vault** — adding service IDs to 3,000 notes takes about 30 seconds instead of two minutes, and the window no longer freezes: a screen shows how many notes are ready. Backups, resuming after a crash and rollback work as before.
- **First opening after a crash** — if Amby stopped while it was adding note IDs, a note that was edited or deleted meanwhile no longer keeps the vault from opening. A linked note or a note with `:` in its name no longer blocks the whole vault either; it stays without an ID.
- **Restoring from the archive** — an item whose old folder can no longer be used (a file or a link has its name, or its letter case differs) comes back beside it instead of being refused.
- **Settings and filters in small windows** — wide controls move under their text again instead of squeezing it, and a long list of filters scrolls. After Escape in the icon picker the focus returns to its button, and the focus mark stays when you come back from another application.
- **First screens on the phone** keep clear of the clock and the navigation bar: the welcome steps and the choice of a vault.
- **"Reset secure storage" on the phone** now also repairs a storage whose file is lost or damaged while its Android key remains. It reported success, but no key or sync sign-in could be saved until the app was reinstalled, which removes the notes.
- **Phones with an old Android System WebView** (older than version 111) now get a page that says what to update, in the language of the phone. Amby showed a black screen there.
- **The bell on the phone** opens the notices themselves, with their buttons and the journal. It showed only their number, so the reason a picture was not added could not be read.
- **Very large notes on the phone** (over 1.5 million characters or 40,000 lines) open in Source mode with an explanation. The visual editor used up the memory of the phone, and Amby hung at every start because it opened the same note again.
- **Databases on the phone** are read-only in the Properties panel and inside notes too: columns and views can no longer be changed or deleted there. The values of a record stay editable in its Properties.
- **Side panels and dock** — the dock buttons of an open section no longer sit on another background than their panel in narrow windows, slide-out docks and focus mode. The side panels and the dock have the same outline as the note, also in the compact density with a narrow window or split notes.
- **Archive** — a file or folder archived under a name that the archive already held returns under its own name instead of "Name 2". An occupied place is still never replaced. Items already in the archive under a numbered name keep it.
- **Interface motion** — the animation library is updated; the new version guards against a rare internal error.
- **Settings, help and notices** — closing Settings keeps your place in the note. Help no longer misses controls that appear just after it opens. A note whose file was deleted outside Amby no longer also says that it could not be saved.
- **Pictures from Word** — pictures inside text pasted from Word for the web are saved as attachments instead of disappearing. If a picture cannot be saved, the text is still pasted and Amby says so.
- **Headings and lists from Word** — headings and nested lists pasted from Word for the web keep their levels and numbering.
- **Bold, italic and strikethrough beside a letter** — such text is kept on save when it begins or ends with a quote, a bracket or a link (`word**"x"**`). The letter next to it is written in the file as a code (`&#100;`), which every Markdown program shows as the letter; search still finds the word.
- **Saving on Windows** — a file Amby had just created could not be replaced for about a second ("access denied"), so creating Workshop sections, stories and links failed now and then and was rolled back. New files are now made in a way that Windows lets replace at once.
- **Workshop levels** — renaming a level no longer detaches the pages that use its old name, a rename that would move pages to another level is refused, and options can be added to the level property after new levels are created.
- **Text levels of a locked database** — changing the levels of a story or adding a status is refused when its text database is locked, like every other change of its properties. Nothing is written, and a message says so.
- **Database charts** — the bar for rows without a value is now labelled. A chart shows up to 256 groups instead of 12, and says how many rows are in groups that do not fit.
- **Database tables** — the title column is now as wide as the longest title (up to its limit), so short titles are no longer cut off. A width you set yourself stays.
- **Deleting in a network folder** — when the system trash does not accept a file, the message under the tree says why and offers the archive. Nothing is deleted.
- **Focus ring on a Mac** — moving through the buttons with Option+Tab shows the focus ring, as Tab does.

- **Tabs after a restart** — a note that was open in two panes comes back as one tab. Before, every restart added another tab with the same note.

- **Version history** — when a note changed meanwhile and the version is restored into a separate note, the window now says so and names that note. Before, nothing appeared to happen.

- **Renaming from the command line or by an AI tool while another program saves** — a note with links to the renamed one keeps what the other program wrote and gets the new links in it. Before, that text could be lost, or the vault asked for a recovery that could not succeed. A renamed note that changed at the last moment cancels the rename.
- **Relations** — a note saved by another program at the instant Amby writes a relation keeps that save; the relation change is refused.
- **Renaming, moving and archiving from the command line on exFAT and FAT disks (Mac)** — these work again. They were refused halfway and blocked the vault. A vault blocked by this opens again.
- **Vaults on exFAT and FAT disks (Mac)** — a vault on such a disk opens again after its first use. macOS keeps a hidden `._` file next to every file there, and Amby took the one beside a finished journal for a damaged journal, refused to open the vault and could make its databases read-only.
- **What's new** — after an update Amby opens a page about the new version once, in its own tab, and leaves your other tabs as they were. A new installation does not show it. Releases you skipped are unfolded on it. Settings → About opens the page at any time. It works offline, in all 13 languages and in your theme.
- **Test tooling** — the large-vault benchmark keeps the Mac awake while it measures and hides its test vaults from Spotlight, which used to distort the results.
- **French interface** — plugins are called "plugins" everywhere; some texts said "extensions".

- **Design canvas export (tooling)** — `npm run design:canvas` copies the app's screens and dialogs into editable artboards for a design canvas and compares each copy with the app. See `scripts/design-canvas/README.md`.

- **First drawing, board or database** — their code is now loaded in the background, in a pause of your work, when the vault holds such documents. In a test vault the first drawing appeared after 0.13 s instead of 0.44 s.

- **Plugin settings** — a plugin can declare switches, lists, numbers and text fields, and Amby draws and saves them in Settings → Plugins (`settingFields`, `api.settings.values`).

- **Settings search** — finds the fields of plugins, and a clicked result is highlighted for a moment where it is.
- **Excalidraw** — the plugin is called Excalidraw in every language; Settings and the plugin store say that it is modified for Amby.
- **First opening of Settings** — its code is loaded in the background, in a pause of your work.

- **Safer failed save on drives without hard links** — a file that another program saved under the same name in that instant is no longer deleted.
- **Opening notes and databases during a reindex** — the property panel, the database row header and the view settings are read away from the window thread.
- **Before dev.2** — three diagnostic events and the note-opening event were missing from the journal list; the search highlight no longer fades.
- **Two outside saves during one of ours** — both now get a copy in history.
- **Android redesign (owner's design canvas).** The bottom bar is a pill (tabs, search, more) with a round "+" beside it. "…", "+" and the bell open floating cards and pills instead of bottom sheets; templates are a second level of "+". New tab overview bar; the files drawer has the vault and Settings on top and the section switcher with search and view options below. The dark theme is true black on the phone. Undo/Redo are only on the keyboard toolbar, where Redo now follows Undo.
- **Android keyboard toolbar.** A new pill (attach, commands, link, undo, redo, formatting, caret pad) with a close button. "Aa" and the pad open panels in the keyboard's place: headings, inline styles, lists and inserts; or caret arrows, line and note jumps, block move, select and delete.
- **Android search and files drawer.** Search is a pill above the keyboard with kind buttons and a result card. The drawer lists sections as pills and has its own view menu (sort, filter, reveal, folders, favorites) and file search.
- A recovery draft that differs from the note only in a JSON key is no longer discarded as an unchanged Canvas or Sketch.
- A rename made while sync compares a conflict no longer freezes the app.
- Quick edits are written in the order they were made, and an edit cannot cross into the vault opened after it.
- Developer tooling: the native task-board check opens the redesigned Create menu again and also runs on Windows (without screenshots).

## Files readable through the asset protocol

- **Only the open vault** — Pictures and other files of a vault you have closed or switched away from can no longer be loaded by the application window, and neither can Amby's own data in `.amby/` (images in the archive still show in its preview). Byte ranges for audio and video work as before.
- **Archive preview pictures on Windows** — Local images are no longer dropped from archive and snapshot previews because of the `\\?\` form of the vault path.

## Performance

- **Saving and crash recovery during a reindex** — Full-vault reindexing now walks the disk and prepares the sidebar tree, property cache, and database projections outside the vault mutation queue and mutation gate, taking a queue turn only to publish after confirming no writes or vault switches intervened. Note saves proceed in order without waiting for the scan, and crash-recovery drafts run on their own queue so they never wait behind a reindex.

- **Concurrent saves on Linux** — Checked note and sync replacements now verify the displaced file on Linux (and Android 11+) using `renameat2(RENAME_EXCHANGE)` where the filesystem supports it. An outside save that lands between Amby's comparison and replacement is put back in place, kept in version history (`external-save`, even when automatic history is off), and surfaced as a conflict.

- **Saves on Windows hold off other writers** — From the moment Amby compares a note to the moment it replaces it, a program that saves into the file itself is refused instead of having its change overwritten. If another program already has the note open for writing, the save fails and Amby keeps the text as a draft. A program that replaces the whole file at that exact instant is still not covered.

- **Web page tab prototype (development builds).** Merged with `dev` and hardened native web views: Windows tabs now host WebView2 inside a dedicated child container window (so closing a tab does not remove Tauri's main-window resize/focus subclass), use an isolated `WebContext` directory with SmartScreen left enabled, and attach subframe navigation and user-gesture popup handlers before the first load; macOS tabs configure `WKWebViewConfiguration` (`javaScriptCanOpenWindowsAutomatically = false` and a non-persistent `WKWebsiteDataStore`) before `WKWebView` creation and replace `wry`'s popup delegate (inspecting user-gesture state without touching `window.screen()`) before the first load; modal overlay occlusion now also hides the native view whenever a modal dialog or menu locks body `pointer-events`; non-global IPv6 transition prefixes (`::ffff:0:0:0/96`, `64:ff9b:1::/48`) are refused, and web-tab URLs up to 64 KiB are allowed.

- Dependency: the yanked `field-offset` 0.3.6 is replaced by 0.3.8 in the lockfile.

- **Closing a tab** — The neighbouring tab is selected instead of the last one, so a long tab strip no longer jumps to its end.
