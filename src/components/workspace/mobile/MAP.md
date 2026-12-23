# Mobile shell map

Owns the phone workspace shell (Android/iOS WebView, selected by `isMobileShell()` in
[workspace-orchestration.tsx](../workspace-orchestration.tsx)). Shares single-pane content
routing with focus mode via [single-pane-content.tsx](../orchestration/single-pane-content.tsx);
never duplicates orchestration, autosave, or watcher reconciliation.

| Concern                                | Owner                                                                                                                                                                                                                                |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Lazy shell entry                       | [mobile-layout.tsx](mobile-layout.tsx)                                                                                                                                                                                               |
| Header islands (nav, path, sync)       | [header-islands.tsx](header-islands.tsx)                                                                                                                                                                                             |
| Thin tab strip (2+ tabs)               | [tab-strip.tsx](tab-strip.tsx)                                                                                                                                                                                                       |
| Bottom islands (undo, nav, tabs)       | [bottom-islands.tsx](bottom-islands.tsx), [island-layout.ts](island-layout.ts)                                                                                                                                                       |
| Tab overview grid and new tab screen   | [mobile-tabs-overview.tsx](mobile-tabs-overview.tsx), [mobile-new-tab-screen.tsx](mobile-new-tab-screen.tsx)                                                                                                                         |
| Panel gestures and selection           | [panel-swipe.ts](panel-swipe.ts), [mobile-panels.ts](mobile-panels.ts), [side-panel.tsx](side-panel.tsx)                                                                                                                             |
| Full-screen search, files start screen | [mobile-search-screen.tsx](mobile-search-screen.tsx), [mobile-files-start.tsx](mobile-files-start.tsx)                                                                                                                               |
| Mobile Help and Settings               | [mobile-help-sheet.tsx](mobile-help-sheet.tsx), [mobile-settings-screen.tsx](mobile-settings-screen.tsx), [note-text-size.ts](note-text-size.ts)                                                                                     |
| Bottom sheet primitive                 | [mobile-sheet.tsx](mobile-sheet.tsx)                                                                                                                                                                                                 |
| Keyboard state and toolbar             | [keyboard-store.ts](keyboard-store.ts), [keyboard-viewport.ts](keyboard-viewport.ts), [keyboard-toolbar.tsx](keyboard-toolbar.tsx), [keyboard-toolbar-config.ts](keyboard-toolbar-config.ts), [bottom-chrome.tsx](bottom-chrome.tsx) |
| Scroll-hide visibility                 | [use-island-visibility.ts](use-island-visibility.ts)                                                                                                                                                                                 |
| Ephemeral shell UI state               | [use-mobile-shell-store.ts](use-mobile-shell-store.ts)                                                                                                                                                                               |
| Android Back (resolver, wiring)        | [back-stack.ts](back-stack.ts), [use-android-back.ts](use-android-back.ts)                                                                                                                                                           |
| Editor-published chrome bridge         | [mobile-chrome-store.ts](mobile-chrome-store.ts)                                                                                                                                                                                     |
| Styles and geometry tokens             | [mobile.css](../../../themes/areas/mobile.css), [space.css](../../../themes/tokens/space.css), [elevation.css](../../../themes/tokens/elevation.css)                                                                                 |

Desktop-only actions are absent and databases are read-only; see the
[screen inventory](../../../../docs/road/android-screen-inventory.md).

Visual tokens follow [Appearance](../../../themes/MAP.md); animations use Motion (no CSS transitions or
keyframes). Phone timings come from `mobileTransitions` / `mobileTransition` in
[motion-config.ts](../../../lib/motion-config.ts) (the prototype's 160 / 210 / 270 ms tokens); desktop
`motionTransitions` stay as they are. Sheets, search, the tab strip, undo and tabs islands, toasts
and screen switches enter and leave with `AnimatePresence`. See [Workspace](../MAP.md) for shared
stores, tabs, and file actions.

Only the primary [touch editor](../editor/editor-surface-profile.ts) publishes title, breadcrumbs,
notices and history actions via [MobileChromePublisher](../editor/mobile-chrome-publisher.tsx).
Hidden tabs and database peeks must never take ownership of the shell controls.

[Platform selection](../../../lib/platform.ts) uses the build target supplied by Vite and falls back
to the browser user agent for previews. Search opens the full-screen [phone search](mobile-search-screen.tsx) (it reuses the desktop name ranking and note index, and registers with Back). The desktop search and Quick Open dialogs are not mounted on the phone. With no note open, [the files start screen](mobile-files-start.tsx) replaces the desktop empty state, and canvas, sketch, creative and plugin tabs show the desktop-only card. The note menu subscribes to published groups locally.

Side panels mount [PanelHost](../panel-host.tsx) on demand. The workspace owns panel assignments
and active sections. The selector overlays the active section. Long-press opens a context menu. Only the move command changes sides. Preserve the final
section on each side. Leave the outer 20 CSS pixels, selections and horizontal scrollers to native gestures.

[Panel gestures](panel-swipe.ts) lock direction after 8 CSS pixels. A single Motion value drives the
drawer translation and backdrop opacity without rendering the editor for each move. Keep the handlers
on the initiating surface through release, even after the dialog mounts. A cancelled gesture returns
to the starting state. The panel width in [mobile.css](../../../themes/areas/mobile.css) and the drag
distance use the same 86% viewport width capped at 320 CSS pixels.

[Vault selection](mobile-vault-picker.tsx) pins a compact vault trigger above the Files panel section switcher and opens a custom bottom sheet over the attached vault records, folder picker, and vault management.
[The display list](mobile-vault-list.ts) groups owner-profile aliases of the same private
vault without modifying saved records. The sheet resolves IDs against that list before calling
the shared vault loader. Management opens the
[existing dialog](../vault/vault-manager.tsx). The Android folder command always resolves the
private default vault, so it only runs during initial setup. Bottom sheets allow a downward pull
from the header or from the top of the scroll area.

Android Back requires the Tauri runtime and uses the shared Android detector so a separately built frontend can identify the WebView by user agent. Back runs in JS while the shell is mounted ([use-android-back.ts](use-android-back.ts) via Tauri
`onBackButtonPress`) and follows [back-stack.ts](back-stack.ts): keyboard, topmost dialog or menu (one
Escape), new tab, tab overview, settings section or root, full-screen search, tab menu, sheet, side panel, expanded path, note history, then
`window.AmbyAndroid.moveToBackground()`. Native `MainActivity` keeps a lowest-priority callback that only
moves the task to the background, so a web view or JS that is not ready still backgrounds the app. Never
finish the activity. [Android listener permissions](../../../../src-tauri/capabilities/main-mobile.json)
are limited to the main Android window. Back uses the same resized viewport as the toolbar, with a
visual viewport fallback for browsers.

[Island visibility](use-island-visibility.ts) tracks the restored offset without hiding actions.
[Mobile layout](mobile-layout.tsx) resets that guard when the active document changes and releases
it on the first pointer, wheel or keyboard input inside the content area.

The keyboard is "open" only when a focused touch editor (registered by
[useKeyboardEditorBinding](../tiptap/use-touch-editing.ts)) and a shrunken window
([keyboard-viewport.ts](keyboard-viewport.ts) from `resize`, `visualViewport` and rotation) agree. While
it is open [bottom-chrome.tsx](bottom-chrome.tsx) swaps the bottom islands for the formatting toolbar.
Toolbar buttons cancel the compatibility `mousedown` so the editor keeps focus; never cancel `pointerdown`
(WebKit then drops the click). Link and the slash button type their trigger so the editor's own suggestion lists open.
In a short window (under 480 CSS pixels) with the keyboard open the header islands, tab strip and top
padding are removed so the text keeps the room above the toolbar.

The island clearance is not padding on `.amby-mobile-content`: the container only exposes
`--amby-mobile-chrome-top` / `--amby-mobile-chrome-bottom` (tab strip, keyboard and compact variants adjust
them) and each scroller (editor, files start, folder view, desktop-only card) applies them as its own
padding plus `scroll-padding`. The text therefore runs the full screen and passes under the floating islands;
new scrollers in the mobile content must do the same. Both island rows use `mobileTransition("std", reducedMotion)`.
Measure scroll distance from the last turning point so slow swipes count. Dismissing the keyboard
reveals the controls and ignores automatic scrolling until the next user input.

The Android web view runs edge to edge (the native content view is padded only by side cutouts and the
keyboard) and reports no `env(safe-area-inset-*)`. `MainActivity` therefore hands over the system-bar heights
through `window.AmbyAndroid.insets()` and `window.__ambyApplyInsets`; [native-insets.ts](native-insets.ts) turns
them into `--amby-inset-top` and `--amby-inset-bottom`, which [mobile.css](../../../themes/areas/mobile.css) reads as `--amby-safe-top` and `--amby-safe-bottom` (falling back to
`env()` elsewhere). Opaque `amby-mobile-system-strip` elements (editor background, as the prototype's status bar) cover those bar zones, so text disappears under them and only the islands float over it.
The optional `AmbyAndroid.setSystemBarsLight` bridge selects dark icons for light backgrounds
and light icons for dark backgrounds. The web view measures the editor background on theme changes
and disconnects its observer when the shell unmounts.

[The phone recorder](../editor/use-view-position.ts) forwards scroll offsets to the session store
at most once per 100 ms during continuous scrolling. The first scroll, background capture and
unmount save immediately. The island listener still receives every offset.
