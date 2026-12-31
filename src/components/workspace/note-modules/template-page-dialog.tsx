import * as React from "react"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { logger } from "@/lib/logger"
import { operationErrorCode } from "@/lib/operation-errors"
import { listNoteTemplates, readNoteTemplate, type NoteTemplate } from "@/lib/storage"
import { NoticeLine } from "../notices/notice-line"
import { TemplateList } from "./template-list"

/** Asks for the name of a new page of the open note and the template to fill it from. */
export function TemplatePageDialog({
  initialName,
  onCreate,
  onClose,
}: {
  initialName: string
  /** Adds the page and closes the dialog; `false` when the note cannot take it. */
  onCreate: (name: string, markdown: string) => boolean
  onClose: () => void
}) {
  const { t } = useTranslation()
  const [items, setItems] = React.useState<NoteTemplate[] | "loading" | "failed">("loading")
  const [template, setTemplate] = React.useState<string | null>(null)
  const [name, setName] = React.useState(initialName)
  const [failed, setFailed] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const open = React.useRef(true)

  React.useEffect(() => {
    open.current = true
    listNoteTemplates()
      .then((found) => {
        if (!open.current) return
        setItems(found)
        setTemplate(found[0]?.name ?? null)
      })
      .catch((error: unknown) => {
        logger.warn("templates.list_failed", { failureCode: operationErrorCode(error) })
        if (open.current) setItems("failed")
      })
    return () => {
      open.current = false
    }
  }, [])

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const title = name.trim()
    if (busy || !template || !title) return
    setBusy(true)
    setFailed(false)
    try {
      const markdown = await readNoteTemplate(template, title)
      // Closed while the template was being read: nothing is added.
      if (!open.current) return
      if (onCreate(title, markdown)) return
      logger.warn("templates.page_refused")
    } catch (error) {
      logger.warn("templates.page_failed", { failureCode: operationErrorCode(error) })
    }
    if (!open.current) return
    setFailed(true)
    setBusy(false)
  }

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-w-md border-line bg-surface text-fg">
        <DialogHeader>
          <DialogTitle>{t("docEditor.notePages.fromTemplate")}</DialogTitle>
          <DialogDescription>{t("docEditor.notePages.fromTemplateHint")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={(event) => void submit(event)} className="space-y-4">
          <div className="space-y-2">
            <label htmlFor="template-page-name" className="text-sm font-medium">
              {t("docEditor.notePages.nameField")}
            </label>
            <Input
              id="template-page-name"
              disabled={busy}
              autoFocus
              onFocus={(event) => event.currentTarget.select()}
              value={name}
              onChange={(event) => {
                setName(event.target.value)
                setFailed(false)
              }}
            />
          </div>
          <div className="space-y-2">
            <span className="text-sm font-medium" id="template-page-list">
              {t("templates.dialog.template")}
            </span>
            {items === "loading" ? (
              <p className="text-xs text-fg-muted">{t("templates.dialog.loading")}</p>
            ) : items === "failed" ? (
              <NoticeLine role="alert" text={t("templates.dialog.listFailed")} />
            ) : items.length === 0 ? (
              <p className="text-xs text-fg-muted">{t("docEditor.notePages.noTemplates")}</p>
            ) : (
              <TemplateList
                labelledBy="template-page-list"
                items={items}
                selected={template}
                disabled={busy}
                onSelect={(next) => {
                  setTemplate(next)
                  setFailed(false)
                }}
              />
            )}
          </div>
          {failed && <NoticeLine role="alert" text={t("docEditor.notePages.fromTemplateFailed")} />}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t("newItem.cancel")}
            </Button>
            <Button type="submit" disabled={busy || !template || !name.trim()}>
              {t("docEditor.notePages.extractConfirm")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
