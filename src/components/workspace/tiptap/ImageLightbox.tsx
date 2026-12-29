"use client"

import { Button } from "@/components/ui/button"
import { IconButton } from "@/components/ui/icon-button"
import * as React from "react"
import { motion, useMotionValue } from "motion/react"
import * as DialogPrimitive from "@radix-ui/react-dialog"
import type { Editor } from "@tiptap/react"
import { ChevronLeft, ChevronRight, Download, Minimize2, Minus, Plus } from "lucide-react"
import { useTranslation } from "react-i18next"

import type { LightboxPicture } from "./image-gallery"
import { saveNoteImage } from "./image-save"

const MIN_SCALE = 0.1
const MAX_SCALE = 8
const STEP = 1.25

/** A picture over the whole window: zoom, move, step through the note's pictures, save. */
export function ImageLightbox({
  editor,
  pictures,
  start,
  onClose,
}: {
  editor: Editor
  pictures: LightboxPicture[]
  start: number
  onClose: () => void
}) {
  const { t } = useTranslation()
  const [index, setIndex] = React.useState(start)
  const [scale, setScale] = React.useState(1)
  const x = useMotionValue(0)
  const y = useMotionValue(0)
  const imageRef = React.useRef<HTMLImageElement>(null)
  const openerRef = React.useRef<HTMLElement | null>(null)
  const dragRef = React.useRef<{ x: number; y: number; from: { x: number; y: number } } | null>(
    null,
  )
  const picture = pictures[index]

  /** The scale at which the whole picture fits the window (never above its own size). */
  const fitScale = React.useCallback(() => {
    const image = imageRef.current
    if (!image?.naturalWidth) return 1
    return Math.min(
      1,
      (window.innerWidth * 0.9) / image.naturalWidth,
      (window.innerHeight * 0.8) / image.naturalHeight,
    )
  }, [])

  const fit = React.useCallback(() => {
    setScale(fitScale())
    dragRef.current = null
    x.set(0)
    y.set(0)
  }, [fitScale, x, y])

  const zoomBy = React.useCallback((factor: number) => {
    setScale((current) => Math.min(MAX_SCALE, Math.max(MIN_SCALE, current * factor)))
  }, [])

  const step = React.useCallback(
    (direction: -1 | 1) => {
      if (pictures.length < 2) return
      setIndex((current) => (current + direction + pictures.length) % pictures.length)
    },
    [pictures.length],
  )

  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const handled = ["Escape", "ArrowLeft", "ArrowRight", "+", "=", "-", "_", "0"]
      if (!handled.includes(event.key) || event.metaKey || event.ctrlKey || event.altKey) return
      event.preventDefault()
      event.stopPropagation()
      if (event.key === "Escape") onClose()
      else if (event.key === "ArrowLeft") step(-1)
      else if (event.key === "ArrowRight") step(1)
      else if (event.key === "0") fit()
      else if (event.key === "-" || event.key === "_") zoomBy(1 / STEP)
      else zoomBy(STEP)
    }
    window.addEventListener("keydown", onKeyDown, true)
    return () => window.removeEventListener("keydown", onKeyDown, true)
  }, [fit, onClose, step, zoomBy])

  if (!picture) return null

  return (
    <DialogPrimitive.Root open onOpenChange={(open) => !open && onClose()}>
      <DialogPrimitive.Portal>
        {/* Radix moves focus in, keeps Tab inside and sets aria-modal; with no trigger of its own
            it cannot give focus back, so that is done from what was focused when it opened. */}
        <DialogPrimitive.Content
          asChild
          aria-describedby={undefined}
          onOpenAutoFocus={() => {
            openerRef.current = document.activeElement as HTMLElement | null
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            const opener = openerRef.current
            if (opener?.isConnected) opener.focus()
          }}
        >
          <div
            className="amby-lightbox"
            data-image-lightbox
            onMouseDown={(event) => {
              // A press on the backdrop, not on the picture or the bar, closes the viewer.
              if (event.target === event.currentTarget) onClose()
            }}
            onWheel={(event) => zoomBy(event.deltaY < 0 ? 1.1 : 1 / 1.1)}
          >
            <DialogPrimitive.Title className="sr-only">
              {t("editorToolbar.imageOpen")}
            </DialogPrimitive.Title>
            <motion.img
              key={picture.shownSrc}
              ref={imageRef}
              src={picture.shownSrc}
              alt=""
              draggable={false}
              className="amby-lightbox-image"
              style={{ x, y, scale }}
              onLoad={fit}
              onPointerDown={(event) => {
                event.currentTarget.setPointerCapture(event.pointerId)
                dragRef.current = {
                  x: event.clientX,
                  y: event.clientY,
                  from: { x: x.get(), y: y.get() },
                }
              }}
              onPointerMove={(event) => {
                const drag = dragRef.current
                if (!drag) return
                x.set(drag.from.x + event.clientX - drag.x)
                y.set(drag.from.y + event.clientY - drag.y)
              }}
              onPointerUp={() => (dragRef.current = null)}
              onPointerCancel={() => (dragRef.current = null)}
              onDoubleClick={fit}
            />
            {pictures.length > 1 && (
              <>
                <IconButton
                  variant={null}
                  size="icon-lg"
                  type="button"
                  className="amby-lightbox-arrow amby-lightbox-arrow--previous"
                  label={t("attachmentsPanel.previous")}
                  onClick={() => step(-1)}
                >
                  <ChevronLeft className="size-5" />
                </IconButton>
                <IconButton
                  variant={null}
                  size="icon-lg"
                  type="button"
                  className="amby-lightbox-arrow amby-lightbox-arrow--next"
                  label={t("attachmentsPanel.next")}
                  onClick={() => step(1)}
                >
                  <ChevronRight className="size-5" />
                </IconButton>
              </>
            )}
            <div className="amby-lightbox-bar">
              <IconButton
                variant={null}
                size="icon-sm"
                type="button"
                className="amby-lightbox-button"
                label={t("lightbox.zoomOut")}
                onClick={() => zoomBy(1 / STEP)}
              >
                <Minus className="size-4" />
              </IconButton>
              <Button
                variant={null}
                size={null}
                type="button"
                className="amby-lightbox-percent font-normal text-[length:inherit] leading-[inherit]"
                data-amby-tooltip={t("lightbox.fit")}
                aria-label={t("lightbox.fit")}
                onClick={fit}
              >
                {Math.round(scale * 100)}%
              </Button>
              <IconButton
                variant={null}
                size="icon-sm"
                type="button"
                className="amby-lightbox-button"
                label={t("lightbox.zoomIn")}
                onClick={() => zoomBy(STEP)}
              >
                <Plus className="size-4" />
              </IconButton>
              <span className="amby-lightbox-divider" />
              {pictures.length > 1 && (
                <span className="amby-lightbox-counter">
                  {index + 1} / {pictures.length}
                </span>
              )}
              <IconButton
                variant={null}
                size="icon-sm"
                type="button"
                className="amby-lightbox-button"
                label={t("editorToolbar.imageSave")}
                onClick={() => void saveNoteImage(editor, picture.src, picture.shownSrc)}
              >
                <Download className="size-4" />
              </IconButton>
              <span className="amby-lightbox-divider" />
              <IconButton
                variant={null}
                size="icon-sm"
                type="button"
                className="amby-lightbox-button"
                label={t("common.close")}
                onClick={onClose}
              >
                <Minimize2 className="size-4" />
              </IconButton>
            </div>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}
