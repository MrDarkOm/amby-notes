# `@amby/plugin-api`

Public runtime and TypeScript contract for Amby Notes plugins (`PLUGIN_API_VERSION = 1`).

Plugins may import only `@amby/plugin-api` (plus `@amby/plugin-api/testing` in tests), React (`react`, `react-dom`, `react/jsx-runtime`), third-party npm packages, and their own source files. At runtime, the Amby host provides the implementation through `globalThis.__AMBY_SHARED_MODULES__["@amby/plugin-api"]` and externalizes only React specifiers plus `@amby/plugin-api` when bundling official packages.

## Entry points

- `@amby/plugin-api` — runtime surface and full TypeScript types.
- `@amby/plugin-api/testing` — test utilities for plugin unit and component tests.
- `@amby/plugin-api/theme.css` and `@amby/plugin-api/build-tailwind` — shared Tailwind 4 theme tokens and build-time utility compiler.

## Exports (`@amby/plugin-api`)

### Version & Extension Contract

| Export                                                                                                                                                                                                                                                                                                                                                                                                                                           | Contract                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PLUGIN_API_VERSION`                                                                                                                                                                                                                                                                                                                                                                                                                             | Numeric major API version (`1`). Matches `manifest.apiVersion`.                                                                                                                                                                                                                                                                 |
| `ModuleDefinition`, `ModuleManifest`, `ModulePermission`, `ModuleHostContext`, `ExtensionApi`                                                                                                                                                                                                                                                                                                                                                    | Plugin lifecycle and host contribution API (`files`, `panels`, `commands`, `tasks`, `treeDecorations`, `tabKinds`, `tabs`, `menus`, `events`, `editorExtensions`, `documentEditors`, `ai`, `dictation`, `workspaceEvents`, `i18n.addResources`). All registrations and i18n bundles are cleaned up automatically on deactivate. |
| `PanelDef`, `ActionDef`, `PanelRenderProps`, `PanelId`, `ActionContext`, `Tab`, `TabKind`, `TabTarget`, `TabRenderHost`, `TabKindContribution`, `TreeDecorationProvider`, `FilesPanelViewContribution`, `CreateSectionProvider`, `EmptyTabSection`, `EditorExtensionContribution`, `EditorFrameProps`, `NoteTrailProps`, `NoteProviderProps`, `AppendHeadingsResult`, `PageCrumb`, `PageMenuItem`, `PageMenuGroup`, `PageFocusTabs`, `HeaderTab` | Typed host integration contracts for contributed panels, commands, tabs, tree decorations, and editor extensions.                                                                                                                                                                                                               |

Editor contributions keep the open editors alive while plugins are enabled, updated or disabled.
A `NoteProvider` is context only: the editor is not rendered inside it, and DOM it renders next to
`children` is not shown (it sits in a hidden container). Frames, note trails and `TiptapPluginBridge`
components render inside the providers and see the contexts they provide. An `EditorFrame` receives
the editor as `children`; React events from the editor do not bubble through the frame's own
elements (use native listeners to observe them). A `tiptapExtensions` entry that adds only
ProseMirror plugins, shortcuts or input and paste rules is applied to open editors in place, with
the precedence Tiptap gives it (priority first, then the later registration first); one that adds
a node, mark, global attribute, command or other schema-level hook makes each open editor rebuild
once, keeping its Markdown, selection and scroll but not its undo history.

### Plugin nodes and marks in a note

A node or mark that a plugin adds through `tiptapExtensions` has no Markdown form of its own yet, so
the note saves it as ordinary text, and that is what is there the next time the note is opened:

- a block of text (`content: "text*"` or `"inline*"`) becomes a paragraph (a code block when the
  node is `code`);
- a container of blocks gives up its blocks, and a mark is dropped from its text;
- a node without content is saved as the HTML of its `renderHTML` when Markdown keeps that HTML
  unchanged, otherwise as its `renderText`.

Attributes are not saved. Keep anything that must survive in the text itself or in that HTML.

### Document editors (`api.documentEditors`)

`register({ layer, load })` supplies the editor of a document layer. `load` returns a dynamic import
and runs when the first document of the layer is shown, so an editor costs nothing at launch. The
host reads the file, saves what `onChange` publishes, and keeps recovery drafts, conflicts, history
and sync. An editor that delays `onChange` must call `onLocalEdit` at the first edit, publish on
unmount, and register its flush with `registerEditorSerialization`.

A layer accepts an editor only from the module that owns its format: `canvas` from `amby.canvas`,
`sketch` from `amby.excalidraw`. New file formats cannot be added by plugins yet. A community or
official package is one JavaScript file, so its `load` delays running the editor code but not
reading the file.

### What a plugin may do

A plugin runs inside the app with the app's access: there are no permissions to declare or to ask
for. People are told so before they install a community plugin, and can turn all third-party plugins
off. Say in your README what your plugin reads, changes and sends, and to whom.

`permissions` in the module definition, `api.hasPermission` and `api.requirePermission` remain from
an earlier design. They are not checked; use an empty list.

### Commands and shortcuts (`api.commands.registerCommand`)

A command appears in search once the typed text matches its title, and in **Settings → Shortcuts**
under the plugin's name, where people give it keys of their own.

```ts
activate(api) {
  api.commands.registerCommand({
    id: "stamp",
    title: () => t("commands.stamp"), // read each time, so it follows the language
    defaultShortcut: "Mod+Shift+D",
    isEnabled: () => ready,
    run: async () => { await stamp() },
  })
}
```

- `id` is unique inside your plugin: letters, digits, `.`, `_`, `-`, up to 64 characters. The saved
  shortcut belongs to it, so do not rename it. A plugin can have 100 commands.
- `defaultShortcut` is a wish. Write modifiers in the order `Mod`, `Ctrl`, `Alt`, `Shift` (`Mod` is ⌘
  on macOS and Ctrl elsewhere), then a key: `Mod+Shift+D`, `Mod+Alt+Space`, or a function key such as
  `F6`. Letters need two modifiers, because `Mod+D` and the like belong to the app and the editor. A
  form that is not allowed is refused with `invalidArgument`.
- The app's shortcuts win, then the person's choices, then plugin wishes. A command whose keys are
  taken still works from search. Shortcuts do nothing while a dialog is open.
- When `run` throws, Amby shows a notice with the command's title. Handle the failures you expect
  yourself.
- `registerCommand` returns a function that removes the command. Turning the plugin off removes all.

`api.commands.register` is something else: it adds a button to the dock.

### A panel of your own (`api.panels.registerPanel`)

```tsx
api.panels.registerPanel({
  id: "main",
  title: () => t("panel.title"), // read each time, so it follows the language
  icon: FileText,
  side: "right", // where the button appears first; "right" when omitted
  render: (props) => <ReportsPanel vault={props.vault} onOpenNote={props.onSelect} />,
})

api.commands.registerCommand({
  id: "show",
  title: () => t("commands.show"),
  run: () => api.panels.open("main"),
})
```

- The button is added after the others on its side. People can move it, hide it or drag it to the other
  side; the place is saved under `id`, so do not rename it. It stays saved while the plugin is off.
- `render` gets `PanelRenderProps`. A panel stays mounted after its first visit but is not drawn again
  while another panel is in front.
- `open` shows the panel, and works even if its button is hidden. Call it from a command, a menu or a
  click, not inside `activate`: the dock does not have the button yet at that moment.

`api.panels.register` is the older form with an id and a `labelKey` of the app. Use `registerPanel`.

### Tabs of your own (`api.tabs`)

```tsx
api.tabs.register({
  id: "report",
  title: (key) => t("report.title", { key }),
  icon: FileText,
  render: (key, host) => <Report id={key} onOpenNote={host.onOpenNote} />,
})

api.tabs.open("report", { key: "2026-12", newTab: true })
```

- `key` tells apart several tabs of one kind: text of up to 512 characters, empty when omitted. Put an
  id there, not the data. A tab that is open already is shown again; `newTab: true` always makes one.
- Without `newTab` the tab replaces the page in front, and Back returns to it.
- `host` is a `TabRenderHost`: `onRetitleTab`, `onOpenNote`, `onSplitRight` and others. Amby draws the
  frame only; use the page header of this package if you want the same header as a note.
- When the plugin is turned off, its open tab says so and comes back with the plugin. Like the graph,
  plugin tabs are not opened again after a restart. On phones they show a card instead.

### Menu items (`api.menus.register`)

```ts
api.menus.register({
  place: "note", // the note in the file tree, and "⋯" of the open note
  id: "report",
  title: () => t("menu.report"),
  isVisible: ({ path }) => path.startsWith("Projects/"),
  run: ({ noteId, path }) => api.tabs.open("report", { key: noteId }),
})

api.menus.register({
  place: "selection", // the toolbar over selected text, under the puzzle button
  id: "translate",
  title: () => t("menu.translate"),
  run: async ({ text, target }) => {
    if (target.insertText(` (${await translate(text)})`) !== "inserted") showInPanel()
  },
})
```

- `icon` is optional; without one the item gets the puzzle icon.
- `path` starts at the root of the vault and uses `/`. `isVisible` must be quick: read what you have.
- `target` is the end of the selection and works as in "Text at the cursor" below. Amby releases it when
  `run` ends, so return the promise of your work.
- The selection menu is in Live Preview only, and not on touch screens. A plugin can have 20 items.
- When `run` throws, Amby shows a notice with the title of the item.

### The Create menu (`api.panels.registerCreateSection`)

```tsx
api.panels.registerCreateSection({
  id: "reports",
  titleKey: "my.plugin:create.title", // a key added with `api.i18n.addResources`
  icon: FileText,
  subscribe: (listener) => store.subscribe(listener), // when the list changes
  getOptions: () => [
    {
      id: "report",
      icon: FileText,
      title: t("create.report"),
      onSelect: (ctx) => {
        ctx?.openTab({ kind: "report", fileId: "new", title: t("create.report") }, { newTab: true })
      },
    },
  ],
})
```

- Up to two options stand in the menu itself; more go into a submenu with the plugin's name.
- Name an option by what appears ("Report"): the menu is already called "Create".
- Answer `getOptions` from your data, not from a mounted panel: the menu opens with the panel closed too.
- `ctx` has `activatePanel(id)` and `openTab(target, options)`. It is missing in Amby before
  0.1.11-dev.2 and until the workspace is ready.
- `dropdownGroups` puts the options of one `group` under a heading of their own.

### What happens in the workspace (`api.events.on`)

```ts
const stop = api.events.on("noteSaved", ({ noteId, path }) => refresh(noteId))
```

| Event          | When                                                                     | What comes         |
| -------------- | ------------------------------------------------------------------------ | ------------------ |
| `noteOpened`   | A note came to the front: opened, or its tab was chosen                  | `{ noteId, path }` |
| `noteSaved`    | The text of a note reached the disk from the editor in this window       | `{ noteId, path }` |
| `vaultChanged` | Files changed outside this editor: another program, sync, another window | `{ paths }`        |

- Events come after the fact. A listener cannot delay, change or stop a save, and its errors are only
  written to the log.
- They carry no text. Read the file when you need it, and expect that it has changed again since.
- `vaultChanged` comes in groups, on computers only. A path in it may no longer exist, may be a folder,
  and may be a file Amby itself has written.
- Do not write to a note from its own `noteSaved` without a check that ends the circle.
- Listeners end with the plugin. `api.workspaceEvents.onPathsMoved` reports renames and moves.

In all four, `id` is unique inside your plugin: letters, digits, `.`, `_`, `-`, up to 64 characters. A
bad or repeated id is refused with `invalidArgument`. `open` answers `unavailable` when no vault is open.

### Plugin settings (`api.settings`)

```ts
const saved = await api.settings.read("device")
const language = typeof saved.language === "string" ? saved.language : "en"

await api.settings.update("device", { language: "ru" }) // other keys stay
await api.settings.update("device", { language: undefined }) // removes the key

const stop = api.settings.onChange((scope) => reload(scope))
```

- `"vault"` is kept in the vault's folder, in `.amby/workspace.json`; `"device"` is kept in the app's
  own data and is the same for every vault. Amby's sync carries neither to other devices, so save
  what must travel as a file in the vault. Neither is a place for passwords or keys: both are plain text.
- Values are plain JSON, up to 256 KB for each scope. The file can be edited by hand or by an older
  version of your plugin, so check what you read.
- `onChange` reports the updates made by your plugin in this window, not edits of the file from outside.
- Settings stay when the plugin is turned off or removed.
- Codes: `unavailable` (no vault is open), `tooLarge`, `invalidArgument`, `cancelled` (the plugin was
  turned off), `failed`.

### Settings that Amby draws (`settingFields`)

Declare the fields and Amby draws them in **Settings → Plugins**, saves them and checks what it
reads back. You write no component.

```ts
const settingFields: PluginSettingField[] = [
  { key: "grid", type: "toggle", label: "settings.grid", default: false },
  {
    key: "theme",
    type: "select",
    label: "settings.theme",
    default: "app",
    scope: "device",
    options: [
      { value: "app", label: "settings.themeApp" },
      { value: "dark", label: "settings.themeDark" },
    ],
  },
  { key: "fontSize", type: "number", label: "settings.fontSize", default: 20, min: 8, max: 64 },
  { key: "folder", type: "text", label: "settings.folder", default: "Drawings" },
]

export default { manifest, activate, settingFields } satisfies ModuleDefinition

// in your code
const { grid, theme } = await api.settings.values(settingFields)
api.settings.onChange(() => reload()) // also fires when the person changes a field
```

- `label`, `description`, `section` and option labels are translation keys of your resources, or plain
  text.
- Fields with the same `section` are shown together under it, in the order each section first appears.
- A value that does not fit its field (wrong type, outside `min`/`max`, not among the options) reads
  as the default. A declaration that cannot be drawn is left out.
- `settings` (your own component) may be used too; it is shown below the fields.
- Amby versions without this feature ignore `settingFields` and have no `api.settings.values`, so set
  `minAppVersion` to the first version that has it.

### Text at the cursor (`api.editor`)

Take the place first, then do the slow work: the place follows the text while
the person keeps typing.

```ts
const target = api.editor.captureTarget()
if (!target) return // no note is open for editing
try {
  const result = target.insertText(await makeText())
  if (result !== "inserted") showInPanel() // never lose the text
} finally {
  target.release()
}
```

- The place is the cursor (or the end of the selection) of the note editor used last, in Live
  Preview or Source. Opening your panel or search does not lose it.
- `insertText` can be called many times; each call is one undo step and continues after the last.
- The text is plain. In Live Preview each line becomes a paragraph and Markdown signs stay ordinary
  characters. In Source it is inserted as if typed.
- `"targetGone"`: the note was closed, its view was switched, or the text around the place was
  deleted. `"readOnly"`: the note is locked now; the same target works again once it is unlocked.
- It does not move the focus. One call takes up to 1,000,000 characters.

### Web requests (`api.network.fetch`)

There are two ways to the web:

|                                     | `fetch`, `XMLHttpRequest`, `WebSocket`, `FontFace`                               | `api.network.fetch`   |
| ----------------------------------- | -------------------------------------------------------------------------------- | --------------------- |
| Addresses                           | `https`, `wss`; `http` and `ws` only on this computer (`localhost`, `127.0.0.1`) | any `http` or `https` |
| CORS                                | the service must allow it, as in a browser                                       | not needed            |
| Streaming, web sockets              | yes                                                                              | no                    |
| Stops when the plugin is turned off | no: stop it yourself in `deactivate`                                             | yes                   |

The first way is what libraries you bundle use by themselves; it needs Amby newer than 0.1.10. A
streamed answer:

```ts
const response = await fetch("https://api.example.com/stream", { signal: controller.signal })
const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader()
for (let part = await reader.read(); !part.done; part = await reader.read()) show(part.value)
```

Most services refuse calls from a page, so for an ordinary request ask the app. It takes what `fetch`
takes and answers with an ordinary `Response`:

```ts
const response = await api.network.fetch("https://api.example.com/translate", {
  method: "POST",
  headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
  body: JSON.stringify({ text }),
  signal: controller.signal,
  timeoutMs: 60_000, // for the whole request; 30 seconds by default, 5 minutes at most
})
if (!response.ok) throw new Error(`The service answered ${response.status}`)
const { translation } = await response.json()
```

- Any `http` or `https` address works, also a server on this computer. No CORS headers are needed.
- As with `fetch`, a status such as 404 is an answer, not an error. Codes: `network` (not reached),
  `timeout`, `tooLarge`, `cancelled` (your `signal`, or the plugin was turned off),
  `invalidArgument` (address, method or header), `unavailable` (the browser build of Amby).
- Up to 25 MB each way. The answer arrives whole: there is no streaming and there are no web sockets.
  Eight requests of all plugins run at once, the others wait.
- No cookies are kept. Redirects are followed, except from `https` to `http`. Headers of the
  connection (`Host`, `Content-Length` and the like) are refused, and `Set-Cookie` of an answer is
  not visible.
- Pictures, media, frames and scripts from the web stay blocked, so that a note cannot send anything
  out by itself. To show a picture, fetch it and use `URL.createObjectURL(await response.blob())`.

### Keys and tokens (`api.secrets`)

`api.settings` is a plain text file. Keep the person's keys in the key store of the system: Keychain
on macOS, Credential Manager on Windows, Secret Service on Linux.

```ts
await api.secrets.set("token", token)
const token = await api.secrets.get("token") // null when nothing is saved
await api.secrets.remove("token")
```

- Read a key when you need it, not at start: the system may ask the person to unlock the store.
- A name is letters, digits, `.`, `_`, `-`, up to 64 characters; a value is up to 1280 characters.
- Keys stay on this computer, and stay when the plugin is removed. Give people a button that
  removes them.
- Other plugins do not see your keys through the API, but plugins are not isolated from each other.
- Codes: `invalidArgument`, `cancelled`, `failed` (the store refused or is locked), `unavailable`
  (the browser build, Android).

### Notes (`api.notes`)

```ts
const notes = await api.notes.list() // [{ id, path, title }], by path
const text = await api.notes.read(notes[0].id)

const note = await api.notes.create({
  folder: "Import/2026", // made when it is missing; the root of the vault when omitted
  title: "Report",
  markdown: "# Report\n",
})

const result = await api.notes.edit(note.id, (markdown) => `${markdown}\nOne more line\n`)
if (result === "conflict") askToTryAgain()
```

Use these for notes instead of `api.readFile` and `api.writeFile`: they know about the open editor.

- `edit` gives your function the current text and saves what it returns, unless the note changed
  meanwhile. The function must return a string at once: do the slow work (the AI, the web) before
  `edit`, and look for your place in the text you are given, not in an older copy.
- `"saved"`: the text is on the disk and in the open editor, and the text before it is a version in
  History. An unchanged text writes nothing.
- `"conflict"` means the plugin edit was not written. The note may have changed, have unsaved
  edits, or be waiting for a decision on a recovery draft. If a draft is already awaiting a
  decision, Amby skips your callback. Wait for the person to restore or discard the draft,
  then call `edit` again using the fresh text passed to your callback.
- `"readOnly"` means the person locked the note.
- `read` and `edit` first save what the person has just typed. When it cannot be saved, `read` gives
  the text of the file.
- The text comes without the YAML properties at the top, and `edit` leaves them alone. Do not
  return a text with properties. In `create` the text may start with them, without `amby-id`: Amby
  gives the note its own.
- `create` never replaces a note: a taken name is `alreadyExists`. It does not open the note.
- `list` leaves out drawings. A note has the same `id` after it is renamed or moved; its `path` changes.
- To write where the cursor is, use `api.editor`: `edit` replaces the whole text, and the person
  undoes it from History.
- Codes: `notFound`, `alreadyExists`, `invalidArgument` (a bad name, a hidden folder or one outside
  the vault), `tooLarge` (more than 10,000,000 characters), `unavailable` (no vault is open; for
  `create` also the browser build), `cancelled`, `failed`. What your own function throws comes back
  as it is.

### Images and other files (`api.attachments`)

```ts
const answer = await api.network.fetch("https://example.com/chart.png")
const file = await api.attachments.add(noteId, {
  name: "chart.png",
  bytes: await answer.arrayBuffer(),
})
await api.notes.edit(noteId, (markdown) => `${markdown}\n${file.markdown}\n`)

const bytes = await api.attachments.read(file.path) // Uint8Array
```

- `add` stores the file where Amby keeps the attachments of this note and gives it a free name; `name` is
  what people see in the link. The note itself is not changed: write `markdown` into it.
- A Markdown file is a note, not an attachment: `add` refuses a name ending in `.md` or `.markdown`
  (in any case, also with trailing dots or spaces) with `invalidArgument`, and creates nothing. Make
  it with `api.notes.create({ title: "Report", markdown: "# Report\n" })`.
- `read` takes a path from the root of the vault. Notes are refused (use `api.notes.read`), and so
  are hidden folders such as `.amby/`.
- Up to 25 MB each way. The whole file is in memory, so work with large files one at a time.
- When `edit` does not answer `"saved"`, the file stays in the vault without a link.
- Codes: `notFound`, `invalidArgument`, `tooLarge`, `unavailable` (no vault, the browser build),
  `cancelled`, `failed`.

### Heavy code in a second file (`api.package.load`)

Amby reads the entry of every plugin that is on at each start. Keep the entry small and put a large
library, such as a drawing editor, into another JavaScript file of the package:

```ts
interface EditorPart {
  Editor: React.ComponentType<DocumentEditorProps>
}

api.documentEditors.register({
  layer: "sketch",
  load: async () => {
    // `import.meta.env.DEV`: the plugin runs from source. A build drops that branch; with a check at
    // run time the editor would end up in the entry as well.
    const part = import.meta.env.DEV
      ? await import("./editor")
      : await api.package.load<EditorPart>("editor.js")
    return { default: part.Editor }
  },
})
```

- `path` is the name of the file in the package. The file is read and run once; later calls get the
  same exports. After a failure the next call tries again.
- Build it like the entry: one ESM file without further imports, with React and `@amby/plugin-api`
  taken from the shared modules. It has its **own copy** of everything it bundles, so a store or a
  context of the entry is another one there. Hand such things over as arguments or props.
- Only a `.amby-pkg` can hold more files. A ZIP, separate files of a GitHub release and a folder in
  developer mode have just `main.js` and `styles.css`; there `api.supports("package")` may be true, but
  the file is missing.
- Codes: `invalidArgument` (the package has no such `.js` file), `unavailable` (the plugin does not run
  from an installed package, or it was updated and Amby must restart), `failed` (the file is damaged or
  could not be read), `cancelled` (the plugin was turned off).

### What this version can do (`api.supports`)

`api.supports("commands" | "settings" | "editor" | "ai" | "dictation" | "network" | "secrets" | "panels" | "tabs" | "menus" | "events" | "package" | "notes" | "attachments")` says whether a capability
works in this version of Amby on this system. An Amby older than these capabilities has no
`supports` itself, so set `minAppVersion` to the version you tested with.

### AI and dictation (`api.ai`, `api.dictation`)

`api.ai` uses the models the person set up in Amby. The plugin
sees model IDs, names and whether a model is local, never endpoints or keys. Command-line agents
(Claude Code, Codex) are not offered. Requests are refused with code `disabled` while the AI module
is off, and stop when the plugin is turned off. Without `modelId` the person's default model is
used; `noModel` means it cannot be used here, so offer `listModels()` instead of choosing for them.
Tell people before you send the text of their notes to a model that is not `local`.

```ts
const answer = await api.ai.chat({
  system: "Answer in one short paragraph.",
  messages: [{ role: "user", content: question }],
  onToken: (delta) => append(delta),
  signal: controller.signal,
})
```

Failures are `PluginAiError` with a stable `code` and a localized `message`.

`api.dictation.start()` asks the system to dictate into the
focused field, so focus your field first. It exists on macOS only: check `isAvailable()`. Plugins
receive no audio; recording and speech recognition are not part of the API yet.

The focused field can also be the note itself. To insert text your plugin made, use `api.editor`.

### Storage Facade (Vault, Databases, Workshop Format)

`queryDatabase` accepts optional `propertyIds`. Omit it for all values, use `[]` for row metadata
only, or pass IDs to limit `valuesJson`. Selection does not filter rows. A missing field in a
projected row may still contain data. Reload the full row before editing hidden values.

Errors from the host can be checked with `instanceof DatabaseOperationError`,
`instanceof ProjectOperationError` and `instanceof ShownError` through the public package.

| Export                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Contract                                                                                      |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `isTauri()`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Returns whether the host is running in the native desktop runtime.                            |
| `openVault()`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Opens the host folder picker and returns the selected path or `null`.                         |
| `readNote`, `writeNote`, `createFolder`, `deleteItem`, `searchNotes`, `getNoteProperties`, `listNoteReferences`, `pickAssetFile`, `exportTextFile`                                                                                                                                                                                                                                                                                                                                            | Core vault/note/asset operations routed through the host storage boundary.                    |
| `getDatabaseNoteContext`, `getDatabaseView`, `queryDatabase`, `applyDatabaseValueBatch`, `updateDatabaseRelationValue`, `updateDatabaseViewConfig`, `createDatabaseProperty`, `renameDatabase`, `importDatabaseAsset`, `resolveDatabaseAssetPaths`                                                                                                                                                                                                                                            | Narrow database query and mutation operations (revision- and generation-checked in Rust).     |
| `listProjects`, `refreshProjects`, `initWorkshop`, `completeWorkshop`, `updateWorkshop`, `resolveWorkshopFolder`, `createStory`, `createWorkshopSection`, `removeWorkshopSection`, `reorderWorkshopSections`, `updateTextLevels`, `addTextStatus`, `previewStoryRestore`, `restoreStoryFile`, `addStoryLinks`, `ensurePlotLinks`, `createTextPage`, `moveTextPage`, `createWorkshopEntity`, `listTextStats`, `listNotebooks`, `getDossierTemplate`, `updateDossierTemplate`, `workshopImport` | Workshop vault-format operations (Rust-owned; idempotent per `operationId` where applicable). |
| `ProjectOperationError`, `DatabaseOperationError`                                                                                                                                                                                                                                                                                                                                                                                                                                             | Typed error classes thrown by project and database operations.                                |

### Files of the vault (`api.readFile`, `api.writeFile`)

`api.writeFile(relPath, contents)` replaces whatever is in the file. Another program, the sync or a
second window may have written it since your plugin read it, so pass the revision you started from:

```ts
const expectedRevision = await api.getFileRevision("data/board.json") // "" when there is no file
const board = JSON.parse(await api.readFile("data/board.json"))
board.columns.push({ title: "Done" })
try {
  await api.writeFile("data/board.json", JSON.stringify(board), { expectedRevision })
} catch (error) {
  if (!(error instanceof Error) || error.name !== "FileRevisionConflictError") throw error
  // Nothing was written: read the file again and repeat the change.
}
```

Take the revision before the text: a change in between then ends in a conflict, not in a loss.
`writeFile` resolves to the new revision, which is the `expectedRevision` of the next write.
`getFileRevision` and the third argument appeared in Amby 0.1.11.

### Localization (`i18n`)

| Export                                        | Contract                                                                                                                                                                      |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `api.i18n.addResources(lang, bundle)`         | Registers a plugin translation bundle under namespace `context.moduleId` (cleaned up on deactivation). Host-rendered labels can reference plugin keys via `<moduleId>:<key>`. |
| `useT(namespace)`                             | React hook returning `{ t, language, i18n }` scoped to `[namespace, "translation"]` (plugin keys first, host shared keys fallback).                                           |
| `getT(namespace)`                             | Imperative `TFunction` scoped to `[namespace, "translation"]` that tracks the active language dynamically.                                                                    |
| `createPluginI18n(namespace)`                 | Convenience factory returning `{ useT, t, getLanguage }` bound to one plugin namespace.                                                                                       |
| `getLanguage()`, `onLanguageChange(listener)` | Reads and subscribes to host interface language changes.                                                                                                                      |

### Notices & Operation Errors

| Export                          | Contract                                                                                                                                                                                                        |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ShownError`                    | Error wrapper carrying already-localized user text (never raw backend messages).                                                                                                                                |
| `operationErrorText(error, t?)` | Maps known storage, database, and project errors to localized user text by stable code.                                                                                                                         |
| `projectErrorText(t, error)`    | Convenience wrapper with `t` first for workshop operations.                                                                                                                                                     |
| `reportOperationError(error)`   | Logs the stable failure code and returns localized user text.                                                                                                                                                   |
| `PluginApiError`                | What the plugin API throws; branch on `code`: `invalidArgument`, `unavailable`, `cancelled`, `timeout`, `network`, `tooLarge`, `notFound`, `alreadyExists`, `failed`. Its `message` is English, for developers. |
| `PluginAiError`                 | Subclass of `PluginApiError` for `api.ai` with a stable `code` and localized `message`.                                                                                                                         |
| `NoticeLine`                    | Inline notice component following Amby notice level styling (`info`, `warning`, `error`, `decision`).                                                                                                           |

### UI Kit & Workspace Chrome

| Export                                                                                                                                                                                                                  | Contract                                                                                                                                                                         |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Button`, `IconButton`                                                                                                                                                                                                  | Text and square icon actions. Button includes toolbar, danger, link and row variants. IconButton requires a localized label and accepts an optional shortcut displayed with Kbd. |
| `ToolbarButton`                                                                                                                                                                                                         | Small icon button for a bar over a page; `title` is its tooltip and its name, `active` marks a tool in use.                                                                      |
| `Input`, `Textarea`, `Checkbox`, `Switch`, `Fold`, `AmbySelect`                                                                                                                                                         | Themed controls with native text entry and checkbox semantics.                                                                                                                   |
| `MenuSurface`, `MenuItem`, `MenuLabel`, `MenuSeparator`                                                                                                                                                                 | Inline or anchored actions with shared menu styling and keyboard navigation. Provide `onEscape` or let the containing popover handle dismissal.                                  |
| `Badge`, `Chip`, `Kbd`                                                                                                                                                                                                  | Status labels, interactive pills, and keyboard shortcut hints.                                                                                                                   |
| `Panel`, `Card`, `ListRow`                                                                                                                                                                                              | Themed surfaces and row layout.                                                                                                                                                  |
| `EmptyState`, `Spinner`, `Skeleton`, `Separator`                                                                                                                                                                        | Empty states with optional hints and actions, loading indicators and placeholders, and dividers.                                                                                 |
| `Dialog`, `DialogContent`, `DialogHeader`, `DialogFooter`, `DialogTitle`, `DialogDescription`                                                                                                                           | Accessible modal dialog primitives with host focus-return handling.                                                                                                              |
| `DialogLayer`                                                                                                                                                                                                           | In-place modal layer for editors whose popups need external portal targets. Supply one panel element and a localized label.                                                      |
| `Popover`, `PopoverTrigger`, `PopoverContent`                                                                                                                                                                           | Themed popover; `asChild` on the trigger uses your own button.                                                                                                                   |
| `DropdownMenu`, `DropdownMenuTrigger`, `DropdownMenuContent`, `DropdownMenuItem`, `DropdownMenuLabel`, `DropdownMenuSeparator`, `DropdownMenuSub`, `DropdownMenuSubTrigger`, `DropdownMenuSubContent`                   | Themed dropdown menu primitives.                                                                                                                                                 |
| `ContextMenu`, `ContextMenuTrigger`, `ContextMenuContent`, `ContextMenuItem`, `ContextMenuCheckboxItem`, `ContextMenuLabel`, `ContextMenuSeparator`, `ContextMenuSub`, `ContextMenuSubTrigger`, `ContextMenuSubContent` | Themed context menu primitives.                                                                                                                                                  |
| `PageHeaderBar`, `PageFloatingBar`, `contentWidthMenuItem`, `bottomBarMenuItem`                                                                                                                                         | Standard Amby tab page header, focus-mode chrome, and bottom floating bar.                                                                                                       |
| `PanelHeader`, `PanelSearch`, `PanelSectionHeading`, `SettingsRow`, `MotionSpinner`                                                                                                                                     | Sidebar section heading, settings row, and loading spinner matching native surfaces.                                                                                             |
| `IconValue`, `IconPickerButton`, `makeIconValue`                                                                                                                                                                        | Encoded icon/emoji renderer, picker, and encoder (`amby-icon:<name>:<color>`).                                                                                                   |
| `DatabaseCell`, `PropertyValue`, `GalleryCover`                                                                                                                                                                         | Host database property editor, value chips, and lazy cover image renderer.                                                                                                       |
| `NotePicker`                                                                                                                                                                                                            | Dialog to choose a note; `onSelectNote` gets its path from the root of the vault.                                                                                                |
| `TreeIcon`                                                                                                                                                                                                              | The icon of a note as the file tree shows it.                                                                                                                                    |

### Workspace Stores, Config, Editor Contexts & Helpers

| Export                                                                                                                                                                                       | Contract                                                                                                                                                                                                                                |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `useDatabaseStore`, `useDocStore`, `useSettingsStore`, `useViewStateStore`, `usePanelSectionsStore`                                                                                          | Shared host Zustand stores for database catalog, open docs, preferences, favorites/widths/locks, and files-panel view state.                                                                                                            |
| `loadWorkspaceConfig`, `saveWorkspaceConfigPatch`                                                                                                                                            | Reads and patches per-vault workspace configuration (including `moduleSettings`).                                                                                                                                                       |
| `HeadingHintsContext`, `NotePageAboveContext`, `NotePagesDossierContext`                                                                                                                     | Host editor React contexts for heading hints and paged-note dossier frames.                                                                                                                                                             |
| `registerEditorSerialization`                                                                                                                                                                | Publishes an editor's delayed changes before the host saves or closes.                                                                                                                                                                  |
| `useIsDarkTheme()`                                                                                                                                                                           | Whether the app is dark now; the component is drawn again when that changes.                                                                                                                                                            |
| `formatShortcut(binding)`                                                                                                                                                                    | `"Mod+Shift+Z"` as people see it on their system.                                                                                                                                                                                       |
| `toRelativeVaultPath(path, vault)`, `resolveVaultPath(file, vault)`                                                                                                                          | Path from the root of the vault, and the full path back.                                                                                                                                                                                |
| `renderNoteCardHtml(text)`                                                                                                                                                                   | Safe HTML of a short Markdown text for a card: raw HTML is escaped, wiki links become `data-wikilink`.                                                                                                                                  |
| `parseSketch`, `sketchTemplateOf`, `serializeSketchWithTemplate`, `serializeSketch`, `sketchDisplayBackground`                                                                               | The `.excalidraw` format, see below.                                                                                                                                                                                                    |
| `assetUrlForAbsolutePath`, `getMarkdownParser`, `missingHeadingNodes`                                                                                                                        | Host Tauri asset URL converter, Tiptap Markdown parser, and ProseMirror missing-heading helper.                                                                                                                                         |
| `ProseMirrorPlugin`, `ProseMirrorPluginKey`, `ProseMirrorDecoration`, `ProseMirrorDecorationSet`                                                                                             | Shared host ProseMirror runtime classes for Tiptap plugin bridges.                                                                                                                                                                      |
| `createCoverResolver`, `useCoverResolver`, `resolveGalleryPreview`, `cardProperties`, `draftsFromProperty`, `moveRowInOrder`, `parseViewSettings`, `applySettingsPatch`                      | Database cover resolution, card formatting, option drafts, row ordering, and view-config serialization helpers.                                                                                                                         |
| `cn`, `isEnterKey`, `adoptAsyncDisposer`, `logger`, `listenEvent`, `emitEvent`, `motionTransitions`, `EDITOR_CONTENT_WIDTH`, `ARC_COLORS`, `fileManagerPlace`, `remapPath`, `formatModified` | Shared utilities: class merging, IME-safe Enter check, async listener cleanup, structured logger, host event bus, motion presets, theme layout/palette tokens, OS file-manager label, path remapping, and relative modified timestamps. |

#### Choose a note

```tsx
const [open, setOpen] = React.useState(false)

<ToolbarButton title={t("insertNote")} onClick={() => setOpen(true)}>
  <FileText />
</ToolbarButton>
<NotePicker
  open={open}
  onOpenChange={setOpen}
  treeItems={treeItems} // a prop of document editors and panels
  vault={vault}
  onSelectNote={(path) => insertCard(path)}
/>
```

#### Read and save a drawing

A `.excalidraw` file can hold fields of other programs, and an Obsidian drawing is wrapped in
Markdown. Keep the template of the open file and give it back at every save, or those parts are lost:

```ts
const file = parseSketch(value) // text that is not a drawing gives an empty one
const template = sketchTemplateOf(file, "#ffffff", value)

// …the person draws…
onChange(serializeSketchWithTemplate({ elements, appState, files }, template))
```

`serializeSketch(scene)` is for a new file. The editor shows the default white background as
`transparent`, so that the theme is visible: take it from `sketchDisplayBackground(stored)`; the save
puts the stored one back.

## Exports (`@amby/plugin-api/testing`)

| Export                                                                                                                                                   | Contract                                                              |
| -------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `chooseOption(name, option)`, `selectedText(name)`                                                                                                       | Testing Library helpers for interacting with `AmbySelect` comboboxes. |
| `databaseFailure(reason, raw?, code?)`, `projectFailure(code?, raw?)`, `projectRevisionConflict()`                                                       | Typed error factories matching desktop adapter failure shapes.        |
| `setTestLanguage(lang)`, `registerPluginResources(namespace, bundles)`, `removePluginResources(namespace, languages?)`, `getFixedTestT(namespace, lang)` | Test i18n lifecycle and fixed-language translator helpers.            |
| `formatShortcut(combo)`, `formatRedoShortcut()`                                                                                                          | Platform-aware shortcut label helpers for chrome assertions.          |

## Building a Community Plugin

Community plugins are unsigned and run in the main renderer. Amby asks for confirmation before installing one and requires one-time consent (**Allow third-party plugins?**, off by default). **Safe mode** in **Settings → Plugins** stops all plugins, including official ones, without uninstalling them. Use `deactivate` to cancel requests, clear timers and close sockets. Otherwise they may remain active until Amby restarts. See [Web requests](#web-requests-apinetworkfetch).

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
`dist/`, and confirm the third-party security prompt. The first time, Amby also asks whether to
allow third-party plugins; choose **Allow** to run the plugin. The app reloads the connected plugin after successful builds. Use **Reload** to retry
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
Restart the dev server to change the checkout list, entry paths, or manifest declarations.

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
- **Beta and Dev builds of Amby** count as the version they lead to: `0.1.11-dev.1` accepts `minAppVersion` `0.1.11`. A limit that names a prerelease, such as `0.1.11-beta.2`, is compared exactly.
- **Optional fields:** `maxAppVersion` (strict SemVer), `authorUrl` (`http://` or `https://`), and the `tokens` map described below.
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

#### Plugin tokens

Declare up to 64 tokens in `manifest.json`. Use lowercase kebab-case names of at most 40 characters. Each declaration requires `kind`, `light`, and `dark`. An
optional `description` explains the token to theme authors.

```json
{
  "tokens": {
    "card-bg": {
      "kind": "color",
      "light": "var(--color-surface-raised)",
      "dark": "var(--color-surface-overlay)",
      "description": "Settings card background"
    }
  }
}
```

| Kind          | CSS name for `example.hello-world` and `card-bg` |
| ------------- | ------------------------------------------------ |
| `color`       | `--color-plugin-example-hello-world-card-bg`     |
| `length`      | `--radius-plugin-example-hello-world-card-bg`    |
| `shadow`      | `--shadow-plugin-example-hello-world-card-bg`    |
| `font-family` | `--font-plugin-example-hello-world-card-bg`      |

The CSS name uses the lowercase package ID with dots and other non-alphanumeric punctuation
converted to hyphens. Values follow the portable theme grammar for their kind and can reference a
registered host token of the same kind using `var(--…)`. Official signatures cover declared
tokens. Amby injects defaults in the `theme` layer on activation, using `:root` and `.dark`, and
removes them on deactivation, disposal, or uninstall. Turning off third-party plugins removes
their defaults as well.

A format-2 theme can set
`"plugins": { "example.hello-world": { "--color-plugin-example-hello-world-card-bg": "#13241b" } }`.
Amby applies matching declared overrides inline on `<html>` while the plugin is active. The values
stay in the theme when the plugin is disabled, uninstalled, or absent.

Theme authors do not need to edit JSON: the theme editor in Settings → Appearance lists every
declared token of an installed plugin (using its `description` as the label) next to the host's own
tokens, with a live preview. Overrides of plugins that are not installed are kept unchanged.

#### Build scoped utilities

Use `themeCss` to register your tokens in a plain `@theme` block. Tailwind uses the values as
fallbacks and reads the live CSS properties at runtime. The built-in developer-mode CLI and source
checkouts read this block from an optional `src/theme.css`.

```css
/* src/theme.css */
@theme {
  --color-plugin-example-hello-world-card-bg: transparent;
}
```

```js
import { readFile, writeFile } from "node:fs/promises"
import { buildTailwindUtilities } from "@amby/plugin-api/build-tailwind"

const utilities = await buildTailwindUtilities({
  pluginId: "example.hello-world",
  content: ["./src/**/*.{ts,tsx}"],
  themeCss: await readFile("src/theme.css", "utf8"),
})
const styles = await readFile("src/styles.css", "utf8")
await writeFile("dist/styles.css", utilities + styles)
```

Now `bg-plugin-example-hello-world-card-bg` reads the declared color, including theme overrides.
The helper imports the shared Amby scale with `theme(reference)`, uses Tailwind 4 without
Preflight, strips `!important`, and scopes generated selectors with
`:where([data-amby-plugin="example.hello-world"], [data-amby-plugin="example.hello-world"] *)`.
The host layer order is `@layer theme, base, components, utilities, plugins;`.
Rules in `plugins.example-hello-world` take precedence over host utilities on
matching elements inside the plugin scope. Scope custom CSS to the plugin ID as well. Amby
serves custom styles as supplied, and unlayered rules still take precedence over layered utilities.

For a custom Tailwind build, start with these imports and reproduce the helper's selector scoping
and `!important` stripping before shipping the generated utilities.

```css
@import "tailwindcss/theme.css" theme(reference);
@import "@amby/plugin-api/theme.css" theme(reference);
@import "tailwindcss/utilities.css" layer(plugins.example-hello-world) source(none);
@source "./src/**/*.{ts,tsx}";
```

Use the shared role-based utilities such as `bg-surface-raised`, `text-fg-muted`, `border-line` and
`ring-focus`. The Amby reference theme resets the default Tailwind palette and several scales.
Keep remote resources out of plugin CSS.

#### Shared typography tokens

| Utility    | Token        | Default     |
| ---------- | ------------ | ----------- |
| `text-3xs` | `--text-3xs` | `0.625rem`  |
| `text-2xs` | `--text-2xs` | `0.6875rem` |
| `text-ui`  | `--text-ui`  | `0.8125rem` |
| `text-md`  | `--text-md`  | `0.9375rem` |

These utilities set only font size. The existing `text-xs` (`0.75rem`) and `text-sm`
(`0.875rem`) include a default line-height.

#### Shared elevation tokens

| Utility      | Token               | Use                               |
| ------------ | ------------------- | --------------------------------- |
| `shadow-1`   | `--shadow-1`        | Hairline lift for controls        |
| `shadow-2`   | `--shadow-2`        | Menus, cards, compact toolbars    |
| `shadow-3`   | `--shadow-3`        | Popovers and floating panels      |
| `shadow-4`   | `--shadow-4`        | Dialogs and large overlays        |
| `z-base`     | `--z-base` (0)      | Root of your own surface          |
| `z-sticky`   | `--z-sticky` (40)   | Docked chrome above content       |
| `z-dialog`   | `--z-dialog` (50)   | Dialogs                           |
| `z-popover`  | `--z-popover` (60)  | Floating popovers and toolbars    |
| `z-dropdown` | `--z-dropdown` (70) | Menus and selects                 |
| `z-toast`    | `--z-toast` (80)    | Toasts and full-screen viewers    |
| `z-tooltip`  | `--z-tooltip` (90)  | Tooltips                          |
| `z-drag`     | `--z-drag` (100)    | Drag previews and drop indicators |

The default Tailwind `shadow-{xs,sm,md,lg,xl,2xl}` utilities do not exist. Use the named layers for
anything that floats above the app; keep `z-0` to `z-30` for ordering inside one positioned parent.

#### Host component colours

The host also registers component colours. Plugins can reference them with `var(--…)` in
CSS and in colour defaults in the manifest. The app supplies these properties at runtime.
The shared Tailwind reference stylesheet supplies utilities for the shared scales above.

| Host token                                                | Use                                               |
| --------------------------------------------------------- | ------------------------------------------------- |
| `--color-database-selection`                              | Selected database rows and checkboxes             |
| `--color-graph-node-tag`, `--color-graph-node-attachment` | Tag and attachment node fills                     |
| `--color-editor-callout-tint-*`                           | Base hues for editor callout backgrounds          |
| `--color-editor-menu-*`                                   | Destructive and on-accent editor menu foregrounds |

#### PluginRoot and portals

Amby wraps registered React surfaces and settings in a `PluginRoot`. The wrapper uses
`display: contents` so it participates in selector matching without introducing a flex or grid
item. Host dialog, dropdown, context menu, popover and select primitives inherit the plugin scope
through React context and render into a shared, lazy portal container on `document.body`.
To create your own portal, call `usePluginPortalContainer()` inside the scope and render when
the hook returns a target.

Use `<PluginRoot pluginId={manifest.id}>…</PluginRoot>` manually for a separately mounted React
tree. Host chrome icons, menu labels, and raw editor decorations inserted directly into host
markup should use host styling or their own namespaced CSS.

**Beta migration.** Rebuild your stylesheet once with the current helper. Replace any global
utility selectors in custom builds with the scoped form and use ordinary base and responsive
utilities where you previously split them to avoid host-layer conflicts.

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
