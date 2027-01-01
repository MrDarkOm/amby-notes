# Web tabs

On macOS and Windows, turn on Browser in Settings → Modules in the main window; then
type an address into the search window (“+” of a tab strip) and choose “Open in browser”. The module is off in starter presets. Custom presets
remember the switch. An empty tab focuses the address bar and creates its native view after a
valid address is submitted and the page has room to appear.

- [browser-module.ts](browser-module.ts) lazy-loads [web-tab-tab.tsx](web-tab-tab.tsx) on activation.
  The tab kind is virtual. The [create action store](web-tab-store.ts) gives the
  [search window](../search-modal.tsx) its “Open in browser” row while the module is active.
- [web-tab-page.tsx](web-tab-page.tsx) owns the toolbar and the rectangle under the native view.
  [overlay-occlusion.ts](overlay-occlusion.ts) checks geometric overlap and modal pointer locks.
- [web-view-sessions.ts](web-view-sessions.ts) keeps one view per loaded tab. It hides the view while
  the tab is away and destroys it on close, vault switch or module disable. Disabling also closes
  pinned web tabs. Web tabs are excluded from the saved session and the reopen-closed-tab stack.

Settings → Modules → Browser is [web-tab-settings.tsx](web-tab-settings.tsx): the search engine
(`prefs.webSearchEngine`), clearing the web tabs' own store and the browsing history, through the
[web-view port](../../../lib/storage/web-view.ts). The history is a file of its own in the app data
folder ([web_view/history.rs](../../../../src-tauri/src/web_view/history.rs): 500 entries, never in a
vault, synced or logged). It is recorded from the status poll of a shown tab, so a page left before
it arrives is not listed. Clearing works with no tab open: `removeDataOfTypes` on the named macOS
store; on Windows a hidden temporary view calls WebView2 `ClearBrowsingData`. "Start over" removes both.

Native side: [web_view.rs](../../../../src-tauri/src/web_view.rs) (what a page may open, popup gate),
[web_view/host.rs](../../../../src-tauri/src/web_view/host.rs) (the `wry` views and their refusals),
[commands/web_view.rs](../../../../src-tauri/src/commands/web_view.rs) checks the main window and
active vault module before opening, showing or navigating a view. Cleanup stays available after
module disable. The view is made with `wry`
directly; do not replace it with Tauri's `add_child`, which stops the main window being a webview
window (quit would not save) and gives the page Tauri's protocols. On Windows each view sits inside
its own Win32 child container HWND (so `wry`'s `Drop` cannot remove Tauri's main-window subclass),
uses its own `WebContext` data directory with SmartScreen enabled, and registers WebView2's
`FrameNavigationStarting` and `NewWindowRequested` (`IsUserInitiated`) handlers before the first
load. Its `NavigationCompleted` handler takes back `committed` when nothing arrived from a server,
so the application's notice replaces WebView2's error page and the address stays out of the history. On macOS `WKWebViewConfiguration` disables `javaScriptCanOpenWindowsAutomatically` and sets a
website data store (named per app data folder on macOS 14+, else non-persistent) before `WKWebView` initialization, and a custom `WKUIDelegate`
replaces `wry`'s popup handler (checking user-gesture status without touching `window.screen()`)
before the first load.

Native check: `node scripts/run-native-web-tab.mjs`
([web-tab-ui.ts](../../../../tests/native/web-tab-ui.ts)).
Visuals: [web-tab.css](../../../themes/areas/web-tab.css).
