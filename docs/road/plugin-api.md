# Plugin API: design of the next capabilities

Status: stages 0, 1, 4, 5 and 6 are implemented (2026-12-24); the rest is a proposal. The contract that
exists today is described in the [package README](../../packages/plugin-api/README.md); distribution
is in [plugins.md](plugins.md); target security rules are in [modules.md](modules.md) §7–§11.

Owner decisions so far: dictation produces **text only**; recorded audio is **not stored**; recognition starts
with the system, a **local** model is optional; plugins may receive sound from the microphone, with a warning and a setting
that forbids it for all or for chosen plugins (2026-12-24);
**no permissions**: like Obsidian, one plain warning before a third-party plugin (2026-12-24); Canvas and Excalidraw should leave the app as plugins.

## 1. What a plugin could not do before this plan

| Wanted                             | What stops it                                                                                   |
| ---------------------------------- | ----------------------------------------------------------------------------------------------- |
| Put text at the cursor             | Only a ProseMirror bridge (`TiptapPluginBridge`); nothing for Source mode                       |
| Have a hotkey                      | `SHORTCUT_DEFINITIONS` is a fixed list; `api.commands` adds dock buttons only                   |
| Keep its own settings              | It must read and write the whole `workspace.json` by itself                                     |
| Add its own panel or tab           | `PanelId` and `TabKind` are closed unions; only the Workshop has names there                    |
| React to a note being opened/saved | The only event is `onPathsMoved`                                                                |
| Work with images and attachments   | `readFile`/`writeFile` are text only                                                            |
| Record and recognize speech        | No microphone capture in the app; only the system dictation of macOS                            |
| Reach a web service                | CSP `connect-src 'self'`                                                                        |
| Add a file format                  | `md`/`canvas`/`excalidraw` are written into scan, tree, bundle, trash and mutation code in Rust |
| Give the AI a new tool             | Tools are fixed in the host                                                                     |

## 2. Rules for every new capability

1. **The host does the dangerous part, the plugin gets the result.** Amby's own keys, file
   handles and raw generation/revision arguments never cross into plugin code.
2. **Plugins are trusted, and people are told so.** Plugins run in the main renderer with the access
   of the app, as in Obsidian. A list of permissions would promise a protection that is not there, so
   there is none. The warning before the install says in plain words what a plugin can do, and grows
   with the API: microphone and network are added to it when they arrive.
3. **Refusal is a normal result.** Every call fails with `PluginApiError` and a stable `code`
   (`unavailable`, `cancelled`, `conflict`, `notFound`, `tooLarge`, `failed`).
   No raw system text reaches the plugin or the person.
4. **Everything ends with the plugin.** Registrations, subscriptions, requests and recordings belong
   to its lifetime (`moduleLifetimes`) and stop when it is switched off or the vault is closed.
5. **Names are owned.** An id is `<pluginId>:<local>`; the host adds the prefix, so two plugins cannot
   collide and nobody can pose as a built-in.
6. **Only additions inside version 1.** `PLUGIN_API_VERSION` stays 1. A plugin that needs a new
   capability raises its `minAppVersion`. `api.supports(name)` answers for the platform (for example,
   speech is missing in the browser build). The Creative Workshop package must load unchanged; its
   build and tests are part of the checks of every stage.
7. **Existing raw exports stay, but are not extended.** Stores with `setState` and `writeNote` with
   its low-level arguments remain for the Workshop and are marked "internal, may change" in the README.

## 3. Stages

Each stage is useful alone and can be released alone. Done: 0, 1, 4, 6. **Order from here** (owner,
2026-12-24): 3, 5, 7, 8, and speech (2) last.

| #   | Stage                                              | Size   | Opens the way for                     |
| --- | -------------------------------------------------- | ------ | ------------------------------------- |
| 0   | One error type                                     | small  | everything below for other authors    |
| 1   | Commands and hotkeys, settings, text at the cursor | medium | the voice plugin, most small plugins  |
| 2   | Speech: system, optional models                    | large  | the voice plugin                      |
| 3   | Excalidraw as a package                            | medium | a smaller app; proof of the board API |
| 4   | Own panels, tabs, menus, events                    | medium | plugins with their own screens        |
| 5   | Notes and attachments                              | medium | import, export, image plugins         |
| 6   | Network and secrets                                | medium | integrations with services            |
| 7   | Tools for the AI                                   | medium | plugins the assistant can use         |
| 8   | New file formats                                   | large  | formats Amby does not know            |

Excalidraw does not wait for stage 8: `.canvas` and `.excalidraw` stay **known to the core** forever,
so the files are listed, moved, trashed and synced without the plugin. Only the editor leaves.

### Stage 0 · One error type — done

- `PluginApiError` is exported at run time; `PluginAiError` is its subclass.
- Checked permissions with consent at install were built and removed on 2026-12-24 (owner decision).
  `api.hasPermission` always answers true; the `permissions` of a manifest are ignored.

### Stage 1 · Commands, settings, text at the cursor — done

How to use them is in the [package README](../../packages/plugin-api/README.md). Decisions:

- **Commands** are found in search and rebound in Settings → Shortcuts. Order: the app, the person's
  choice, plugin wishes. Choices live in `prefs.pluginShortcuts`; those of missing plugins are kept.
- **Settings** are an untyped object per plugin and scope, merged by key. The schema argument of the
  first draft was dropped: a plugin checks what it reads. `vault` is `moduleSettings[pluginId]` in
  `workspace.json`, changed inside the serialized writer; `device` is `prefs.pluginSettings`.
- **`insertText`** goes through the open editor (undo, autosave, conflicts) and never writes the file
  behind it. It answers `readOnly` besides `inserted` and `targetGone`. `insertMarkdown` is left out
  until somebody needs it.
- **Phone:** commands are not in the phone's search and have no shortcuts there.

### Stage 2 · Speech

Owner decision, 2026-12-24: dictation is a **basic function of Amby**. It starts with the **recognition
of the system**; a downloaded model is optional and chosen by language. Plugins get the text through
`api.speech` and do not know which of the two produced it. An engine inside the voice plugin was
considered and dropped: WebAssembly is slower, and a helper program needs a build per system.

#### Recognition of the system

| System      | State                                                                                           |
| ----------- | ----------------------------------------------------------------------------------------------- |
| macOS 26+   | `DictationTranscriber`, on the device. 54 locales on macOS 27.3, Russian included (asked there) |
| macOS 13–15 | `SFSpeechRecognizer`; some languages only through Apple's servers                               |
| Windows     | `Windows.Media.SpeechRecognition`; Russian and work without internet are not confirmed          |
| Linux       | None in common; Amby offers a model at once                                                     |

Amby asks the system for its languages and never keeps a list of its own. Only recognition on the device
is used silently; where the system would send speech to a server, Amby says so and asks first.
`SpeechTranscriber` has no Russian on macOS 27.3. The quality of the system is not measured yet.

#### Optional models

Published figures, not our own measurement. Word error rate is on FLEURS, speed on an ordinary
laptop processor without a graphics card (Ryzen 7 PRO 4750U), all from the transcribe.cpp catalog.

| Model                  | Languages   | Download | Errors ru / en | Speed on CPU | Licence    |
| ---------------------- | ----------- | -------- | -------------- | ------------ | ---------- |
| **GigaAM v4 e2e**      | ru, en      | 255 MB   | 4.4% / 4.9%    | 27× realtime | MIT        |
| GigaAM Multilingual v2 | 21          | 828 MB   | 4.0% / 4.5%    | 8×           | MIT        |
| Parakeet Ultra         | 25 European | 740 MB   | 5.6% / 4.3%    | 13×          | CC BY 4.0  |
| Whisper large-v3-turbo | about 100   | 886 MB   | 5.9% / 4.4%    | 1.4×         | MIT        |
| Whisper small          | about 100   | 270 MB   | 11.9% / 6.5%   | 6×           | Apache-2.0 |

**Recommendation:** GigaAM v4 for Russian and English; Parakeet Ultra for other European languages;
Whisper turbo for the rest. The person picks one in Settings, where languages and size are shown; the
list is data. GigaAM adds punctuation and capitals itself. The licences are compatible with distribution by an AGPL-3.0 app;
CC BY needs a visible credit.

**Engine:** [`transcribe-cpp`](https://github.com/handy-computer/transcribe.cpp) (MIT, Rust bindings,
Metal/Vulkan/CPU), used by [Handy](https://github.com/cjpais/Handy), an MIT dictation app also built
on Tauri. One engine runs every model in the table. Risk: it is young (first release June 2026,
version 0.6) and needs CMake in all release builds. The fallback is
[`transcribe-rs`](https://github.com/cjpais/transcribe-rs) over ONNX Runtime.

**Size of the engine**, unpacked files of the 0.6.0 release: macOS arm64 with Metal 9.4 MB, macOS x86_64
4.1 MB, Windows about 13 MB and Linux about 23 MB for the processor alone. Vulkan adds 41 MB on either,
so it is left out: only Whisper turbo needs it.

#### Contract

```ts
interface PluginSpeechApi {
  status(): Promise<
    | { state: "ready"; languages: string[] }
    | { state: "needsSetup" }
    | { state: "unavailable"; reason: "platform" | "noMicrophone" | "microphoneDenied" }
  >
  /** The host's own dialog: system or model, download, the microphone question. */
  openSetup(): Promise<void>
  /** One recording in the app at a time. */
  start(options?: { language?: string }): Promise<SpeechSession>
}
interface SpeechSession {
  /** Finished phrases, in order. A phrase is final and is never rewritten later. */
  onPhrase(listener: (text: string) => void): () => void
  onLevel(listener: (level: number) => void): () => void
  stop(): Promise<{ text: string; language?: string }>
  cancel(): void
}
```

#### Sound for plugins

Owner decision, 2026-12-24: a plugin may also record sound itself, for example for a voice note or its
own recognition. This is separate from `api.speech`, which gives text only.

```ts
interface PluginMicrophoneApi {
  /** Rejects with `forbidden` when Settings do not allow the microphone. */
  start(options: { onAudio: (samples: Float32Array) => void }): Promise<MicrophoneSession>
}
interface MicrophoneSession {
  readonly sampleRate: number
  onEnd(listener: (reason: "stopped" | "forbidden" | "deviceLost") => void): () => void
  stop(): void
}
```

- **Warning:** the text before the install adds that a plugin can record the microphone and save or
  send what it hears. There is no second question; the indicator shows every recording.
- **Settings → Security → Microphone:** one switch for all plugins and one for each plugin that has
  used the microphone. Turning a switch off ends a running recording at
  once. The choice is kept on this computer, not in the vault.
- **Amby stores no sound.** What a plugin does with the samples is up to the plugin.
- **One recorder:** the capture below serves both APIs, so the indicator, the limits of the session and
  the switches are the same. The web view still gets no `getUserMedia`.
- **What the switches can promise:** plugins share the window of the app, so the switch of one plugin
  stops the API, not hostile code that calls the app's commands or poses as another plugin. The
  switch for all is therefore checked in Rust at every start, and turning it back on needs a
  confirmation outside the web view. The interface must describe the two accordingly.

GigaAM v4 does not transcribe live in this engine. With a model the text therefore appears **phrase by phrase**: a
small voice detector finds a pause, the finished phrase is recognized and handed over.

#### Host side

- **Capture** is in Rust (`cpal`, mono, 16 kHz), not `getUserMedia`: the web view gets no microphone
  right, so every recording passes the switches and the indicator.
- **Sound lives in memory only**: at most 10 minutes (about 38 MB), cleared after recognition or
  cancel; never in a log, crash report, recovery data or the vault. Logs get duration and error code.
- **The host shows the recording indicator** with Stop, whatever the plugin draws. Closing the vault,
  switching the plugin off, sleep and a lost microphone end the session.
- **Recognition by a model runs in a separate process**: the same Amby binary in a worker mode. A crash in the
  native library then costs one dictation, not an unsaved note, and the memory returns to the system
  after 5 idle minutes.
- **A model** is downloaded only after a click in the host's dialog, from an address pinned to a
  revision, with size and SHA-256 built into the app; resumable `.part` file, check, atomic rename.
  It is kept in app data, outside the vault, sync and backups, and can be removed in Settings.
- **Privacy text:** a downloaded model works on the computer only; the download itself shows the
  person's IP address to the file host. For the system the text depends on what the system reports.
- **macOS** needs `NSMicrophoneUsageDescription` and `NSSpeechRecognitionUsageDescription`; the `audio-input` entitlement if hardened runtime
  is used. The app is signed ad hoc, so macOS may ask for the microphone again after each update.
  This must be checked on a real build.
- **Order of platforms:** macOS, then Windows and Linux; Android separately (runtime permission,
  memory, no worker process).

`api.dictation` from the first step was never released. It is removed when `api.speech` arrives.

#### Voice plugin (`amby.voice`, official)

1. Hotkey or dock button → `captureTarget()` → `speech.start()`; phrases are inserted where the
   cursor was, as the person speaks.
2. No open note → the text goes into a new note. The target disappeared → the text stays in the
   plugin's panel with Copy; it is never lost.
3. "Talk to the AI": the recognized text is shown and sent through `api.ai.chat` as an ordinary
   message. Answers are text; speaking them aloud is outside this plan.

#### Order of work

1. Microphone, indicator, switches and recognition of the system on macOS; `api.speech`.
2. The test below. If the system is good enough for the owner, models can wait.
3. Download and choice of models; then Windows and Linux.

#### Test before the models

20 phrases of the owner in Russian with English terms, through the system, GigaAM v4 and Parakeet
Ultra. Measure errors, delay after a phrase, memory, growth of the app, and that
`transcribe-cpp` builds in CI for all desktop targets. **No models if** the build fails on a supported
platform or the delay after a phrase is above 1.5 s on the owner's Mac.

### Stage 3 · Excalidraw as a package

- **Done** (this branch): `api.documentEditors`; both board editors use it; loading, autosave,
  recovery and conflicts stay in the host.
- **Done: parts of a package.** The entry of a plugin is read at every start, so heavy code goes into a
  second file that `api.package.load(path)` reads on demand and checks against the checksums of the
  manifest that runs.
- **Done: the editor uses only the contract.** The `.excalidraw` format stays in the host
  (`src/lib/sketch-format.ts`), and plugins get its functions.
- **Done: the switch** (2026-12-24). The sources, texts, styles, tests and the
  package build live in `MrDarkOm/AmbyNotes-Excalidraw`; the app has no Excalidraw code or dependency.
  `amby.excalidraw` left the built-in lists for the trusted ones (Rust and TypeScript) and the Standard
  set of new vaults. `npm run build:unsigned` there makes the package: the entry (14 KB, read at every
  start), `editor.js` (read when the first drawing opens) and the styles, 8.5 MB before compression. The
  fonts are inside, without Xiaolai (Chinese, 12 MB): such text keeps the system font.
- **Drawings without the plugin** open as `PluginRequiredFallback` with an Install button and the stored
  text; the file is not changed. People who had sketches on are offered the download once
  (`needsDownload`, made for the Workshop).
- **Development** loads `../AmbyNotes-Excalidraw`, or the folder named in `AMBY_DEV_PLUGINS`.
- **Done: the release.** Signed 0.0.1, "Excalidraw (modified for Amby)", is published (2026-12-25) and
  listed in `plugins.json` of `MrDarkOm/AmbyNotes-Plugins`.
- **Done: the native check** (2026-12-25, release build of 0.1.11 on macOS): install from the page of a drawing
  and from the catalog, removal, drawing, saving and opening after a restart.
- Canvas follows only after the unified-board decision (Z04): extracting it first could be wasted.

### Stage 4 · Own panels, tabs, menus and events — done

How to use them is in the [package README](../../packages/plugin-api/README.md). Decisions:

- `PanelId` and `TabKind` are `Builtin… | PluginScopedId` (`` `${string}:${string}` ``); the host adds the
  plugin's ID. `creative` and `creativeTree` stay as they are, and so do the older low-level calls.
- The dock keeps the place of a plugin's button while the plugin is off, and does not count it as a
  change of the preset.
- An open tab of a plugin that is off says so. Tabs of plugins are not saved in the session: only pages
  of vault files are (notes, canvases, sketches, databases), so the graph and the Workshop are not either.
- Menus: `note` and `selection`. `attachment` waits for `api.attachments` (stage 5): without it an item
  could do nothing with the file.
- Events: `noteOpened`, `noteSaved`, `vaultChanged`; sent in a later task, without text. `noteCreated`
  and `noteTrashed` are left out until a plugin needs them.

### Stage 5 · Notes and attachments — done

How to use them is in the [package README](../../packages/plugin-api/README.md). Decisions:

- **`api.notes.edit`** hides the revision: the host saves what is typed, reads, applies the function
  and writes against what it read, in the queue autosaves use. Unsaved text, an open conflict or
  a foreign write end in `conflict`; a locked note answers `readOnly`. The text before each edit is a
  version in History that is kept even when History is off.
- **`api.notes.list`** was added to the first draft: an export plugin needs it. `read` gives only the
  text, because a revision has no use without a raw write.
- **Properties are not in the text.** `edit` cannot change them; plugins that need it use the
  database and property functions of the package.
- **Attachments** are 25 MB each way, the limit of a pasted file and of a web answer, not 50 MB as first
  planned. Rust checks paths and names (`plugin_notes.rs`); `.amby/` and hidden folders are refused.
- **Left out until a plugin needs it:** deleting notes and files, a menu place for attachments, and
  `create` in the browser build.

### Stage 6 · Network and secrets — done

How to use them is in the [package README](../../packages/plugin-api/README.md). Decisions:

- **The window is open for plugin code** (owner's decision, 2026-12-24): `connect-src` allows `https:`,
  `wss:` and this computer, `font-src` allows `https:`. Libraries inside plugins need it, and a plugin
  could send anything through `api.network.fetch` already. `img-src`, media, frames and scripts stay
  closed: a remote picture in a note or in an answer of the AI would send data without any plugin.
- **`api.network.fetch`** goes to any address. Rust makes the request (`plugin_network.rs`), so there
  are no CORS refusals. No cookies; 25 MB, 5 minutes, 8 requests
  at once. The warning before the install says that a plugin can send notes anywhere.
- **`api.secrets`** keeps keys in the system key store, service `com.ambynotes.plugins`. The first
  draft had no `get`; plugins are trusted now, and many services want a key in the address or body.
- **Left out:** streaming in `api.network.fetch` (the `fetch` of the window has it); secrets on Android, where the
  store would have to join "Reset secure storage".

### Stage 7 · Tools for the AI

`api.ai.registerTool({ id, description, inputSchema, effect: "read" | "write", run })`. The tool goes
through the same approval, log and policy as built-in ones ([ai.md](ai.md), stage 8); its rights are the
intersection of the current grant and the person's policy. Results are
treated as untrusted text. This waits for the harness of `ai.md`; there is no temporary bypass.

### Stage 8 · New file formats

The manifest, not running code, declares `{ id, extension, encoding: "text" | "binary", layer }`, so
the core knows a format while the plugin is off. One `FormatRegistry` in `amby-core` replaces the
lists in `vault/{scan,tree,tree_patch}.rs`, `bundle/{planning,scan,layers}.rs`, `recycle_bin.rs` and
`commands/mutations.rs`; the CLI, MCP and sync read the same registry. A format cannot take `md`,
`ambd` or another plugin's extension. This changes the vault contract: `vault-format.md`,
compatibility tests and older synced devices come first. Do it when a real plugin needs it.

## 4. What stays closed

Direct Tauri `invoke`, shell and programs, native libraries inside a package, paths outside the vault,
`.amby/` internals, reading the keys of the app, hooks that can block or change a save.

## 5. Checks

- Contract tests per capability: allowed, refused, switched off in the middle, vault changed in the
  middle, two plugins with the same local id.
- The type-drift test of `@amby/plugin-api`; the Creative Workshop build and tests on every stage.
- `insertText`: both editor modes, typing during dictation, undo, conflict, closed note.
- Speech in CI uses a fake recognizer; the real model, microphone question, sleep and unplugging are
  checked by hand on each platform. A test asserts that Amby itself writes no sound to the disk or log.
- Stages 2, 6 and 8 change IPC or packaging: Rust tests, regenerated bindings and a native build.

## Sources

Read on 2026-12-23: [GigaAM](https://github.com/salute-developers/GigaAM),
[GigaAM v4 in transcribe.cpp](https://github.com/handy-computer/transcribe.cpp/blob/main/docs/models/gigaam-v4-e2e-rnnt.md),
[Handy model catalog](https://github.com/cjpais/Handy/blob/main/src-tauri/src/catalog/catalog.json),
[Parakeet v3](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3).
