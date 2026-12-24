import type { DocumentEditorProps, ExtensionApi, ModuleDefinition } from "@amby/plugin-api"
import type { SketchEditor } from "./sketch-editor"
import { SKETCH_PLUGIN_ID } from "./sketch-constants"

type LoadSketchEditor = (api: ExtensionApi) => Promise<{ SketchEditor: typeof SketchEditor }>

/**
 * The plugin without its heavy part. The app and the package (`packages/excalidraw`) differ only in
 * where the editor comes from.
 */
export const defineSketchModule = (loadEditor: LoadSketchEditor): ModuleDefinition => ({
  manifest: {
    formatVersion: 1,
    id: SKETCH_PLUGIN_ID,
    name: "Draw",
    version: "1.0.0",
    publisher: "Amby",
    kind: "official",
    minAppVersion: "0.1.5",
    permissions: ["ui-panel", "read-notes", "write-notes", "vault.read", "vault.write"],
    contributions: {
      fileHandlers: [".excalidraw", ".sketch"],
    },
    data: {
      namespace: "excalidraw",
      uninstallPolicy: "preserve",
    },
  },
  activate: (api) => {
    api.documentEditors.register({
      layer: "sketch",
      load: async () => {
        const { SketchEditor } = await loadEditor(api)
        const Editor = (props: DocumentEditorProps) => (
          <SketchEditor {...props} readFile={api.readFile} />
        )
        return { default: Editor }
      },
    })
    api.files.register({
      extension: ".excalidraw",
      moduleId: SKETCH_PLUGIN_ID,
      viewKind: "sketch",
    })
    api.files.register({
      extension: ".sketch",
      moduleId: SKETCH_PLUGIN_ID,
      viewKind: "sketch",
    })
  },
  deactivate: () => {
    // Sketch cleanup
  },
})
