import * as React from "react"
import { useTranslation } from "react-i18next"
import { ArrowLeft, CalendarDays, FilePlus, FileText, FolderPlus, Plus, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { logger } from "@/lib/logger"
import { operationErrorCode } from "@/lib/operation-errors"
import { listNoteTemplates, type NoteTemplate } from "@/lib/storage"

export interface MobileCreateActionsProps {
  onNewNote: () => void
  onNewFolder: () => void
  onFromTemplate?: () => void
  onDailyNote?: () => void
  onClose: () => void
}

/** Pills that rise from the "+" button; the last one in the list is nearest to the thumb. */
export function MobileCreateActions({
  onNewNote,
  onNewFolder,
  onFromTemplate,
  onDailyNote,
  onClose,
}: MobileCreateActionsProps) {
  const { t } = useTranslation()
  const run = (action: () => void) => () => {
    onClose()
    action()
  }
  return (
    <>
      <div className="amby-mobile-pill-stack" data-anchor="bottom">
        {onDailyNote && (
          <Pill icon={<CalendarDays />} onClick={run(onDailyNote)}>
            {t("mobile.sheets.dailyNote")}
          </Pill>
        )}
        <Pill icon={<FolderPlus />} onClick={run(onNewFolder)}>
          {t("mobile.sheets.newFolder")}
        </Pill>
        {onFromTemplate && (
          <Pill icon={<FileText />} onClick={onFromTemplate}>
            {t("mobile.sheets.fromTemplate")}
          </Pill>
        )}
        <Pill icon={<FilePlus />} onClick={run(onNewNote)}>
          {t("mobile.sheets.newNote")}
        </Pill>
      </div>
      <CornerButton label={t("common.close")} onClick={onClose}>
        <X className="size-6" />
      </CornerButton>
    </>
  )
}

/** The second level of "+": the templates, and the way to make one. */
export function MobileTemplateActions({
  onPick,
  onCreateTemplate,
  onBack,
}: {
  onPick: (name: string) => void
  onCreateTemplate: () => void
  onBack: () => void
}) {
  const { t } = useTranslation()
  const [items, setItems] = React.useState<NoteTemplate[]>([])
  React.useEffect(() => {
    let current = true
    listNoteTemplates()
      .then((next) => {
        if (current) setItems(next)
      })
      .catch((error: unknown) => {
        logger.warn("templates.list_failed", { failureCode: operationErrorCode(error) })
      })
    return () => {
      current = false
    }
  }, [])
  return (
    <>
      <div className="amby-mobile-pill-stack" data-anchor="bottom">
        <Pill icon={<Plus />} accent onClick={onCreateTemplate}>
          {t("templates.dialog.createTemplate")}
        </Pill>
        {items.map((item) => (
          <Pill key={item.path} icon={<FileText />} onClick={() => onPick(item.name)}>
            {item.name}
          </Pill>
        ))}
      </div>
      <CornerButton label={t("templates.dialog.back")} onClick={onBack}>
        <ArrowLeft className="size-6" />
      </CornerButton>
    </>
  )
}

function Pill({
  icon,
  accent = false,
  onClick,
  children,
}: {
  icon: React.ReactNode
  accent?: boolean
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <Button
      type="button"
      variant="custom"
      className="amby-mobile-pill"
      data-accent={accent ? "true" : undefined}
      onClick={onClick}
    >
      {icon}
      <span className="min-w-0 truncate">{children}</span>
    </Button>
  )
}

function CornerButton({
  label,
  onClick,
  children,
}: {
  label: string
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="amby-mobile-create-btn amby-mobile-corner-btn"
      aria-label={label}
      onClick={onClick}
    >
      {children}
    </Button>
  )
}
