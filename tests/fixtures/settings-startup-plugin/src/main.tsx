import type { ModuleDefinition } from "../../../../src/lib/modules/host/sdk"

export default {
  manifest: {
    formatVersion: 1,
    id: "example.settings-startup",
    name: "Settings startup probe",
    version: "1.0.0",
    publisher: "Amby tests",
    kind: "community",
    minAppVersion: "0.1.0",
    permissions: [],
  },
  activate() {
    document.documentElement.dataset.settingsStartupPlugin = "active"
  },
  deactivate() {
    delete document.documentElement.dataset.settingsStartupPlugin
  },
} satisfies ModuleDefinition
