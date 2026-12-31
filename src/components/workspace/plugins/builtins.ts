import { TAGS_MODULE_DEFINITION } from "@/components/workspace/tags/tags-module"
import { HISTORY_MODULE_DEFINITION } from "@/components/workspace/history/history-module"
import { DATABASES_MODULE_DEFINITION } from "@/components/workspace/database/database-module"
import { FAVORITES_MODULE_DEFINITION } from "@/components/workspace/favorites/favorites-module"
import { LINKS_MODULE_DEFINITION } from "@/components/workspace/links/links-module"
import { GRAPH_MODULE_DEFINITION } from "@/components/workspace/graph/graph-module"
import { AI_MODULE_DEFINITION } from "@/components/workspace/ai/ai-module"
import { CANVAS_MODULE_DEFINITION } from "@/components/workspace/canvas/canvas-module"
import {
  DAILY_MODULE_DEFINITION,
  TEMPLATES_MODULE_DEFINITION,
} from "@/components/workspace/note-modules/note-modules"
import { SUPERNOTES_MODULE_DEFINITION } from "@/components/workspace/supernotes-module"
import { BROWSER_MODULE_DEFINITION } from "@/components/workspace/web-tab/browser-module"
import { moduleHost } from "@/lib/modules/host/module-host"
import { pluginAiService } from "./plugin-ai-service"
import { pluginNotesService } from "./plugin-notes-service"
import { pluginSettingsService } from "./plugin-settings-service"
import { pluginWorkspaceService } from "./plugin-workspace-service"

function registerBuiltinModules(): void {
  moduleHost.registerModule(TAGS_MODULE_DEFINITION)
  moduleHost.registerModule(HISTORY_MODULE_DEFINITION)
  moduleHost.registerModule(DATABASES_MODULE_DEFINITION)
  moduleHost.registerModule(FAVORITES_MODULE_DEFINITION)
  moduleHost.registerModule(LINKS_MODULE_DEFINITION)
  moduleHost.registerModule(GRAPH_MODULE_DEFINITION)
  moduleHost.registerModule(AI_MODULE_DEFINITION)
  moduleHost.registerModule(CANVAS_MODULE_DEFINITION)
  moduleHost.registerModule(SUPERNOTES_MODULE_DEFINITION)
  moduleHost.registerModule(TEMPLATES_MODULE_DEFINITION)
  moduleHost.registerModule(DAILY_MODULE_DEFINITION)
  moduleHost.registerModule(BROWSER_MODULE_DEFINITION)
}

// Auto-register built-in module definitions
registerBuiltinModules()
moduleHost.setAiService(pluginAiService)
moduleHost.setNotesService(pluginNotesService)
moduleHost.setSettingsService(pluginSettingsService)
moduleHost.setWorkspaceService(pluginWorkspaceService)
