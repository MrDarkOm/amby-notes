import { Badge } from "@/components/ui/primitives"
import { IconButton } from "@/components/ui/icon-button"
import { Button } from "@/components/ui/button"
import { FileText, X } from "lucide-react"
import { useTranslation } from "react-i18next"
import { IconValue } from "@/components/workspace/icon-value"
import { cn } from "@/lib/utils"
import type { ReferenceView } from "./use-record-references"

interface RelationChipProps {
  view: ReferenceView
  icon?: string | null
  /** Opening the page and removing the link are separate actions. */
  onOpen?: () => void
  onUnlink?: () => void
  className?: string
}

/** A linked page: icon and title, or an explicit loading/unavailable/error state. */
export function RelationChip({ view, icon, onOpen, onUnlink, className }: RelationChipProps) {
  const { t } = useTranslation()
  const ok = view.status === "ok"
  const label =
    view.status === "ok"
      ? view.title || t("editor.untitled")
      : view.status === "loading"
        ? t("databaseWorkspace.relationChipLoading")
        : view.status === "missing"
          ? t("databaseWorkspace.relationChipMissing")
          : t("databaseWorkspace.relationChipError")
  const unlinkLabel = ok
    ? t("databaseWorkspace.relationUnlinkNamed", { title: label })
    : t("databaseWorkspace.relationUnlinkUnavailable")
  const body = (
    <>
      <IconValue
        value={ok ? (icon ?? undefined) : undefined}
        fallback={<FileText className="size-3 shrink-0 text-fg-muted" aria-hidden="true" />}
        className="size-3 shrink-0"
      />
      <span className="max-w-[130px] truncate font-medium">{label}</span>
    </>
  )
  return (
    <Badge
      className={cn(
        "h-[22px] max-w-full shrink-0 gap-0.5 rounded-md bg-surface-sunken/80 py-0 pr-0 pl-2 font-normal text-fg",
        view.status !== "ok" && "italic text-fg-muted",
        view.status === "error" && "text-danger",
        className,
      )}
      title={view.status === "error" ? view.text : label}
      aria-busy={view.status === "loading" || undefined}
    >
      {ok && onOpen ? (
        <Button
          variant="link"
          size={null}
          type="button"
          className="min-w-0 shrink gap-1 py-0.5 text-xs font-normal text-inherit underline-offset-auto focus-visible:underline focus-visible:ring-0"
          aria-label={t("databaseWorkspace.relationOpenNamed", { title: label })}
          onClick={(event) => {
            event.stopPropagation()
            onOpen()
          }}
        >
          {body}
        </Button>
      ) : (
        <span className="inline-flex min-w-0 items-center gap-1 py-0.5">{body}</span>
      )}
      {onUnlink ? (
        <IconButton
          size="icon-xs"
          label={unlinkLabel}
          className="size-4.5 rounded hover:bg-surface/80 hover:text-danger focus-visible:text-danger focus-visible:ring-0"
          onClick={(event) => {
            event.stopPropagation()
            onUnlink()
          }}
        >
          <X className="size-2.5" aria-hidden="true" />
        </IconButton>
      ) : (
        <span className="pr-1.5" />
      )}
    </Badge>
  )
}
