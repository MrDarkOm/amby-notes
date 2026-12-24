# Excalidraw / sketch map

Owns the Excalidraw editor and its scene lifecycle. The module
registration loads [sketch-editor.tsx](sketch-editor.tsx) lazily.

The editor is on its way into a package of its own ([plan](../../../../docs/road/plugin-api.md)): import
only the plugin API, React, npm packages and files of this folder (ESLint checks it),
plus the colors in [sketch-palette.ts](../../../themes/sketch-palette.ts).

| Concern                             | Owner                                                                                                                                                                |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Feature registration                | [sketch-module.tsx](sketch-module.tsx)                                                                                                                               |
| Excalidraw surface and scene events | [sketch-editor.tsx](sketch-editor.tsx)                                                                                                                               |
| Embedded notes / objects toolbar    | [sketch-note-embeddable.tsx](sketch-note-embeddable.tsx), [sketch-objects-toolbar.tsx](sketch-objects-toolbar.tsx)                                                   |
| Error boundary                      | [sketch-error-boundary.tsx](sketch-error-boundary.tsx)                                                                                                               |
| Scene format                        | [sketch-format.ts](../../../lib/sketch-format.ts)                                                                                                                    |
| Workspace load/save integration     | [use-sketch-workspace.ts](../orchestration/use-sketch-workspace.ts) (thin wrapper over the shared [use-layer-workspace.ts](../orchestration/use-layer-workspace.ts)) |

Preserve unknown scene data; consult [vault format](../../../../docs/vault-format.md)
before persistence changes. Notes on cards are read through `api.readFile`; saving stays with
the existing workspace document lifecycle.
Excalidraw scene history and filesystem save/recovery have different owners.

`npm run plugin:excalidraw` builds the package ([build.mjs](../../../../packages/excalidraw/build.mjs)). It shares
[sketch-definition.tsx](sketch-definition.tsx) with the app and loads the editor as a second file.

Tests: [sketch-editor.test.ts](sketch-editor.test.ts),
[sketch-editor-lifecycle.test.ts](sketch-editor-lifecycle.test.ts),
[sketch-module.test.tsx](sketch-module.test.tsx),
[use-sketch-workspace.test.ts](../orchestration/use-sketch-workspace.test.ts), and
[sketch-format.test.ts](../../../lib/sketch-format.test.ts).
Check scene switching, resize and embedded-note interactions in the native app.
