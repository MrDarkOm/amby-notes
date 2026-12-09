# `@amby/plugin-api`

Public runtime and TypeScript contract for Amby Notes plugins (`PLUGIN_API_VERSION = 1`).

Plugins may import only `@amby/plugin-api` (plus `@amby/plugin-api/testing` in tests), React (`react`, `react-dom`, `react/jsx-runtime`), third-party npm packages, and their own source files. At runtime, the Amby host provides the implementation through `globalThis.__AMBY_SHARED_MODULES__["@amby/plugin-api"]` and externalizes only React specifiers plus `@amby/plugin-api` when bundling official packages.

## Entry points

- `@amby/plugin-api` — runtime surface and full TypeScript types.
- `@amby/plugin-api/testing` — test utilities for plugin unit and component tests.
- `@amby/plugin-api/theme.css` and `@amby/plugin-api/build-tailwind` — shared Tailwind 4 theme tokens and build-time utility compiler.

## Exports (`@amby/plugin-api`)

### Version & Extension Contract

| Export                                                                                                                                                                                                                                                                                                                                                                                                                                           | Contract                                                                                                                                                                                                                                                       |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PLUGIN_API_VERSION`                                                                                                                                                                                                                                                                                                                                                                                                                             | Numeric major API version (`1`). Matches `manifest.apiVersion`.                                                                                                                                                                                                |
| `ModuleDefinition`, `ModuleManifest`, `ModulePermission`, `ModuleHostContext`, `ExtensionApi`                                                                                                                                                                                                                                                                                                                                                    | Plugin lifecycle and host contribution API (`files`, `panels`, `commands`, `tasks`, `treeDecorations`, `tabKinds`, `editorExtensions`, `workspaceEvents`, `i18n.addResources`). All registrations and i18n bundles are cleaned up automatically on deactivate. |
| `PanelDef`, `ActionDef`, `PanelRenderProps`, `PanelId`, `ActionContext`, `Tab`, `TabKind`, `TabTarget`, `TabRenderHost`, `TabKindContribution`, `TreeDecorationProvider`, `FilesPanelViewContribution`, `CreateSectionProvider`, `EmptyTabSection`, `EditorExtensionContribution`, `EditorFrameProps`, `NoteTrailProps`, `NoteProviderProps`, `AppendHeadingsResult`, `PageCrumb`, `PageMenuItem`, `PageMenuGroup`, `PageFocusTabs`, `HeaderTab` | Typed host integration contracts for contributed panels, commands, tabs, tree decorations, and editor extensions.                                                                                                                                              |

### Storage Facade (Vault, Databases, Workshop Format)

| Export                                                                                                                                                                                                                                                                                                                                                                                                                                             | Contract                                                                                      |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `isTauri()`                                                                                                                                                                                                                                                                                                                                                                                                                                        | Returns whether the host is running in the native desktop runtime.                            |
| `openVault()`                                                                                                                                                                                                                                                                                                                                                                                                                                      | Opens the host folder picker and returns the selected path or `null`.                         |
| `readNote`, `writeNote`, `createFolder`, `deleteItem`, `searchNotes`, `getNoteProperties`, `listNoteReferences`, `pickAssetFile`, `exportTextFile`                                                                                                                                                                                                                                                                                                 | Core vault/note/asset operations routed through the host storage boundary.                    |
| `getDatabaseNoteContext`, `getDatabaseView`, `queryDatabase`, `applyDatabaseValueBatch`, `updateDatabaseRelationValue`, `updateDatabaseViewConfig`, `createDatabaseProperty`, `renameDatabase`, `importDatabaseAsset`, `resolveDatabaseAssetPaths`                                                                                                                                                                                                 | Narrow database query and mutation operations (revision- and generation-checked in Rust).     |
| `listProjects`, `refreshProjects`, `initWorkshop`, `completeWorkshop`, `updateWorkshop`, `resolveWorkshopFolder`, `createStory`, `createWorkshopSection`, `removeWorkshopSection`, `reorderWorkshopSections`, `updateTextLevels`, `addTextStatus`, `addStoryLinks`, `ensurePlotLinks`, `createTextPage`, `moveTextPage`, `createWorkshopEntity`, `listTextStats`, `listNotebooks`, `getDossierTemplate`, `updateDossierTemplate`, `workshopImport` | Workshop vault-format operations (Rust-owned; idempotent per `operationId` where applicable). |
| `ProjectOperationError`, `DatabaseOperationError`                                                                                                                                                                                                                                                                                                                                                                                                  | Typed error classes thrown by project and database operations.                                |

### Localization (`i18n`)

| Export                                        | Contract                                                                                                                                                                      |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `api.i18n.addResources(lang, bundle)`         | Registers a plugin translation bundle under namespace `context.moduleId` (cleaned up on deactivation). Host-rendered labels can reference plugin keys via `<moduleId>:<key>`. |
| `useT(namespace)`                             | React hook returning `{ t, language, i18n }` scoped to `[namespace, "translation"]` (plugin keys first, host shared keys fallback).                                           |
| `getT(namespace)`                             | Imperative `TFunction` scoped to `[namespace, "translation"]` that tracks the active language dynamically.                                                                    |
| `createPluginI18n(namespace)`                 | Convenience factory returning `{ useT, t, getLanguage }` bound to one plugin namespace.                                                                                       |
| `getLanguage()`, `onLanguageChange(listener)` | Reads and subscribes to host interface language changes.                                                                                                                      |

### Notices & Operation Errors

| Export                          | Contract                                                                                              |
| ------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `ShownError`                    | Error wrapper carrying already-localized user text (never raw backend messages).                      |
| `operationErrorText(error, t?)` | Maps known storage, database, and project errors to localized user text by stable code.               |
| `projectErrorText(t, error)`    | Convenience wrapper with `t` first for workshop operations.                                           |
| `reportOperationError(error)`   | Logs the stable failure code and returns localized user text.                                         |
| `NoticeLine`                    | Inline notice component following Amby notice level styling (`info`, `warning`, `error`, `decision`). |

### UI Kit & Workspace Chrome

| Export                                                                                                                                                                                                                  | Contract                                                                             |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `Button`, `Input`, `Switch`, `Fold`, `AmbySelect`                                                                                                                                                                       | Core themed form and interactive primitives.                                         |
| `Dialog`, `DialogContent`, `DialogHeader`, `DialogFooter`, `DialogTitle`, `DialogDescription`                                                                                                                           | Accessible modal dialog primitives with host focus-return handling.                  |
| `DropdownMenu`, `DropdownMenuTrigger`, `DropdownMenuContent`, `DropdownMenuItem`, `DropdownMenuLabel`, `DropdownMenuSeparator`, `DropdownMenuSub`, `DropdownMenuSubTrigger`, `DropdownMenuSubContent`                   | Themed dropdown menu primitives.                                                     |
| `ContextMenu`, `ContextMenuTrigger`, `ContextMenuContent`, `ContextMenuItem`, `ContextMenuCheckboxItem`, `ContextMenuLabel`, `ContextMenuSeparator`, `ContextMenuSub`, `ContextMenuSubTrigger`, `ContextMenuSubContent` | Themed context menu primitives.                                                      |
| `PageHeaderBar`, `PageFloatingBar`, `contentWidthMenuItem`, `bottomBarMenuItem`                                                                                                                                         | Standard Amby tab page header, focus-mode chrome, and bottom floating bar.           |
| `PanelSectionHeading`, `SettingsRow`, `MotionSpinner`                                                                                                                                                                   | Sidebar section heading, settings row, and loading spinner matching native surfaces. |
| `IconValue`, `IconPickerButton`, `makeIconValue`                                                                                                                                                                        | Encoded icon/emoji renderer, picker, and encoder (`amby-icon:<name>:<color>`).       |
| `DatabaseCell`, `PropertyValue`, `GalleryCover`                                                                                                                                                                         | Host database property editor, value chips, and lazy cover image renderer.           |

### Workspace Stores, Config, Editor Contexts & Helpers

| Export                                                                                                                                                                                       | Contract                                                                                                                                                                                                                                |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `useDatabaseStore`, `useDocStore`, `useSettingsStore`, `useViewStateStore`, `usePanelSectionsStore`                                                                                          | Shared host Zustand stores for database catalog, open docs, preferences, favorites/widths/locks, and files-panel view state.                                                                                                            |
| `loadWorkspaceConfig`, `saveWorkspaceConfigPatch`                                                                                                                                            | Reads and patches per-vault workspace configuration (including `moduleSettings`).                                                                                                                                                       |
| `HeadingHintsContext`, `NotePageAboveContext`, `NotePagesDossierContext`                                                                                                                     | Host editor React contexts for heading hints and paged-note dossier frames.                                                                                                                                                             |
| `assetUrlForAbsolutePath`, `getMarkdownParser`, `missingHeadingNodes`                                                                                                                        | Host Tauri asset URL converter, Tiptap Markdown parser, and ProseMirror missing-heading helper.                                                                                                                                         |
| `ProseMirrorPlugin`, `ProseMirrorPluginKey`, `ProseMirrorDecoration`, `ProseMirrorDecorationSet`                                                                                             | Shared host ProseMirror runtime classes for Tiptap plugin bridges.                                                                                                                                                                      |
| `createCoverResolver`, `useCoverResolver`, `resolveGalleryPreview`, `cardProperties`, `draftsFromProperty`, `moveRowInOrder`, `parseViewSettings`, `applySettingsPatch`                      | Database cover resolution, card formatting, option drafts, row ordering, and view-config serialization helpers.                                                                                                                         |
| `cn`, `isEnterKey`, `adoptAsyncDisposer`, `logger`, `listenEvent`, `emitEvent`, `motionTransitions`, `EDITOR_CONTENT_WIDTH`, `ARC_COLORS`, `fileManagerPlace`, `remapPath`, `formatModified` | Shared utilities: class merging, IME-safe Enter check, async listener cleanup, structured logger, host event bus, motion presets, theme layout/palette tokens, OS file-manager label, path remapping, and relative modified timestamps. |

## Exports (`@amby/plugin-api/testing`)

| Export                                                                                                                                                   | Contract                                                              |
| -------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `chooseOption(name, option)`, `selectedText(name)`                                                                                                       | Testing Library helpers for interacting with `AmbySelect` comboboxes. |
| `databaseFailure(reason, raw?, code?)`, `projectFailure(code?, raw?)`, `projectRevisionConflict()`                                                       | Typed error factories matching desktop adapter failure shapes.        |
| `setTestLanguage(lang)`, `registerPluginResources(namespace, bundles)`, `removePluginResources(namespace, languages?)`, `getFixedTestT(namespace, lang)` | Test i18n lifecycle and fixed-language translator helpers.            |
| `formatShortcut(combo)`, `formatRedoShortcut()`                                                                                                          | Platform-aware shortcut label helpers for chrome assertions.          |

## Building a Community Plugin

Amby follows the Obsidian distribution and trust model for third-party plugins: community plugins are unsigned, run in the main renderer on `@amby/plugin-api` after an explicit user confirmation, and are controlled by the global **Third-party plugins** switch in **Settings → Plugins** (off by default). The network CSP stays closed (`connect-src 'self'`).

See the minimal working starter under [`example/`](example/) (`node packages/plugin-api/example/build.mjs`).

### Develop with developer mode

Use the regular Amby desktop app and Node.js 20.19+ or 22.12+ (LTS). In your plugin project,
install the SDK with `npm install --save-dev @amby/plugin-api` and install the React peer
dependencies. Add a `manifest.json` with the fields below and export your `ModuleDefinition`
as the default export of `src/index.tsx` (or `src/index.ts`, `src/index.jsx`, `src/index.js`).
You can put custom styles in `src/styles.css`.

```sh
npx amby-plugin build --watch
```

The CLI emits a single ESM `dist/index.js`, `dist/manifest.json` with `kind: "community"`, and
`dist/styles.css` with Tailwind utilities and your styles. The bundle shares React and the plugin
API with the host. Run `npx amby-plugin build` for a one-off build.

In **Settings → Plugins**, turn on **Developer mode**, choose **Load plugin folder…**, select
`dist/`, and confirm the third-party security prompt. Turn on **Third-party plugins** to run
the plugin. The app reloads the connected plugin after successful builds. Use **Reload** to retry
manually and **Disconnect** to forget the folder and restore any installed copy.
If you change the plugin ID, disconnect the folder and connect it again.

### Run your plugin from source

From the Amby repository, set `AMBY_DEV_PLUGINS` to your checkout directories and start
`npm run dev` or `npm run tauri dev`. Use absolute paths or paths relative to the Amby repository.
Separate multiple paths with the platform path delimiter (`:` on macOS and Linux, `;` on Windows).

```sh
AMBY_DEV_PLUGINS="../my-plugin:../another-plugin" npm run dev
```

Amby reads the ID from the checkout's `manifest.json`. Export a matching `ModuleDefinition` as
the default or a named export from `src/main.tsx`. To use another entry, add
`"amby": { "devEntry": "src/entry.ts" }` to the checkout's `package.json`.
Amby generates Tailwind utilities from the checkout's `src/` and includes its optional
`src/styles.css`. Bare dependencies resolve against the host first, so React and the plugin API
share the app's runtime.

Open a vault, turn on **Third-party plugins** in **Settings → Plugins**, then enable your plugin.
Restart the dev server to change the checkout list or entry paths.

### 1. Manifest (`manifest.json`)

```json
{
  "id": "example.hello-world",
  "name": "Hello World",
  "version": "1.0.0",
  "minAppVersion": "0.1.10",
  "apiVersion": 1,
  "author": "Your Name",
  "description": "Short summary of what the plugin does.",
  "authorUrl": "https://example.com"
}
```

- **Required fields:** `id`, `name`, `version` (strict SemVer, e.g. `1.0.0`), `minAppVersion` (strict SemVer), `apiVersion` (must be `1`), `author`, `description`.
- **Optional fields:** `maxAppVersion` (strict SemVer), `authorUrl` (`http://` or `https://`).
- **Reserved IDs:** built-in module IDs and the `amby.` prefix are reserved and refused for third-party plugins.
- **API compatibility:** Obsidian plugins are not compatible with Amby; manifests missing `apiVersion` are refused with a clear message.

### 2. Bundle Requirements (`main.js`)

- Emit a single **ESM** file named `main.js` with a **default export** implementing `ModuleDefinition` (from `@amby/plugin-api`).
- Mark **only** these four specifiers external:
  - `react`
  - `react-dom`
  - `react/jsx-runtime`
  - `@amby/plugin-api`
- Bundle all third-party npm dependencies into `main.js`.
- Because Amby loads `main.js` from a revoked `blob:` URL, rewrite those four external imports to read from `globalThis.__AMBY_SHARED_MODULES__[specifier]` during your build step (see [`example/build.mjs`](example/build.mjs) for a drop-in Vite/Rollup plugin).

### 3. Plugin Styles (`styles.css`)

An optional UTF-8 `styles.css` file is supported in both official and community plugins. The host injects it as `<style data-amby-module-style="<plugin-id>">` when the plugin activates and removes it on deactivation or uninstall.

Build your utilities locally so the CSS includes every class used by your plugin. The build helper uses Tailwind 4 (`@tailwindcss/postcss`) and PostCSS from your build environment. Point it at your own sources (glob paths or `{ raw: "…" }` entries) and append your custom stylesheet.

```js
import { readFile, writeFile } from "node:fs/promises"
import { buildTailwindUtilities } from "@amby/plugin-api/build-tailwind"

const utilities = await buildTailwindUtilities({
  pluginId: "example.hello-world",
  content: ["./src/**/*.{ts,tsx}"],
})
const styles = await readFile("src/styles.css", "utf8")
await writeFile("dist/styles.css", utilities + styles)
```

With a custom Tailwind 4 build, import Tailwind's theme by reference, import `@amby/plugin-api/theme.css`, and emit utilities into a per-plugin sublayer under the host's `plugins` layer using `@source` directives:

```css
@import "tailwindcss/theme.css" theme(reference);
@import "@amby/plugin-api/theme.css";
@import "tailwindcss/utilities.css" layer(plugins.example-hello-world) source(none);
@source "./src/**/*.{ts,tsx}";
```

The host declares `@layer theme, base, components, plugins, utilities;` so unscoped plugin utilities in `@layer plugins.<layer-id>` (the plugin ID with dots replaced by dashes) beat host `base` and `components` styles without overriding host responsive utilities on host elements. Host `utilities` and unlayered host or custom rules take precedence over layered plugin utilities, including when a host declaration and a plugin-only responsive variant set the same property; use non-overlapping variants (such as `max-sm:` + `sm:`) or plugin-scoped custom rules outside the utility layer for those combinations. Avoid `!important` utilities (the build helper strips `!important`). Amby serves the provided stylesheet as-is.

**Scoping guidance**

- Prefix every custom class and data attribute with your plugin ID (for example `.my-plugin-card`, `[data-my-plugin-panel]`).
- Use Amby v2 design tokens — either via Tailwind utilities (`bg-surface`, `bg-surface-raised`, `bg-surface-overlay`, `bg-surface-sunken`, `hover:bg-surface-hover`, `text-fg`, `text-fg-muted`, `border-line`, `bg-accent`, `text-fg-on-accent`, `ring-focus`, `bg-warning-soft`, `text-warning-fg`, `border-warning-line`) or CSS custom properties (`var(--color-surface)`, `var(--color-surface-raised)`, `var(--color-fg)`, `var(--color-fg-muted)`, `var(--color-line)`, `var(--color-accent)`, `var(--color-{danger,decision,warning,info,success}-{soft,fg,line})`) — so your UI matches light, dark, and portable themes. All `--color-*` tokens hold full CSS colours (do not wrap them in `hsl(...)`).
- `@amby/plugin-api/theme.css` resets Tailwind's default colour palette (`--color-*: initial;`) and default font/radius/shadow scales: default palette utilities such as `bg-red-500`, `text-white`, or `bg-slate-200` generate no CSS. Use semantic Amby tokens instead.
- Avoid broad element or global chrome selectors (`*`, `body`, `html`, `button`, `.ProseMirror`, header/dock/dialog layout overrides) and avoid `!important` on host containers.
- Do not reference remote URLs (`url(https://...)`, `@import`): the packaged CSP blocks remote origins.

### 4. Packaging & Distribution

- **ZIP file:** place `manifest.json`, `main.js`, and optional `styles.css` either at the archive root or inside a single top-level directory. No extra files, nested folders, symlinks, or path traversal are permitted.
- **GitHub Releases:** commit `manifest.json` (and optionally `versions.json` mapping `"<pluginVersion>": "<minAppVersion>"` for older Amby versions) to your default branch, create a GitHub Release tagged with the exact SemVer version (no `v` prefix), and attach `manifest.json`, `main.js`, and optional `styles.css` as release assets. Users install via `owner/name` or `https://github.com/owner/name` and receive in-app **Update** notifications when a newer compatible release is published.
- **`.amby-pkg`:** also accepted by **Add your own plugin** (signature not required for community IDs; a validly officially signed allow-listed package is treated as official).

### 5. Publish to the Community List

To appear in the **Community** tab of Amby's Plugin Store:

1. Include `"kind": "community"` and `"apiVersion": 1` in your `manifest.json` (built-in IDs and the `amby.` prefix are reserved).
2. Commit `manifest.json` and `versions.json` (`"<pluginVersion>": "<minAppVersion>"`) to your repository's default branch.
3. Publish a GitHub Release tagged with the exact SemVer version (no `v` prefix) containing your release assets (`manifest.json`, `main.js`, optional `styles.css`, and `<id>-<version>.amby-pkg` if shipping a package archive).
4. Open a pull request to [`MrDarkOm/AmbyNotes-Plugins`](https://github.com/MrDarkOm/AmbyNotes-Plugins) adding an entry (`id`, `name`, `author`, `description`, `repo`) to `community-plugins.json`.
