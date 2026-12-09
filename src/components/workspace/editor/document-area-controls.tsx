import { Button } from "@/components/ui/button"
import type * as React from "react"
import { formatRedoShortcut, formatShortcut } from "../keyboard-shortcuts"
import { useTranslation } from "react-i18next"
import { PanelBottomClose, Files, Maximize2 } from "lucide-react"
import { cn } from "@/lib/utils"
import { PageFloatingBar } from "../page-chrome/page-floating-bar"
import { useSettingsStore } from "../use-settings-store"
import type { DocumentViewMode } from "./use-document-view-mode"
import type { ContentWidth } from "../app-config"
import type { TreeItem } from "../sidebar-tree"

export interface DocumentAreaControlsProps {
  docModified?: string
  wordCount: number
  viewMode?: DocumentViewMode
  onViewModeChange?: (mode: DocumentViewMode) => void
  viewModeMenuOpen?: boolean
  onViewModeMenuOpenChange?: (open: boolean) => void
  isLocked?: boolean
  onToggleLock?: () => void
  onUndo: () => void
  onRedo: () => void
  contentWidth?: ContentWidth
  onContentWidthChange?: (width: ContentWidth) => void
  nestedNotes?: TreeItem[]
  nestedNotesPlacement?: "top" | "bottom" | "hidden"
  onNestedNotesPlacementChange?: (placement: "top" | "bottom" | "hidden") => void
  /** The strip of the notices of the note: it peeks out from behind the bar. */
  notices?: React.ReactNode
}

export function DocumentAreaControls({
  docModified,
  wordCount,
  isLocked = false,
  onToggleLock,
  onUndo,
  onRedo,
  contentWidth = "normal",
  onContentWidthChange,
  nestedNotes = [],
  nestedNotesPlacement = "hidden",
  onNestedNotesPlacementChange,
  notices,
}: DocumentAreaControlsProps) {
  const { t } = useTranslation()
  const showAreaControls = useSettingsStore((s) => s.prefs.editor.showAreaControls ?? true)
  const setPrefs = useSettingsStore((s) => s.setPrefs)

  const settingsContent = (
    <div className="flex flex-col gap-3">
      <span className="text-xs font-semibold text-fg">{t("common.settings")}</span>

      {onContentWidthChange ? (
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
                  cn(
                    "rounded-md py-1 text-center text-xs font-medium",
                    contentWidth === width
                      ? "bg-accent text-fg-on-accent font-semibold shadow-xs"
                      : "text-fg-muted hover:bg-surface-hover/50 hover:text-fg",
                  ),
                  "h-auto min-w-0 shrink text-left whitespace-normal px-1",
                )}
              >
                {width === "full" ? "100%" : t(`settings.editor.${width}`)}
              </Button>
            ))}
          </div>
        </div>
      ) : null}

      {onNestedNotesPlacementChange && nestedNotes.length > 0 ? (
        <div className="flex flex-col gap-1.5">
          <span className="text-2xs font-medium text-fg-muted flex items-center gap-1.5">
            <Files className="size-3 text-fg-muted" />
            {t("docEditor.nestedNotesDisplay")}
          </span>
          <div className="grid grid-cols-3 gap-1 rounded-lg border border-line/70 bg-surface-sunken/40 p-0.5">
            {(["top", "bottom", "hidden"] as const).map((placement) => (
              <Button
                variant={null}
                size={null}
                key={placement}
                type="button"
                onClick={() => onNestedNotesPlacementChange(placement)}
                className={cn(
                  cn(
                    "rounded-md py-1 text-center text-xs font-medium",
                    nestedNotesPlacement === placement
                      ? "bg-accent text-fg-on-accent font-semibold shadow-xs"
                      : "text-fg-muted hover:bg-surface-hover/50 hover:text-fg",
                  ),
                  "h-auto min-w-0 shrink text-left whitespace-normal px-1",
                )}
              >
                {placement === "top"
                  ? t("docEditor.nestedNotes_top")
                  : placement === "bottom"
                    ? t("docEditor.nestedNotes_bottom")
                    : t("docEditor.nestedNotes_hidden")}
              </Button>
            ))}
          </div>
        </div>
      ) : null}

      <div className="border-t border-line/60 pt-2">
        <Button
          variant="row"
          size={null}
          type="button"
          onClick={() => {
            const currentEditor = useSettingsStore.getState().prefs.editor
            void setPrefs({
              editor: { ...currentEditor, showAreaControls: false },
            })
          }}
          className="gap-2 rounded-lg px-2 py-1.5 text-xs text-fg-muted hover:bg-surface-hover/60 hover:text-fg h-auto min-w-0 shrink text-left whitespace-normal font-normal"
        >
          <PanelBottomClose className="size-3.5 shrink-0" />
          <span>{t("docEditor.hideBottomBar")}</span>
        </Button>
      </div>
    </div>
  )

  return (
    <PageFloatingBar
      above={notices}
      hidden={!showAreaControls}
      modified={docModified}
      wordCount={t("docEditor.wordCount", { count: wordCount })}
      onUndo={onUndo}
      onRedo={onRedo}
      undoLabel={t("docEditor.undo", { shortcut: formatShortcut("Mod+Z") })}
      redoLabel={t("docEditor.redo", { shortcut: formatRedoShortcut() })}
      historyDisabled={isLocked}
      lock={
        onToggleLock
          ? {
              locked: isLocked,
              onToggle: onToggleLock,
              title: isLocked ? t("docEditor.editMode") : t("docEditor.viewMode"),
            }
          : undefined
      }
      settings={{ title: t("common.settings"), content: settingsContent }}
    />
  )
}
