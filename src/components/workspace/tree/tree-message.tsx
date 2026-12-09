import { IconButton } from "@/components/ui/icon-button"
import { Button } from "@/components/ui/button"
import { useTranslation } from "react-i18next"
import { X } from "lucide-react"

import { NoticeLevelIcon, NoticeShell } from "../notices/notice-level"
import { useTreeMessageStore } from "./use-tree-message-store"

/**
 * The line under the tree: what became of the last move, deletion or drop of files (docs/notices.md, section 8).
 * It stays until the person closes it or the next answer replaces it.
 */
export function TreeMessage() {
  const { t } = useTranslation()
  const message = useTreeMessageStore((state) => state.message)
  const dismiss = useTreeMessageStore((state) => state.dismiss)
  if (!message) return null
  return (
    <NoticeShell
      level={message.level}
      variant="calm"
      data-testid="tree-message"
      className="absolute inset-x-1.5 bottom-1.5 z-10 flex items-start gap-2 rounded-lg px-2.5 py-2 text-fg shadow-md"
    >
      <NoticeLevelIcon level={message.level} className="mt-0.5 size-3.5 shrink-0" />
      <div className="min-w-0 flex-1 text-xs/[inherit]">
        <p className="font-medium whitespace-pre-line">
          {t(message.titleKey, message.params ?? {})}
        </p>
        {message.lineKey && (
          <p className="text-fg-muted">{t(message.lineKey, message.params ?? {})}</p>
        )}
        {message.action && (
          <Button
            variant="outline"
            size={null}
            type="button"
            className="mt-1 h-auto min-w-0 shrink text-left whitespace-normal rounded border-line bg-transparent px-2 py-0.5 text-xs/[inherit] font-normal shadow-none dark:border-line dark:bg-transparent dark:hover:bg-surface-hover"
            onClick={() => {
              const { run } = message.action!
              dismiss()
              void run()
            }}
          >
            {t(message.action.labelKey)}
          </Button>
        )}
      </div>
      <IconButton
        size="icon-xs"
        variant={null}
        type="button"
        label={t("common.close")}
        onClick={dismiss}
        className="-mr-1 size-4.5 rounded text-fg-muted hover:text-fg"
      >
        <X className="size-3.5" />
      </IconButton>
    </NoticeShell>
  )
}
