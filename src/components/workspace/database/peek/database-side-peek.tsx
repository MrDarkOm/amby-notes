import * as React from "react"
import { motion } from "motion/react"
import { PageIcon } from "../page-icon"
import type { ReactNode } from "react"
import { Check, ChevronDown, ChevronsRight, ChevronUp, RefreshCw, X } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { MotionSpinner } from "@/lib/motion"
import { useDialogFocus } from "@/lib/use-dialog-focus"
import type {
  DatabaseRow,
  DatabaseYamlConflict,
  DatabaseYamlResolution,
  DatabaseYamlSyncResult,
} from "@/lib/storage"
import { NoticeLine } from "@/components/workspace/notices/notice-line"
import { OpenModeIcon } from "../open-mode-icon"

export type PeekOpenModeOption = "sidePeek" | "centerPeek" | "fullPage" | "newTab"
const PEEK_OPEN_MODES: readonly PeekOpenModeOption[] = [
  "sidePeek",
  "centerPeek",
  "fullPage",
  "newTab",
]

const SIDE_PEEK_WIDTH_STORAGE_KEY = "amby-db-side-peek-width"
const MIN_SIDE_PEEK_WIDTH = 360

function readSavedSidePeekWidth(): number | null {
  try {
    const raw = window.localStorage.getItem(SIDE_PEEK_WIDTH_STORAGE_KEY)
    if (!raw) return null
    const parsed = Number(raw)
    return Number.isFinite(parsed) && parsed >= MIN_SIDE_PEEK_WIDTH ? Math.round(parsed) : null
  } catch {
    return null
  }
}

export interface PeekHeaderControlsProps {
  variant: "side" | "center"
  canPrevious?: boolean
  canNext?: boolean
  onPrevious?: () => void
  onNext?: () => void
  onClose: () => void
  onSelectOpenMode?: (mode: PeekOpenModeOption) => void
  onOpenFullPage?: () => void
}

/** Left-side peek chrome: close drawer (`»`), 4-mode open switcher dropdown, and prev/next record arrows. */
export function PeekHeaderControls({
  variant,
  canPrevious = false,
  canNext = false,
  onPrevious,
  onNext,
  onClose,
  onSelectOpenMode,
  onOpenFullPage,
}: PeekHeaderControlsProps) {
  const { t } = useTranslation()
  const activeMode: PeekOpenModeOption = variant === "center" ? "centerPeek" : "sidePeek"
  const handleSelectMode = (mode: PeekOpenModeOption) => {
    if (onSelectOpenMode) {
      onSelectOpenMode(mode)
      return
    }
    if ((mode === "fullPage" || mode === "newTab") && onOpenFullPage) {
      onOpenFullPage()
    }
  }

  return (
    <div className="flex shrink-0 items-center gap-0.5">
      {variant === "side" && (
        <Button
          variant="ghost"
          size="icon-sm"
          className="size-7 text-muted-foreground hover:text-foreground"
          onClick={onClose}
          title={t("common.close")}
        >
          <ChevronsRight className="size-4" />
        </Button>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            className="size-7 text-muted-foreground hover:text-foreground"
            title={t("databasePeek.switchOpenMode")}
            aria-label={t("databasePeek.switchOpenMode")}
          >
            <OpenModeIcon mode={activeMode} className="size-3.5 text-current" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-52">
          {PEEK_OPEN_MODES.map((mode) => (
            <DropdownMenuItem
              key={mode}
              className="flex items-center gap-2 text-xs"
              onSelect={() => handleSelectMode(mode)}
            >
              <OpenModeIcon mode={mode} className="size-3.5" />
              <span className="flex-1 truncate">{t(`databaseWorkspace.openModes.${mode}`)}</span>
              {activeMode === mode && <Check className="size-3.5 shrink-0 text-primary" />}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <span className="mx-0.5 h-3.5 w-px shrink-0 bg-border/60" aria-hidden="true" />
      <Button
        variant="ghost"
        size="icon-sm"
        className="size-7 text-muted-foreground hover:text-foreground"
        disabled={!canPrevious}
        onClick={onPrevious}
        title={t("databasePeek.previous")}
      >
        <ChevronUp className="size-4" />
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        className="size-7 text-muted-foreground hover:text-foreground"
        disabled={!canNext}
        onClick={onNext}
        title={t("databasePeek.next")}
      >
        <ChevronDown className="size-4" />
      </Button>
    </div>
  )
}

interface DatabaseSidePeekProps {
  row: DatabaseRow
  /** Optional database title shown as a quiet breadcrumb in the fallback top bar. */
  databaseTitle?: string
  /** Side panel docked to the right edge of the workspace panel, or a large centered window. */
  variant?: "side" | "center"
  /** Plays the GPU-composited exit animation before unmounting. */
  closing?: boolean
  /** When true, the embedded DocumentEditor renders the unified PageHeaderBar itself. */
  hideHeader?: boolean
  /** Editable properties shown above the note body when not embedded inside the editor. */
  propertiesSection?: ReactNode
  body?: ReactNode
  canPrevious?: boolean
  canNext?: boolean
  onPrevious?: () => void
  onNext?: () => void
  onOpenFullPage?: () => void
  onSelectOpenMode?: (mode: PeekOpenModeOption) => void
  yamlSync?: {
    busy: boolean
    error: string | null
    result: DatabaseYamlSyncResult | null
    onSync: () => void
    onResolve: (
      conflict: DatabaseYamlConflict,
      resolution: DatabaseYamlResolution,
      manualValueJson?: string,
    ) => void
  }
  onClose: () => void
}

export function DatabaseSidePeek({
  row,
  databaseTitle,
  variant = "side",
  closing = false,
  hideHeader = false,
  propertiesSection,
  body,
  canPrevious = false,
  canNext = false,
  onPrevious,
  onNext,
  onOpenFullPage,
  onSelectOpenMode,
  yamlSync,
  onClose,
}: DatabaseSidePeekProps) {
  const { t } = useTranslation()
  const panelRef = React.useRef<HTMLElement>(null)
  useDialogFocus(panelRef, variant === "center")
  const [manualValues, setManualValues] = React.useState<Record<string, string>>({})
  const [sideWidth, setSideWidth] = React.useState<number | null>(() => readSavedSidePeekWidth())
  const [resizing, setResizing] = React.useState(false)

  React.useEffect(() => {
    if (variant !== "center") return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) onClose()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [onClose, variant])

  const handleResizeStart = React.useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    const aside = panelRef.current
    const host = aside?.parentElement
    if (!aside || !host) return
    event.preventDefault()
    const hostRect = host.getBoundingClientRect()
    const startX = event.clientX
    const startWidth = aside.getBoundingClientRect().width
    const maxWidth = Math.max(MIN_SIDE_PEEK_WIDTH, Math.floor(hostRect.width * 0.85))
    let latestWidth = Math.round(startWidth)
    setResizing(true)

    const onMove = (moveEvent: PointerEvent) => {
      const next = Math.min(
        maxWidth,
        Math.max(MIN_SIDE_PEEK_WIDTH, Math.round(startWidth + (startX - moveEvent.clientX))),
      )
      latestWidth = next
      setSideWidth(next)
    }

    const onUp = () => {
      setResizing(false)
      window.removeEventListener("pointermove", onMove)
      window.removeEventListener("pointerup", onUp)
      window.removeEventListener("pointercancel", onUp)
      try {
        window.localStorage.setItem(SIDE_PEEK_WIDTH_STORAGE_KEY, String(latestWidth))
      } catch {
        // Ignore storage quota / private mode failures.
      }
    }

    window.addEventListener("pointermove", onMove)
    window.addEventListener("pointerup", onUp)
    window.addEventListener("pointercancel", onUp)
  }, [])

  const breadcrumbParts = React.useMemo(() => {
    const parts: string[] = []
    if (databaseTitle?.trim()) parts.push(databaseTitle.trim())
    for (const segment of row.categoryPath) {
      if (segment.trim()) parts.push(segment.trim())
    }
    return parts
  }, [databaseTitle, row.categoryPath])

  const panel = (
    <motion.aside
      ref={panelRef}
      tabIndex={variant === "center" ? -1 : undefined}
      role={variant === "center" ? "dialog" : undefined}
      data-closing={closing ? "true" : undefined}
      aria-modal={variant === "center" || undefined}
      aria-label={row.title}
      initial={variant === "center" ? { opacity: 0, y: 14, scale: 0.97 } : { x: "100%" }}
      animate={
        variant === "center"
          ? closing
            ? { opacity: 0, y: 10, scale: 0.98 }
            : { opacity: 1, y: 0, scale: 1 }
          : closing
            ? { x: "100%" }
            : { x: 0 }
      }
      transition={
        variant === "center"
          ? closing
            ? { duration: 0.15, ease: [0.4, 0, 1, 1] }
            : { duration: 0.19, ease: [0.22, 1, 0.36, 1] }
          : closing
            ? { duration: 0.17, ease: [0.4, 0, 1, 1] }
            : { duration: 0.21, ease: [0.22, 1, 0.36, 1] }
      }
      style={
        variant === "side"
          ? {
              width: sideWidth !== null ? `${sideWidth}px` : "clamp(24rem, 50%, 48rem)",
            }
          : undefined
      }
      className={
        variant === "center"
          ? "amby-peek-center flex h-[88vh] w-[min(58rem,92vw)] flex-col overflow-hidden rounded-2xl border border-border/75 bg-[var(--note-surface)] shadow-2xl"
          : "amby-peek-side absolute inset-y-0 right-0 z-40 flex max-w-full flex-col overflow-hidden border-l border-border/75 bg-[var(--note-surface)]"
      }
    >
      {variant === "side" && (
        <div
          role="separator"
          aria-orientation="vertical"
          onPointerDown={handleResizeStart}
          className="group/peek-resize absolute inset-y-0 left-0 z-20 w-2 -translate-x-1/2 cursor-col-resize select-none"
        >
          <div
            className={
              resizing
                ? "mx-auto h-full w-0.5 bg-primary/60"
                : "mx-auto h-full w-0.5 bg-transparent group-hover/peek-resize:bg-primary/45"
            }
          />
        </div>
      )}
      {!hideHeader && (
        <header className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border/35 px-2.5">
          <div className="flex min-w-0 flex-1 items-center gap-1">
            <PeekHeaderControls
              variant={variant}
              canPrevious={canPrevious}
              canNext={canNext}
              onPrevious={onPrevious}
              onNext={onNext}
              onClose={onClose}
              onSelectOpenMode={onSelectOpenMode}
              onOpenFullPage={onOpenFullPage}
            />
            {breadcrumbParts.length > 0 ? (
              <span className="ml-1.5 min-w-0 truncate text-xs text-muted-foreground/75">
                {breadcrumbParts.join(" / ")}
              </span>
            ) : !body ? (
              <span className="ml-1.5 flex min-w-0 items-center gap-1.5 text-xs font-medium text-muted-foreground">
                <PageIcon noteId={row.noteId} />
                <span className="truncate">{row.title}</span>
              </span>
            ) : null}
          </div>
          <div className="flex shrink-0 items-center gap-0.5">
            {yamlSync && (
              <Button
                variant="ghost"
                size="icon-sm"
                className="size-7 text-muted-foreground hover:text-foreground"
                disabled={yamlSync.busy}
                onClick={yamlSync.onSync}
                title={t("databasePeek.syncYaml")}
                aria-label={t("databasePeek.syncYaml")}
              >
                {yamlSync.busy ? (
                  <MotionSpinner>
                    <RefreshCw className="size-3.5" />
                  </MotionSpinner>
                ) : (
                  <RefreshCw className="size-3.5" />
                )}
              </Button>
            )}
            {variant === "center" && (
              <Button
                variant="ghost"
                size="icon-sm"
                className="size-7 text-muted-foreground hover:text-foreground"
                onClick={onClose}
                title={t("common.close")}
              >
                <X className="size-4" />
              </Button>
            )}
          </div>
        </header>
      )}
      {propertiesSection && (
        <section
          aria-label={t("databasePeek.properties")}
          className="max-h-[40%] shrink-0 overflow-y-auto border-b border-border/50 px-6 py-3"
        >
          {propertiesSection}
        </section>
      )}
      <div
        className={
          body
            ? "flex min-h-0 flex-1 flex-col overflow-hidden"
            : "min-h-0 flex-1 overflow-y-auto px-6 py-5"
        }
      >
        {body ? (
          <div className="flex min-h-0 flex-1">{body}</div>
        ) : (
          <p className="text-sm text-muted-foreground">{t("databasePeek.bodyPlaceholder")}</p>
        )}
        {yamlSync?.error && <NoticeLine role="alert" text={yamlSync.error} className="m-4" />}
        {yamlSync?.result && yamlSync.result.conflicts.length > 0 && (
          <section className="m-4 max-h-64 space-y-2 overflow-y-auto rounded-md border border-destructive/30 bg-destructive/5 p-3">
            <h3 className="text-xs font-semibold">
              {t("databasePeek.yamlConflicts", { count: yamlSync.result.conflicts.length })}
            </h3>
            {yamlSync.result.conflicts.map((conflict) => (
              <div key={conflict.propertyId} className="space-y-2 text-[11px]">
                <p className="font-medium">{conflict.yamlKey}</p>
                <p className="break-all text-muted-foreground">
                  {t("databasePeek.yamlConflictValues", {
                    shard: conflict.shardJson,
                    yaml: conflict.yamlJson,
                  })}
                </p>
                {yamlSync && (
                  <div className="flex flex-wrap gap-1">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => yamlSync.onResolve(conflict, "shard")}
                    >
                      {t("databasePeek.keepDatabase")}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => yamlSync.onResolve(conflict, "yaml")}
                    >
                      {t("databasePeek.keepYaml")}
                    </Button>
                  </div>
                )}
                {yamlSync && (
                  <div className="space-y-1">
                    <label
                      className="block text-muted-foreground"
                      htmlFor={`yaml-manual-${conflict.propertyId}`}
                    >
                      {t("databasePeek.manualValue")}
                    </label>
                    <input
                      id={`yaml-manual-${conflict.propertyId}`}
                      className="w-full rounded-md border border-border bg-background px-2 py-1 font-mono text-[10px] text-foreground outline-none focus-visible:ring-1 focus-visible:ring-ring"
                      value={manualValues[conflict.propertyId] ?? ""}
                      onChange={(event) =>
                        setManualValues((values) => ({
                          ...values,
                          [conflict.propertyId]: event.target.value,
                        }))
                      }
                      placeholder={t("databasePeek.manualValueHint")}
                    />
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={!manualValues[conflict.propertyId]?.trim()}
                      onClick={() =>
                        yamlSync.onResolve(
                          conflict,
                          "manual",
                          manualValues[conflict.propertyId]?.trim() ?? "",
                        )
                      }
                    >
                      {t("databasePeek.applyManual")}
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </section>
        )}
      </div>
    </motion.aside>
  )
  if (variant !== "center") return panel
  return (
    <motion.div
      data-closing={closing ? "true" : undefined}
      initial={{ opacity: 0 }}
      animate={closing ? { opacity: 0 } : { opacity: 1 }}
      transition={{ duration: closing ? 0.15 : 0.17, ease: closing ? "easeIn" : "easeOut" }}
      className="amby-peek-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      {panel}
    </motion.div>
  )
}
