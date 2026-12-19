import * as React from "react"
import { Bot } from "lucide-react"
import type { ModuleDefinition } from "@/lib/modules/host"

const lazyAiPanel = React.lazy(() =>
  import("../ai-panel").then((module) => ({ default: module.AiPanel })),
)

export const AI_MODULE_DEFINITION: ModuleDefinition = {
  manifest: {
    formatVersion: 1,
    id: "amby.ai",
    name: "AI",
    version: "1.0.0",
    publisher: "Amby",
    kind: "official",
    minAppVersion: "0.1.5",
    permissions: ["ui-panel", "read-notes"],
    contributions: {
      panels: ["ai"],
    },
  },
  activate: (api) => {
    api.panels.register({
      id: "ai",
      labelKey: "panels.ai",
      icon: Bot,
      kind: "view",
      render: (props) => (
        <React.Suspense fallback={null}>{React.createElement(lazyAiPanel, props)}</React.Suspense>
      ),
    })
  },
  deactivate: () => {
    // AI cleanup
  },
}
