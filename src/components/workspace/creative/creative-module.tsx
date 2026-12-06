import { Feather, ListTree } from "lucide-react"
import type { ModuleDefinition } from "@/lib/modules/host"
import { CreativePanel } from "./creative-panel"

/**
 * Two dock buttons of the workshop. "creative" is the action that opens the workshop's desk; it is
 * always in the dock while the module is on (the ID is the one saved dock layouts hold).
 * "creativeTree" is the side panel with the workshop's lists; the dock shows its button only where
 * the placement setting puts the workshop in the dock (see the activity bar). Where the workshop is
 * a button of the file panel, the file panel shows these lists itself.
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
    permissions: [
      "ui-action",
      "ui-panel",
      "read-databases",
      "write-databases",
      "vault.read",
      "vault.write",
    ],
    contributions: {
      commands: ["creative"],
      panels: ["creativeTree"],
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
    api.panels.register({
      id: "creativeTree",
      labelKey: "panels.creativeTree",
      icon: ListTree,
      kind: "view",
      render: (props) => <CreativePanel {...props} />,
    })
  },
}
