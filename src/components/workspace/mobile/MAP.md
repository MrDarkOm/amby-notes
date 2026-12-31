# Mobile shell map

Where things are. How they work, the rules and the traps: [details](details/MAP.md).

Owns the phone workspace shell (Android/iOS WebView, selected by `isMobileShell()` in
[workspace-orchestration.tsx](../workspace-orchestration.tsx)). Shares single-pane content
routing with focus mode via [single-pane-content.tsx](../orchestration/single-pane-content.tsx);
never duplicates orchestration, autosave, or watcher reconciliation.

- **Lazy shell entry** — [mobile-layout.tsx](mobile-layout.tsx)
- **Header islands (nav, path, sync)** — [header-islands.tsx](header-islands.tsx)
- **Thin tab strip (2+ tabs)** — [tab-strip.tsx](tab-strip.tsx)
- **Bottom chrome (tabs, search, more; "+")** — [bottom-islands.tsx](bottom-islands.tsx)
- **Keyboard toolbar, "Aa" and caret pad** — [keyboard-toolbar.tsx](keyboard-toolbar.tsx), [keyboard-panels.tsx](keyboard-panels.tsx), [keyboard-commands.ts](keyboard-commands.ts)
- **Files drawer view menu** — [panel-tree-menu.tsx](panel-tree-menu.tsx)
- **Floating menus: "…", "+" and templates** — [floating-layer.tsx](floating-layer.tsx), [mobile-menu-overlay.tsx](mobile-menu-overlay.tsx), [mobile-create-overlay.tsx](mobile-create-overlay.tsx)
- **Tab overview grid and new tab screen** — [mobile-tabs-overview.tsx](mobile-tabs-overview.tsx), [mobile-new-tab-screen.tsx](mobile-new-tab-screen.tsx)
- **Panel gestures and selection** — [panel-swipe.ts](panel-swipe.ts), [mobile-panels.ts](mobile-panels.ts), [side-panel.tsx](side-panel.tsx)
- **Full-screen search, files start screen** — [mobile-search-screen.tsx](mobile-search-screen.tsx), [mobile-files-start.tsx](mobile-files-start.tsx)
- **Mobile Help and Settings** — [mobile-help-sheet.tsx](mobile-help-sheet.tsx), [mobile-settings-screen.tsx](mobile-settings-screen.tsx), [note-text-size.ts](note-text-size.ts)
- **Settings pages (General, Appearance, Interface, Editor)** — [mobile-settings-sections.tsx](mobile-settings-sections.tsx)
- **Drawer section controls, properties menu** — [section-tools.ts](section-tools.ts), [properties-menu.tsx](properties-menu.tsx), [panel-empty.tsx](../panels/panel-empty.tsx)
- **Vault card actions** — [vault-actions-context.ts](vault-actions-context.ts)
- **Bottom sheet primitive** — [mobile-sheet.tsx](mobile-sheet.tsx); [notice pills](mobile-notices-overlay.tsx)
- **Keyboard state and toolbar** — [keyboard-store.ts](keyboard-store.ts), [keyboard-viewport.ts](keyboard-viewport.ts), [keyboard-toolbar.tsx](keyboard-toolbar.tsx), [keyboard-toolbar-config.ts](keyboard-toolbar-config.ts), [bottom-chrome.tsx](bottom-chrome.tsx)
- **Scroll-hide visibility** — [use-island-visibility.ts](use-island-visibility.ts)
- **Ephemeral shell UI state** — [use-mobile-shell-store.ts](use-mobile-shell-store.ts)
- **Android Back (resolver, wiring)** — [back-stack.ts](back-stack.ts), [use-android-back.ts](use-android-back.ts)
- **Editor-published chrome bridge** — [mobile-chrome-store.ts](mobile-chrome-store.ts)
- **Styles and geometry tokens** — [mobile.css](../../../themes/areas/mobile.css), [space.css](../../../themes/tokens/space.css), [elevation.css](../../../themes/tokens/elevation.css)

- [native-insets.ts](native-insets.ts) — Heights of the system bars from Android
- [mobile-vault-picker.tsx](mobile-vault-picker.tsx), [mobile-vault-list.ts](mobile-vault-list.ts), [android-vault-folder.tsx](android-vault-folder.tsx), [use-saved-vault-selection.ts](use-saved-vault-selection.ts) — Workspace selection and Android folder setup

Desktop-only actions are absent and databases are read only; see the
[screen inventory](../../../../docs/road/android-screen-inventory.md).
