# Modules and packages map

Where things are. How they work, the rules and the traps: [details](details/MAP.md).

Owns feature lifecycle, capability checks, registries, profiles and package clients.
Feature UI lives under [workspace](../../components/workspace/MAP.md).

- **Public module API / types** — [index.ts](index.ts), [types.ts](types.ts)
- **Module activation / deactivation** — [host/module-host.ts](host/module-host.ts), [host/execution-policy.ts](host/execution-policy.ts), [host/plugin-download-notice.ts](host/plugin-download-notice.ts)
- **Shared-module bridge and plugin API** (query projection and error identity in [runtime tests](host/plugin-api-runtime.test.tsx)) — [host/shared-modules.ts](host/shared-modules.ts), [workspace runtime](../../components/workspace/plugins/plugin-api-runtime.ts), [testing runtime](../../components/workspace/plugins/plugin-api-testing.ts), [packages/plugin-api](../../../packages/plugin-api/README.md)
- **Plugin scopes, portals and tokens** — [host/plugin-root.tsx](host/plugin-root.tsx), [host/plugin-portals.ts](host/plugin-portals.ts), [host/plugin-contributions.tsx](host/plugin-contributions.tsx) (stable `NoteProvider` / `EditorFrame` / `NoteTrail` host keeping open editors mounted across plugin toggles), [theme token validation](../../themes/plugin-tokens.ts), [native token validation](../../../src-tauri/src/package_manager/plugin_tokens.rs)
- **Document editors and AI for plugins** — `DocumentEditorRegistry` in [host/registries.ts](host/registries.ts), drawn by [document-layer-editor.tsx](../../components/workspace/editor/document-layer-editor.tsx); [host/plugin-ai.ts](host/plugin-ai.ts) gates `api.ai`, and [plugin-ai-service.ts](../../components/workspace/plugins/plugin-ai-service.ts) keeps connections and keys in the host
- **Plugin API parts** — `plugin-*` and `editor-targets` in [host/](host/) (commands, settings, notes, network, secrets, panels and tabs in `plugin-surfaces`, menus, events); [workspace side](../../components/workspace/plugins/)
- **Shared contracts** — [catalog.ts](catalog.ts), [panel types](host/panel-types.ts), [editor types](host/editor-types.ts), [tab types](host/tab-types.ts), [settings](host/settings-target.ts)
- **Registries / SDK / capabilities / hooks** — [host/registries.ts](host/registries.ts), [host/sdk.ts](host/sdk.ts), [host/use-contributions.ts](host/use-contributions.ts), [host/capability-broker.ts](host/capability-broker.ts)
- **Built-in feature definitions** — [workspace built-ins](../../components/workspace/plugins/builtins.ts), workspace feature `*-module.tsx` files, [Browser](../../components/workspace/web-tab/MAP.md) (opt-in in the macOS and Windows main window)
- **Safe mode** — [host/safe-mode.ts](host/safe-mode.ts)
- **Workspace profiles and module configuration** — [profiles.ts](profiles.ts), [workspace-modules.ts](workspace-modules.ts), [global-registry.ts](global-registry.ts), [plugin-state.ts](plugin-state.ts)
- **Package discovery / validation / install** — [package-manager/](package-manager/) (`registry.ts`, `catalog.ts`, `catalog-install.ts`, `community-install.ts`, `controls.ts`, `validator.ts`, `installer.ts`, `install-errors.ts`). The store's details pane loads a README and the last release date through [store-details.ts](package-manager/store-details.ts) (Rust `fetch_plugin_store_details`: GitHub-rendered README HTML, release date and package size, cached per session). [readme-html.ts](package-manager/readme-html.ts) cleans the HTML again; README images load through `fetch_plugin_readme_image` (GitHub image hosts only) as `data:` URLs, so the CSP stays closed to remote images
- **Community runtime / sandbox / revocation** — [community/](community/)
- **Native package boundary and publication** — [commands/modules.rs](../../../src-tauri/src/commands/modules.rs), [package_manager/](../../../src-tauri/src/package_manager/mod.rs), [plugin_zip.rs](../../../src-tauri/src/plugin_zip.rs)
- **Module and plugin settings** — [settings-modules.tsx](../../components/workspace/settings/settings-modules.tsx), [settings-plugins.tsx](../../components/workspace/settings/settings-plugins.tsx), [settings-community-plugin-dialog.tsx](../../components/workspace/settings/settings-community-plugin-dialog.tsx), [use-module-install-flow.ts](../../components/workspace/settings/use-module-install-flow.ts)

## Files of the host by name

- [plugin-commands.ts](host/plugin-commands.ts), [plugin-menus.ts](host/plugin-menus.ts) — Commands with shortcuts; items of the note and selection menus
- [plugin-settings.ts](host/plugin-settings.ts), [plugin-secrets.ts](host/plugin-secrets.ts) — Settings of a plugin; secrets in the system's key store
- [plugin-notes.ts](host/plugin-notes.ts), [plugin-events.ts](host/plugin-events.ts) — Note operations and events. The [workspace service](../../components/workspace/plugins/plugin-notes-service.ts) checks plugin lifetime and vault activation across asynchronous calls. A pending recovery decision blocks `notes.edit` with `conflict`.
- [plugin-network.ts](host/plugin-network.ts) — Requests of a plugin
- [plugin-package.ts](host/plugin-package.ts) — Files of the plugin's own package
- [plugin-surfaces.ts](host/plugin-surfaces.ts) — Panels and tabs of a plugin
- [plugin-ids.ts](host/plugin-ids.ts), [plugin-error.ts](host/plugin-error.ts) — IDs of panels and tabs; error codes of the API
- [editor-targets.ts](host/editor-targets.ts) — Where a plugin inserts text
- [observable-registry.ts](host/observable-registry.ts), [same-heading-hints.ts](host/same-heading-hints.ts) — Registry that tells about changes; comparison of heading hints
- [development-plugins.ts](host/development-plugins.ts), [dev-plugin-sources.ts](host/dev-plugin-sources.ts) — Plugins from a folder in the app; checkouts in a development run

## Files of packages by name

- [install-plugin-package.ts](package-manager/install-plugin-package.ts) — One way to install, used by every screen
- [plugin-updates.ts](package-manager/plugin-updates.ts), [plugin-auto-updates.ts](package-manager/plugin-auto-updates.ts) — Updates by hand and at the start
- [test-signing.ts](package-manager/test-signing.ts) — Keys for tests only
- [isolated-runtime.ts](community/isolated-runtime.ts), [sandbox.ts](community/sandbox.ts), [revocation.ts](community/revocation.ts) — Code run with `amby` only; the sandbox; revoked plugins

## Before a change

Read the package-version contract in [engineering.md](../../../docs/engineering.md) before changing
installation or activation. A disabled module must not keep capabilities.
