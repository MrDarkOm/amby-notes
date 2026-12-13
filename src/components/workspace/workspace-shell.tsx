"use client"

import { Button } from "@/components/ui/button"
import * as React from "react"
import { useTranslation } from "react-i18next"
import { Bug, CircleAlert } from "lucide-react"

import { cn } from "@/lib/utils"
import { useSettingsStore } from "./use-settings-store"
import { LazyLogViewerDialog } from "./settings/lazy-log-viewer-dialog"
import { useDebugStore } from "./settings/use-debug-store"

export interface WorkspaceShellProps {
  children: React.ReactNode
  className?: string
}

function DebugIndicator() {
  const { t } = useTranslation()
  const enabled = useSettingsStore((s) => s.prefs.debug?.enabled)
  const eventCount = useDebugStore((s) => s.events.length)
  const dropped = useDebugStore((s) => s.status.dropped + (s.status.backend?.dropped ?? 0))
  const [open, setOpen] = React.useState(false)

  if (!enabled) return null

  return (
    <>
      <Button
        variant="ghost"
        size={null}
        type="button"
        onClick={() => setOpen(true)}
        title={t("settings.debug.statusActive", { count: eventCount })}
        className="fixed bottom-2 right-2 z-toast gap-1.5 rounded-full border border-accent/40 bg-surface-overlay/90 px-2 py-0.5 text-3xs font-semibold tracking-wider text-accent-fg shadow-3 backdrop-blur-xs hover:scale-105 hover:bg-surface-hover"
      >
        {dropped > 0 ? (
          <CircleAlert className="size-3 text-warning-fg" />
        ) : (
          <Bug className="size-3 text-accent" />
        )}
        <span>{t("settings.debug.badgeDebug")}</span>
        {eventCount > 0 && <span className="amby-debug-indicator-count">{eventCount}</span>}
      </Button>
      <LazyLogViewerDialog open={open} onOpenChange={setOpen} />
    </>
  )
}

export function WorkspaceShell({ children, className }: WorkspaceShellProps) {
  return (
    <div
      data-workspace-shell=""
      data-glass-frame=""
      className={cn(
        "relative flex h-screen w-screen select-none flex-col overflow-hidden bg-surface text-fg",
        className,
      )}
    >
      {children}
      <DebugIndicator />
    </div>
  )
}
