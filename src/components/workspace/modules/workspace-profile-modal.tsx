"use client"

import * as React from "react"
import { useTranslation } from "react-i18next"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { StarterPicker } from "./starter-picker"
import type { StarterId } from "../starter-presets"

export interface WorkspaceProfileModalProps {
  open: boolean
  workspaceName?: string
  initialStarterId?: StarterId
  onConfirm: (starterId: StarterId) => void
  onCancel: () => void
}

export function WorkspaceProfileModal({
  open,
  workspaceName,
  initialStarterId = "standard",
  onConfirm,
  onCancel,
}: WorkspaceProfileModalProps) {
  const { t } = useTranslation()
  const [selectedStarter, setSelectedStarter] = React.useState<StarterId>(initialStarterId)

  React.useEffect(() => {
    if (open) {
      setSelectedStarter(initialStarterId)
    }
  }, [open, initialStarterId])

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onCancel()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto gap-5 border-border bg-card p-6 shadow-xl sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="pr-6 text-xl font-semibold text-foreground">
            {t("profiles.initialSelection.title")}
            {workspaceName && (
              <span
                className="mt-1 block truncate text-sm font-normal text-muted-foreground"
                title={workspaceName}
              >
                {workspaceName}
              </span>
            )}
          </DialogTitle>
          <DialogDescription className="mt-1 text-xs text-muted-foreground">
            {t("profiles.initialSelection.description")}
          </DialogDescription>
        </DialogHeader>

        <div>
          <StarterPicker selectedId={selectedStarter} onSelect={setSelectedStarter} />
        </div>

        <DialogFooter className="flex items-center justify-end gap-2 pt-2">
          <Button variant="outline" size="sm" onClick={onCancel}>
            {t("profiles.initialSelection.cancel")}
          </Button>
          <Button size="sm" onClick={() => onConfirm(selectedStarter)}>
            {t("profiles.initialSelection.confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
