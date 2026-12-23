# Web tab map (prototype, card 36)

A web page inside a tab, in a native view over the main window. Development builds only, macOS and
Windows, no button or menu item: run `window.ambyOpenWebTab("example.com")` in the developer tools
of the main window.

- [web-tab-tab.tsx](web-tab-tab.tsx): the tab kind, `openWebTab` and the installation.
  [use-web-tab-prototype.ts](use-web-tab-prototype.ts) loads it in development builds only.
- [web-tab-page.tsx](web-tab-page.tsx): toolbar and the empty rectangle the page is laid over.
- [overlay-occlusion.ts](overlay-occlusion.ts): the only place that decides whether something is
  drawn over the page. New menus and dialogs need nothing: the test is geometric.
- [web-view-sessions.ts](web-view-sessions.ts): one view per tab; when it is hidden and destroyed.
- [web-tab.ts](web-tab.ts): the address as the tab's file id (memory only, never in the session).

Native side: [web_view.rs](../../../../src-tauri/src/web_view.rs) (what a page may open),
[web_view/host.rs](../../../../src-tauri/src/web_view/host.rs) (the `wry` views and their refusals),
[commands/web_view.rs](../../../../src-tauri/src/commands/web_view.rs). The view is made with `wry`
directly; do not replace it with Tauri's `add_child`, which stops the main window being a webview
window (quit would not save) and gives the page Tauri's protocols.

Native check: `node scripts/run-native-web-tab.mjs`
([web-tab-ui.ts](../../../../tests/native/web-tab-ui.ts)).
Visuals: [web-tab.css](../../../themes/areas/web-tab.css).
