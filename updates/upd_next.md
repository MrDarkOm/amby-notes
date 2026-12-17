# Amby — Next version

## What's new

- **Sync:** custom icons and favorites now sync between devices. They move from the device-only session file into `.amby/icons.jsonl` and `.amby/favorites.jsonl` once, with a backup; older Amby versions no longer see them in a vault opened by this version.
- **Folders:** rename a folder right from its title on the folder page.
- **Canvas:** cards now tint both the full border and background fill, render Markdown typography cleanly, and support horizontal/vertical text positioning, bold styling (`Cmd/Ctrl+B` while editing or via the selection bar), and text color.
- **Canvas:** trackpad two-finger scroll pans smoothly in all directions, pinch-to-zoom and `Cmd/Ctrl` + scroll zoom around the pointer, and zoom range now extends down to 5% (0.05×) and up to 400% (4×).
- **Excalidraw:** Obsidian `.excalidraw.md` files (`compressed-json` and `json` fences) now open directly in the Excalidraw editor and save edits back inside their Markdown wrapper without losing frontmatter or comments.

## Fixes

- **Sync:** moving a folder outside Amby keeps file identities when a nearby name such as `A.md` sorts before `A/`. An edit on another device follows the move.
- **Databases:** if Amby cannot read reciprocal links, the view reports the failure and offers a retry instead of showing an incomplete list.
- **File changes:** large sync batches reach open views faster. Repeated changes to the same path keep the latest event in its original position.
- **Sketch:** opening a standalone drawing still loads its sibling Markdown note, while an Obsidian drawing does not open itself as a second note.
- **Canvas:** holding Space to pan no longer flickers, lags, or accidentally triggers focused toolbar/menu buttons (such as the `...` menu), and inactive Canvas tabs no longer bleed through onto other tabs (such as Excalidraw).
- **Excalidraw:** eliminated heavy lag on large sketches by skipping JSON serialization on pan/zoom/hover frames, debouncing scene persistence during rapid edits, filtering DOM observer updates, keeping element caches warm during macOS trackpad pinch-zoom (`shouldCacheIgnoreZoom`), and removing costly `backdrop-blur` passes over the active canvas.
- **Code blocks:** stopped running full-grammar auto-detection on unknown or unspecified languages (such as Obsidian Excalidraw's `compressed-json` blocks) and skipped syntax highlighting for oversized blocks (>64 KB) to eliminate multi-second freezes when opening or editing them.
- **Properties:** the "old version of Amby" card in a note's notices goes away by itself after the automatic check and can be dismissed with "Got it"; notes that need a choice stay visible. Failed checks are now logged.
- **Block menu:** only one submenu is open at a time; opening "Turn into", "Align", "Caption and alt text" or the callout emoji closes the one that was open.
- **Block menu:** submenus now get the same blurred glass as the menu itself instead of plain transparency (most visible on Windows).
- **Tabs:** an open folder tab follows its folder when the folder is renamed, and a tab whose folder is gone says so instead of showing an empty page.
- **Security policy:** styles that components add while running, such as the scroll lock under dialogs and menus, the emoji picker and the code editor, are no longer refused. Scripts are still limited to the app's own files.

## For developers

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

- **Dependency checks:** removed 15 obsolete RustSec exceptions and recorded the remaining warnings for review.

- **Planning:** the December audit follow-up lists regression cases, review responsibilities and Android performance checks.
