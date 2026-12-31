"use client"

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
import { cn } from "@/lib/utils"
import { StarterPicker } from "./modules/starter-picker"
import { NoticeLine } from "./notices/notice-line"
import type { PresetResetScope } from "./presets"
import { DEFAULT_STARTER_ID, type StarterId } from "./starter-presets"

const SCOPES = [
  { id: "layout", labelKey: "presets.resetLayout" },
  { id: "all", labelKey: "presets.resetAll" },
] as const

/**
 * Puts the running preset back to one of the starting sets, its dock only or its modules as well.
 * The dock's preset menu and Settings → Modules open it.
 */
export function PresetResetDialog({
  open,
  presetName,
  onClose,
  onReset,
}: {
  open: boolean
  presetName: string
  onClose: () => void
  /** Resolves to false when nothing was changed. */
  onReset: (starterId: StarterId, scope: PresetResetScope) => Promise<boolean>
}) {
  const { t } = useTranslation()
  const [starterId, setStarterId] = React.useState<StarterId>(DEFAULT_STARTER_ID)
  const [scope, setScope] = React.useState<PresetResetScope>("layout")
  const [busy, setBusy] = React.useState(false)
  const [failed, setFailed] = React.useState(false)
  React.useEffect(() => {
    if (!open) return
    setStarterId(DEFAULT_STARTER_ID)
    setScope("layout")
    setFailed(false)
  }, [open])

  const reset = async () => {
    setBusy(true)
    setFailed(false)
    const done = await onReset(starterId, scope).catch(() => false)
    setBusy(false)
    if (done) onClose()
    else setFailed(true)
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent className="max-w-md border-line bg-surface text-fg">
        <DialogHeader>
          <DialogTitle>{t("presets.resetTitle")}</DialogTitle>
          <DialogDescription>
            {t("presets.resetDescription", { name: presetName })}
          </DialogDescription>
        </DialogHeader>
        <StarterPicker selectedId={starterId} onSelect={setStarterId} />
        <div className="space-y-2">
          <div
            role="radiogroup"
            aria-label={t("presets.resetScope")}
            className="grid grid-cols-2 gap-1 rounded-lg bg-surface-sunken p-1"
          >
            {SCOPES.map(({ id, labelKey }) => (
              <Button
                key={id}
                variant={null}
                size={null}
                type="button"
                role="radio"
                aria-checked={scope === id}
                onClick={() => setScope(id)}
                className={cn(
                  "min-w-0 rounded-md px-3 py-1.5 text-ui whitespace-normal focus-visible:ring-2 focus-visible:ring-focus",
                  scope === id
                    ? "bg-surface-hover font-medium text-fg"
                    : "text-fg-muted hover:text-fg",
                )}
              >
                {t(labelKey)}
              </Button>
            ))}
          </div>
          <p className="text-xs leading-relaxed text-fg-muted">
            {t(
              scope === "all"
                ? "presets.resetAllHint"
                : starterId === "minimal"
                  ? "presets.resetMinimalHint"
                  : "presets.resetLayoutHint",
            )}
          </p>
        </div>
        {failed && <NoticeLine role="alert" text={t("presets.resetFailed")} />}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="button" disabled={busy} onClick={() => void reset()}>
            {t("presets.resetConfirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
