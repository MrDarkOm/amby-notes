import { FolderX } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import { useTabsStore } from "./use-tabs-store"

/** A tab whose folder is no longer in the tree: say so instead of an empty start page. */
export function MissingTabTarget({ tabKey, title }: { tabKey: string; title: string }) {
  const { t } = useTranslation()
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center p-6">
      <div className="flex max-w-sm flex-col items-center text-center" role="status">
        <FolderX className="mb-3 size-8 text-fg-muted" aria-hidden="true" />
        <p className="text-sm font-medium text-fg">
          {t("tabs.missingFolder.title", { name: title })}
        </p>
        <p className="mt-1 text-xs leading-relaxed text-fg-muted">{t("tabs.missingFolder.line")}</p>
        <Button
          className="mt-4"
          variant="outline"
          size="sm"
          onClick={() => useTabsStore.getState().closeTab(tabKey)}
        >
          {t("tabs.closeTab")}
        </Button>
      </div>
    </div>
  )
}
