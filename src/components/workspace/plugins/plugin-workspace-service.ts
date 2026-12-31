import type { PluginWorkspaceService } from "@/lib/modules/host/plugin-surfaces"
import { requestOpenPanel } from "../panel-navigation"
import { flushEditorSerializations } from "../tiptap/editor-serialization-lifecycle"
import { useTabsStore } from "../use-tabs-store"

export const pluginWorkspaceService: PluginWorkspaceService = {
  openTab: (target, newTab) => {
    flushEditorSerializations()
    useTabsStore.getState().openItem(target, newTab)
  },
  openPanel: requestOpenPanel,
}
