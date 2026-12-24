import type { DocumentEditorProps, ModuleDefinition } from "@amby/plugin-api"
import { SKETCH_PLUGIN_ID } from "./sketch-constants"

export const SKETCH_MODULE_DEFINITION: ModuleDefinition = {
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
        const { SketchEditor } = await import("./sketch-editor")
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
}
