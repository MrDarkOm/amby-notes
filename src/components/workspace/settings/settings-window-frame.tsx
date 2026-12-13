import * as React from "react"
import { useTranslation } from "react-i18next"
import { Maximize, Minimize, X } from "lucide-react"
import { Dialog, DialogClose, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { IconButton } from "@/components/ui/icon-button"
import { useSettingsStore } from "../use-settings-store"
import {
  clampSettingsWindow,
  resizeSettingsWindow,
  type SettingsResizeEdge,
} from "./settings-window-geometry"

const EDGES: SettingsResizeEdge[] = ["n", "s", "w", "e", "nw", "ne", "sw", "se"]
const viewportSize = () => ({ width: window.innerWidth, height: window.innerHeight })
type SettingsRectangle = ReturnType<typeof clampSettingsWindow>

interface Gesture {
  pointerId: number
  x: number
  y: number
  rect: SettingsRectangle
  edge?: SettingsResizeEdge
}

export function SettingsWindowFrame({
  open,
  onOpenChange,
  searchInputRef,
  children,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  searchInputRef: React.RefObject<HTMLInputElement | null>
  children: React.ReactNode
}) {
  const { t } = useTranslation()
  const geometry = useSettingsStore((s) => s.settingsWindowGeometry)
  const saveGeometry = useSettingsStore((s) => s.setSettingsWindowGeometry)
  const gesture = React.useRef<Gesture | null>(null)
  const [preview, setPreview] = React.useState<SettingsRectangle | null>(null)
  const [viewport, setViewport] = React.useState(viewportSize)
  React.useLayoutEffect(() => {
    if (!open) return
    const resize = () => setViewport(viewportSize())
    resize()
    window.addEventListener("resize", resize)
    return () => window.removeEventListener("resize", resize)
  }, [open])
  React.useEffect(() => {
    if (open) return
    gesture.current = null
    setPreview(null)
  }, [open])
  const rect = clampSettingsWindow(preview ?? geometry, viewport, geometry.maximized)

  function persist(next: typeof geometry) {
    // The global settings writer reports failures in the Settings notice.
    void saveGeometry(next).catch(() => {})
  }

  function start(event: React.PointerEvent<HTMLElement>, edge?: SettingsResizeEdge) {
    if (event.button !== 0 || !event.isPrimary || geometry.maximized) return
    if (event.target instanceof Element && event.target.closest("button")) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    gesture.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, rect, edge }
  }

  function position(event: React.PointerEvent<HTMLElement>) {
    const current = gesture.current
    if (!current || current.pointerId !== event.pointerId) return null
    const dx = event.clientX - current.x
    const dy = event.clientY - current.y
    if (!dx && !dy) return current.rect
    const viewport = viewportSize()
    return current.edge
      ? resizeSettingsWindow(current.rect, current.edge, dx, dy, viewport)
      : clampSettingsWindow(
          { ...current.rect, x: current.rect.x + dx, y: current.rect.y + dy },
          viewport,
        )
  }

  function cancel() {
    gesture.current = null
    setPreview(null)
  }

  function toggleMaximize() {
    cancel()
    persist({ ...geometry, maximized: !geometry.maximized })
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) cancel()
        onOpenChange(next)
      }}
    >
      <DialogContent
        positioned
        showCloseButton={false}
        aria-describedby={undefined}
        onOpenAutoFocus={(event) => {
          if (!searchInputRef.current?.getClientRects().length) return
          event.preventDefault()
          searchInputRef.current.focus()
        }}
        onPointerMove={(event) => {
          const next = position(event)
          if (next) setPreview(next)
        }}
        onPointerUp={(event) => {
          const next = position(event)
          const moved =
            gesture.current &&
            (event.clientX !== gesture.current.x || event.clientY !== gesture.current.y)
          if (!next) return
          cancel()
          if (moved) persist({ ...next, maximized: false })
        }}
        onLostPointerCapture={cancel}
        onPointerCancel={cancel}
        className="settings-window-frame flex max-w-none flex-col gap-0 overflow-hidden rounded-xl border-line bg-surface p-0 shadow-4 sm:max-w-none"
        style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height }}
      >
        <header
          data-settings-titlebar=""
          className="relative flex h-11 shrink-0 touch-none select-none items-center justify-center border-b border-line"
          onPointerDown={(event) => start(event)}
          onDoubleClick={(event) => {
            if (!(event.target as Element).closest("button")) toggleMaximize()
          }}
        >
          <DialogTitle className="pointer-events-none text-ui font-medium text-fg">
            {t("settings.window.title")}
          </DialogTitle>
          <div className="absolute right-0 top-0 flex h-full items-center">
            <IconButton
              size="icon-lg"
              label={t(geometry.maximized ? "settings.window.restore" : "settings.window.maximize")}
              onClick={toggleMaximize}
              className="h-full w-12 rounded-none"
            >
              {geometry.maximized ? (
                <Minimize className="size-4" />
              ) : (
                <Maximize className="size-4" />
              )}
            </IconButton>
            <DialogClose asChild>
              <IconButton
                size="icon-lg"
                label={t("settings.window.close")}
                className="h-full w-12 rounded-none hover:bg-danger hover:text-fg-on-danger"
              >
                <X className="size-4" />
              </IconButton>
            </DialogClose>
          </div>
        </header>
        {children}
        {!geometry.maximized &&
          EDGES.map((edge) => (
            <span
              key={edge}
              data-settings-resize={edge}
              aria-hidden="true"
              onPointerDown={(event) => start(event, edge)}
            />
          ))}
      </DialogContent>
    </Dialog>
  )
}
