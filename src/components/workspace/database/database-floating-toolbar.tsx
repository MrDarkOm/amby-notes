"use client"

import { IconButton } from "@/components/ui/icon-button"
import { Button } from "@/components/ui/button"
import { useTranslation } from "react-i18next"
import { formatRedoShortcut, formatShortcut } from "../keyboard-shortcuts"
import { Lock, Maximize2, Redo2, Settings2, Undo2, Unlock } from "lucide-react"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { cn } from "@/lib/utils"
import { ToolbarButton } from "../common/toolbar-button"

export interface DatabaseFloatingToolbarProps {
  rowCount: number
  propertyCount: number
  isDatabaseLocked: boolean
  canUndo: boolean
  canRedo: boolean
  onUndo: () => void
  onRedo: () => void
  onToggleLock: () => void
  /** The database is read-only for a reason the lock does not decide. */
  lockDisabled?: boolean
  contentWidth?: "normal" | "wide" | "full"
  onContentWidthChange?: (width: "normal" | "wide" | "full") => void
}

export function DatabaseFloatingToolbar({
  rowCount,
  propertyCount,
  isDatabaseLocked,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onToggleLock,
  lockDisabled = false,
  contentWidth,
  onContentWidthChange,
}: DatabaseFloatingToolbarProps) {
  const { t } = useTranslation()

  return (
    <div className="pointer-events-none absolute bottom-3 right-3 z-10 select-none max-w-[calc(100%-1.5rem)]">
      <div className="pointer-events-auto flex min-w-0 items-center gap-0.5 overflow-x-auto rounded-xl border border-line/80 bg-surface-raised/90 p-1 shadow-2 backdrop-blur-md">
        {/* Statistics: Row count & Property count */}
        <div className="min-w-0 truncate whitespace-nowrap px-1.5 text-2xs text-fg-muted select-none">
          {t("databaseWorkspace.rowsCount", { count: rowCount })}
          <span className="mx-1.5 text-line/80">·</span>
          {t("databaseWorkspace.propertiesCount", { count: propertyCount })}
        </div>

        {/* Undo & Redo (Only shown in edit mode) */}
        {!isDatabaseLocked && (
          <>
            <div className="mx-0.5 h-3.5 w-px bg-line/80" />
            <ToolbarButton
              title={t("docEditor.undo", { shortcut: formatShortcut("Mod+Z") })}
              disabled={!canUndo}
              onMouseDown={(e) => e.preventDefault()}
              onClick={onUndo}
            >
              <Undo2 className="size-3.5" />
            </ToolbarButton>
            <ToolbarButton
              title={t("docEditor.redo", { shortcut: formatRedoShortcut() })}
              disabled={!canRedo}
              onMouseDown={(e) => e.preventDefault()}
              onClick={onRedo}
            >
              <Redo2 className="size-3.5" />
            </ToolbarButton>
          </>
        )}

        <div className="mx-0.5 h-3.5 w-px bg-line/80" />

        {/* Lock Toggle Button */}
        <ToolbarButton
          title={isDatabaseLocked ? t("docEditor.editMode") : t("docEditor.viewMode")}
          active={isDatabaseLocked}
          disabled={lockDisabled}
          onMouseDown={(e) => e.preventDefault()}
          onClick={onToggleLock}
        >
          {isDatabaseLocked ? <Lock className="size-3.5" /> : <Unlock className="size-3.5" />}
        </ToolbarButton>

        {/* Settings Popover */}
        {onContentWidthChange ? (
          <Popover>
            <PopoverTrigger asChild>
              <IconButton
                label={t("common.settings")}
                onMouseDown={(e) => e.preventDefault()}
                className="select-none rounded-lg text-fg"
              >
                <Settings2 className="size-3.5" />
              </IconButton>
            </PopoverTrigger>
            <PopoverContent
              side="top"
              align="end"
              sideOffset={13}
              alignOffset={-5}
              className="w-64 rounded-xl border border-line/80 bg-surface-overlay/95 p-3 text-fg shadow-3 backdrop-blur-md"
            >
              <div className="flex flex-col gap-3">
                <span className="text-xs font-semibold text-fg">{t("common.settings")}</span>
                <div className="flex flex-col gap-1.5">
                  <span className="text-2xs font-medium text-fg-muted flex items-center gap-1.5">
                    <Maximize2 className="size-3 text-fg-muted" />
                    {t("settings.editor.contentWidth")}
                  </span>
                  <div className="grid grid-cols-3 gap-1 rounded-lg border border-line/70 bg-surface-sunken/40 p-0.5">
                    {(["normal", "wide", "full"] as const).map((width) => (
                      <Button
                        variant={null}
                        size={null}
                        key={width}
                        type="button"
                        onClick={() => onContentWidthChange(width)}
                        className={cn(
                          "min-w-0 py-1 text-center text-xs whitespace-normal",
                          contentWidth === width
                            ? "bg-accent text-fg-on-accent font-semibold shadow-1"
                            : "text-fg-muted hover:bg-surface-hover/50 hover:text-fg",
                        )}
                      >
                        {width === "full" ? "100%" : t(`settings.editor.${width}`)}
                      </Button>
                    ))}
                  </div>
                </div>
              </div>
            </PopoverContent>
          </Popover>
        ) : null}
      </div>
    </div>
  )
}
