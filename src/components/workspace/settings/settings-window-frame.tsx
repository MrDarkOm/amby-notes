import * as React from "react"
import { useTranslation } from "react-i18next"
import { Maximize, Minimize, X } from "lucide-react"
import { animate, type AnimationPlaybackControls } from "motion/react"
import { motionTransition, motionTransitions } from "@/lib/motion-config"
import { Dialog, DialogClose, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { isMacHost, isMobileShell } from "@/lib/platform"
import { IconButton } from "@/components/ui/icon-button"
import { useSettingsStore } from "../use-settings-store"
import {
  clampSettingsWindow,
  resizeSettingsWindow,
  type SettingsResizeEdge,
  type SettingsViewport,
} from "./settings-window-geometry"
import { detectWindowControlsSide } from "../header-tabs"
import { SettingsTrafficLights } from "./settings-traffic-lights"

const EDGES: SettingsResizeEdge[] = ["n", "s", "w", "e", "nw", "ne", "sw", "se"]
// The app's top bar height: on macOS the native traffic lights are drawn over it.
const MACOS_TITLE_BAR_HEIGHT = 44
const viewportSize = (): SettingsViewport => ({
  width: window.innerWidth,
  height: window.innerHeight,
  top: detectWindowControlsSide() === "left" ? MACOS_TITLE_BAR_HEIGHT : 0,
})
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
  toolbar,
  children,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  searchInputRef: React.RefObject<HTMLInputElement | null>
  /** Shown in the middle of the title bar, where a title would be. */
  toolbar?: React.ReactNode
  children: React.ReactNode
}) {
  const { t } = useTranslation()
  const mobile = isMobileShell()
  const trafficLights = isMacHost() && !mobile
  const geometry = useSettingsStore((s) => s.settingsWindowGeometry)
  const saveGeometry = useSettingsStore((s) => s.setSettingsWindowGeometry)
  const gesture = React.useRef<Gesture | null>(null)
  const frame = React.useRef<HTMLDivElement | null>(null)
  const pendingFrame = React.useRef(0)
  // Maximize and restore glide from the frame Settings had to the new one (Motion, not CSS).
  const glideFrom = React.useRef<SettingsRectangle | null>(null)
  const glide = React.useRef<AnimationPlaybackControls | null>(null)
  const [viewport, setViewport] = React.useState(viewportSize)
  React.useLayoutEffect(() => {
    if (!open) return
    const resize = () => {
      // The window changed under a glide: the new frame is placed at once instead.
      glide.current?.stop()
      setViewport(viewportSize())
    }
    resize()
    window.addEventListener("resize", resize)
    return () => window.removeEventListener("resize", resize)
  }, [open])
  React.useEffect(() => {
    if (open) return
    gesture.current = null
    cancelAnimationFrame(pendingFrame.current)
  }, [open])
  React.useEffect(() => () => cancelAnimationFrame(pendingFrame.current), [])
  React.useEffect(() => () => glide.current?.stop(), [])
  const rect = clampSettingsWindow(geometry, viewport, geometry.maximized)
  React.useLayoutEffect(() => {
    const from = glideFrom.current
    const element = frame.current
    glideFrom.current = null
    if (!from || !element) return
    glide.current?.stop()
    // A number tween that writes the frame's box itself: when it ends, the frame's inline style
    // is plain again, so later renders (a window resize) still place it.
    const to = rect
    const at = (progress: number, a: number, b: number) => `${a + (b - a) * progress}px`
    const place = (progress: number) => {
      element.style.left = at(progress, from.x, to.x)
      element.style.top = at(progress, from.y, to.y)
      element.style.width = at(progress, from.width, to.width)
      element.style.height = at(progress, from.height, to.height)
    }
    place(0)
    glide.current = animate(0, 1, {
      ...motionTransition(motionTransitions.slow),
      onUpdate: place,
      onComplete: () => place(1),
    })
  }, [geometry.maximized]) // eslint-disable-line react-hooks/exhaustive-deps -- runs once per toggle

  // A drag or resize moves the frame directly, frame by frame, without rendering Settings again.
  function paint(next: SettingsRectangle) {
    cancelAnimationFrame(pendingFrame.current)
    pendingFrame.current = requestAnimationFrame(() => {
      const element = frame.current
      if (!element) return
      element.style.left = `${next.x}px`
      element.style.top = `${next.y}px`
      element.style.width = `${next.width}px`
      element.style.height = `${next.height}px`
    })
  }

  function persist(next: typeof geometry) {
    // The global settings writer reports failures in the Settings notice.
    void saveGeometry(next).catch(() => {})
  }

  function start(event: React.PointerEvent<HTMLElement>, edge?: SettingsResizeEdge) {
    // A maximized window can still be resized from its edges, which restores it at the new size;
    // only moving it by the top bar waits for a restore.
    if (event.button !== 0 || !event.isPrimary || (geometry.maximized && !edge)) return
    if (event.target instanceof Element && event.target.closest("button, input")) return
    event.preventDefault()
    glide.current?.stop()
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
    if (gesture.current) paint(gesture.current.rect)
    gesture.current = null
  }

  function toggleMaximize() {
    cancel()
    glide.current?.stop()
    glideFrom.current = rect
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
          if (mobile) {
            event.preventDefault()
            return
          }
          if (!searchInputRef.current?.getClientRects().length) return
          event.preventDefault()
          searchInputRef.current.focus()
        }}
        ref={frame}
        onPointerMove={(event) => {
          const next = position(event)
          if (next) paint(next)
        }}
        onPointerUp={(event) => {
          const next = position(event)
          const moved =
            gesture.current &&
            (event.clientX !== gesture.current.x || event.clientY !== gesture.current.y)
          if (!next) return
          gesture.current = null
          if (moved) {
            paint(next)
            persist({ ...next, maximized: false })
          }
        }}
        onLostPointerCapture={cancel}
        onPointerCancel={cancel}
        className="settings-window-frame flex max-w-none flex-col gap-0 overflow-hidden rounded-xl border-line bg-surface p-0 shadow-4 sm:max-w-none"
        style={
          mobile
            ? { inset: 0, width: "100%", height: "100%" }
            : { left: rect.x, top: rect.y, width: rect.width, height: rect.height }
        }
      >
        <header
          data-settings-titlebar=""
          // The same second coat as the sections below, or the bar is greyer than they are on glass.
          className="flex h-11 shrink-0 touch-none select-none items-center gap-2 bg-surface px-3"
          onPointerDown={mobile ? undefined : (event) => start(event)}
          onDoubleClick={(event) => {
            if (!mobile && !(event.target as Element).closest("button, input")) toggleMaximize()
          }}
        >
          <DialogTitle className="sr-only">{t("settings.window.title")}</DialogTitle>
          {trafficLights && (
            <SettingsTrafficLights
              maximized={geometry.maximized}
              onToggleMaximize={toggleMaximize}
            />
          )}
          {toolbar}
          {/* The buttons end at the content panel's right edge, below them. */}
          {!trafficLights && (
            <div className="ml-auto flex items-center gap-1">
              {!mobile && (
                <IconButton
                  label={t(
                    geometry.maximized ? "settings.window.restore" : "settings.window.maximize",
                  )}
                  onClick={toggleMaximize}
                >
                  {geometry.maximized ? (
                    <Minimize className="size-4" />
                  ) : (
                    <Maximize className="size-4" />
                  )}
                </IconButton>
              )}
              <DialogClose asChild>
                <IconButton
                  label={t("settings.window.close")}
                  className="hover:bg-danger hover:text-fg-on-danger"
                >
                  <X className="size-4" />
                </IconButton>
              </DialogClose>
            </div>
          )}
        </header>
        {children}
        {!mobile &&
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
