import { Puzzle } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import { moduleHost } from "@/lib/modules/host/module-host"
import { isPluginScopedId, pluginOfScopedId } from "@/lib/modules/host/plugin-ids"
import { useTabsStore, type Tab } from "../use-tabs-store"

/** A tab of a plugin that does not run now. */
export function PluginTabUnavailable({ tab }: { tab: Tab }) {
  const { t } = useTranslation()
  const pluginId = isPluginScopedId(tab.kind) ? pluginOfScopedId(tab.kind) : tab.kind
  const name = moduleHost.getModuleDefinition(pluginId)?.manifest.name ?? pluginId
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center p-6">
      <div className="flex max-w-sm flex-col items-center text-center" role="status">
        <Puzzle className="mb-3 size-8 text-fg-muted" aria-hidden="true" />
        <p className="text-sm font-medium text-fg">{t("tabs.pluginOff.title", { name })}</p>
        <p className="mt-1 text-xs leading-relaxed text-fg-muted">{t("tabs.pluginOff.line")}</p>
        <Button
          className="mt-4"
          variant="outline"
          size="sm"
          onClick={() => useTabsStore.getState().closeTab(tab.key)}
        >
          {t("tabs.closeTab")}
        </Button>
      </div>
    </div>
  )
}
