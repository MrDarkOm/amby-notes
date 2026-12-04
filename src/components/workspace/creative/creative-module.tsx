import { Feather } from "lucide-react"
import type { ModuleDefinition } from "@/lib/modules/host"

/**
 * The workshop's lists live in a section of the file panel (`FilesPanel` renders `CreativePanel`
 * while the module is on); the dock button opens the workshop's desk. Its ID stays "creative", the
 * ID of the panel it replaced, so dock layouts saved before keep their button where it was.
 */
export const CREATIVE_MODULE_DEFINITION: ModuleDefinition = {
  manifest: {
    formatVersion: 1,
    id: "amby.creative",
    name: "Творческая мастерская",
    version: "1.0.0",
    publisher: "Amby",
    kind: "official",
    minAppVersion: "0.1.5",
    dependencies: {
      "amby.databases": "^1.0.0",
    },
    permissions: ["ui-action", "read-databases", "write-databases", "vault.read", "vault.write"],
    contributions: {
      commands: ["creative"],
    },
  },
  activate: (api) => {
    api.commands.register({
      id: "creative",
      labelKey: "panels.creative",
      icon: Feather,
      kind: "action",
      invoke: (context) => context.openWorkshop?.(),
    })
  },
}
