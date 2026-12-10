"use client"

import { Button } from "@/components/ui/button"
import * as React from "react"
import i18n from "@/lib/i18n"
import type { TreeItem } from "@/lib/storage"
import { useSettingsStore } from "./use-settings-store"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"

interface DeleteConfirmationDialogProps {
  name: string
  /** What is being deleted, to name it in the question (a note, a folder, a sketch...). */
  kind?: TreeItem["type"]
  count?: number
  isDirtyOrConflicted?: boolean
  onCancel: () => void
  onConfirm: (dontAskAgain: boolean) => void
  onArchive?: () => void
  onKeepRecovery?: () => void
  onDiscard?: () => void
}

/** A destructive-action confirmation whose opt-out is persisted by the caller. */
export function DeleteConfirmationDialog({
  name,
  kind = "file",
  count = 1,
  isDirtyOrConflicted = false,
  onCancel,
  onConfirm,
  onArchive,
  onKeepRecovery,
  onDiscard,
}: DeleteConfirmationDialogProps) {
  const t = i18n.t.bind(i18n)
  const [dontAskAgain, setDontAskAgain] = React.useState(false)
  const isBulk = count > 1
  const deleteMode = useSettingsStore((s) => s.prefs.files.deleteMode)

  if (isDirtyOrConflicted) {
    return (
      <Dialog open onOpenChange={(open) => !open && onCancel()}>
        <DialogContent
          showCloseButton={false}
          className="w-96 border-line bg-surface-overlay p-5 text-fg"
        >
          <DialogHeader>
            <DialogTitle className="text-base">
              {isBulk ? t("workspace.deleteManyTitle", { count }) : t("workspace.deleteDirtyTitle")}
            </DialogTitle>
            <DialogDescription>
              {t(isBulk ? "workspace.deleteManyDirtyConfirm" : "workspace.deleteDirtyConfirm", {
                name,
                count,
              })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex-wrap gap-2">
            <Button
              variant="outline"
              size={null}
              type="button"
              className="border-line bg-surface shadow-none dark:border-line dark:bg-surface dark:hover:bg-surface-hover h-auto min-w-0 shrink px-3 py-1.5 text-left text-xs font-normal whitespace-normal"
              onClick={onCancel}
            >
              {t("docEditor.cancel")}
            </Button>
            <Button
              variant="destructive"
              size={null}
              type="button"
              className="h-auto min-w-0 shrink px-3 py-1.5 text-left text-xs whitespace-normal dark:bg-danger"
              onClick={onDiscard}
            >
              {t("workspace.deleteDiscard")}
            </Button>
            <Button
              variant="default"
              size={null}
              type="button"
              autoFocus
              className="h-auto min-w-0 shrink px-3 py-1.5 text-left text-xs whitespace-normal"
              onClick={onKeepRecovery}
            >
              {t("workspace.deleteKeepRecovery")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    )
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onCancel()}>
      <DialogContent
        showCloseButton={false}
        className="w-80 border-line bg-surface-overlay p-5 text-fg"
      >
        <DialogHeader>
          <DialogTitle className="text-base">
            {isBulk
              ? t("workspace.deleteManyTitle", { count })
              : t(`workspace.deleteTitle.${kind}`, { name })}
          </DialogTitle>
          <DialogDescription>
            {t(
              deleteMode === "archive"
                ? "workspace.deleteConfirmArchive"
                : "workspace.deleteConfirm",
            )}
          </DialogDescription>
        </DialogHeader>
        <label className="flex cursor-pointer items-center gap-2 text-xs text-fg-muted">
          <input
            type="checkbox"
            checked={dontAskAgain}
            onChange={(event) => setDontAskAgain(event.target.checked)}
            className="size-3.5 accent-accent"
          />
          {t("workspace.dontAskAgain")}
        </label>
        <DialogFooter>
          <Button
            variant="outline"
            size={null}
            type="button"
            className="border-line bg-surface shadow-none dark:border-line dark:bg-surface dark:hover:bg-surface-hover h-auto min-w-0 shrink px-3 py-1.5 text-left text-xs font-normal whitespace-normal"
            onClick={onCancel}
          >
            {t("docEditor.cancel")}
          </Button>
          <Button
            variant="destructive"
            size={null}
            type="button"
            autoFocus
            className="h-auto min-w-0 shrink px-3 py-1.5 text-left text-xs whitespace-normal dark:bg-danger"
            onClick={() => onConfirm(dontAskAgain)}
          >
            {t("docEditor.delete")}
          </Button>
          {onArchive && !isBulk && (
            <Button
              variant="outline"
              size={null}
              type="button"
              className="border-line bg-surface shadow-none dark:border-line dark:bg-surface dark:hover:bg-surface-hover h-auto min-w-0 shrink px-3 py-1.5 text-left text-xs font-normal whitespace-normal"
              onClick={onArchive}
            >
              {t("workspace.archive")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
