"use client"

import { AnchoredPanel } from "@/components/ui/fitted-panel"
import { IconButton } from "@/components/ui/icon-button"
import * as React from "react"
import type { Editor } from "@tiptap/react"
import { NodeSelection } from "@tiptap/pm/state"
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Captions,
  Check,
  Copy,
  Crop,
  Download,
  Maximize,
  Replace,
  RotateCcw,
  Trash2,
} from "lucide-react"
import { useTranslation } from "react-i18next"

import { isVaultImage } from "./image-actions"
import {
  canEditImageFiles,
  copyImageAt,
  replaceImageAt,
  requestImageCrop,
  requestImageViewer,
  saveImageAt,
} from "./image-commands"
import { refocusPicture, updateImageNode, type ImagePatch } from "./image-edit"
import { isEnterKey } from "@/lib/keyboard"

interface ImageToolbarProps {
  editor: Editor
  /** The left and right edge of the picture the toolbar belongs to. */
  left: number
  right: number
  top: number
  /** Out of sight with the picture: kept, not shown. */
  hidden?: boolean
}

type Panel = "caption" | "align" | null

function ToolbarButton({
  title,
  onClick,
  active,
  children,
}: {
  title: string
  onClick: () => void
  active?: boolean
  children: React.ReactNode
}) {
  return (
    <IconButton
      size="icon-compact"
      type="button"
      label={title}
      className={`flex size-7 items-center justify-center rounded ${
        active ? "bg-surface-hover text-fg" : "text-fg-muted hover:bg-surface-hover hover:text-fg"
      }`}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
    >
      {children}
    </IconButton>
  )
}

const ALIGNMENTS = [
  { id: "left", Icon: AlignLeft, labelKey: "editorToolbar.imageAlignLeft" },
  { id: "center", Icon: AlignCenter, labelKey: "editorToolbar.imageAlignCenter" },
  { id: "right", Icon: AlignRight, labelKey: "editorToolbar.imageAlignRight" },
] as const

/** The floating toolbar of a selected picture: what is done with a picture, not with text. */
export function ImageToolbar({ editor, left, right, top, hidden = false }: ImageToolbarProps) {
  const { t } = useTranslation()
  const toolbarRef = React.useRef<HTMLDivElement>(null)
  const captionRef = React.useRef<HTMLInputElement>(null)
  const [width, setWidth] = React.useState(160)
  const [copied, setCopied] = React.useState(false)
  const [panel, setPanel] = React.useState<Panel>(null)
  const copiedTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)

  const selection = editor.state.selection
  const picked = selection instanceof NodeSelection ? selection : null
  const attrs = picked?.node.attrs ?? {}
  const src = String(attrs.src ?? "")
  const pos = picked?.from ?? -1
  const hasCustomSize = Boolean(attrs.width || attrs.height)
  const [caption, setCaption] = React.useState(String(attrs.title ?? ""))
  const canReplace = canEditImageFiles(editor)

  React.useLayoutEffect(() => {
    if (toolbarRef.current && toolbarRef.current.offsetWidth > 0) {
      setWidth(toolbarRef.current.offsetWidth)
    }
  }, [left, right, top, panel, hasCustomSize])
  React.useEffect(() => {
    if (panel === "caption") captionRef.current?.focus()
  }, [panel])
  React.useEffect(
    () => () => {
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current)
    },
    [],
  )

  function patch(change: ImagePatch) {
    updateImageNode(editor, pos, src, change)
  }

  const copy = async () => {
    if (!(await copyImageAt(editor, pos))) return
    setCopied(true)
    if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current)
    copiedTimerRef.current = setTimeout(() => setCopied(false), 1400)
  }

  function applyCaption() {
    patch({ title: caption.trim() || null })
    setPanel(null)
    refocusPicture(editor, pos)
  }

  function togglePanel(next: Exclude<Panel, null>) {
    if (next === "caption") setCaption(String(attrs.title ?? ""))
    setPanel((current) => (current === next ? null : next))
  }

  // It starts at the left edge of the picture; where that would run it out of the window it
  // ends at the right edge of the picture instead.
  const overflows = left + width > window.innerWidth - 8
  const resolvedLeft = Math.max(
    8,
    Math.min(overflows ? right - width : left, window.innerWidth - width - 8),
  )
  const activeAlign = (attrs.align as string | null) ?? "left"

  return (
    <div
      ref={toolbarRef}
      data-image-toolbar
      className="amby-floating-menu fixed z-popover flex items-center gap-1 rounded-md border border-line bg-surface-overlay p-1 shadow-4 backdrop-blur-sm"
      style={{ left: resolvedLeft, top, visibility: hidden ? "hidden" : undefined }}
      onMouseDown={(event) => {
        // Keep the editor focused when a button is pressed; the caption field takes the focus.
        if (!(event.target instanceof HTMLInputElement)) event.preventDefault()
      }}
    >
      <ToolbarButton
        title={t("editorToolbar.imageOpen")}
        onClick={() => requestImageViewer(editor, pos)}
      >
        <Maximize className="size-3.5" />
      </ToolbarButton>
      <ToolbarButton
        title={t("editorToolbar.imageCaption")}
        active={panel === "caption" || Boolean(attrs.title)}
        onClick={() => togglePanel("caption")}
      >
        <Captions className="size-3.5" />
      </ToolbarButton>
      <ToolbarButton
        title={t("editorToolbar.imageAlign")}
        active={panel === "align"}
        onClick={() => togglePanel("align")}
      >
        {activeAlign === "center" ? (
          <AlignCenter className="size-3.5" />
        ) : activeAlign === "right" ? (
          <AlignRight className="size-3.5" />
        ) : (
          <AlignLeft className="size-3.5" />
        )}
      </ToolbarButton>
      {canReplace && (
        <>
          <ToolbarButton
            title={t("editorToolbar.imageReplace")}
            onClick={() => void replaceImageAt(editor, pos, src)}
          >
            <Replace className="size-3.5" />
          </ToolbarButton>
          {isVaultImage(src) && (
            <ToolbarButton
              title={t("editorToolbar.imageCrop")}
              onClick={() => requestImageCrop(editor, pos, src)}
            >
              <Crop className="size-3.5" />
            </ToolbarButton>
          )}
        </>
      )}
      <div className="mx-1 h-5 w-px bg-surface-hover" />
      <ToolbarButton title={t("editorToolbar.imageCopy")} onClick={() => void copy()}>
        {copied ? <Check className="size-3.5 text-accent" /> : <Copy className="size-3.5" />}
      </ToolbarButton>
      <ToolbarButton
        title={t("editorToolbar.imageSave")}
        onClick={() => void saveImageAt(editor, pos, src)}
      >
        <Download className="size-3.5" />
      </ToolbarButton>
      {hasCustomSize && (
        <ToolbarButton
          title={t("editorToolbar.imageResetSize")}
          onClick={() => patch({ width: null, height: null })}
        >
          <RotateCcw className="size-3.5" />
        </ToolbarButton>
      )}
      <div className="mx-1 h-5 w-px bg-surface-hover" />
      <ToolbarButton
        title={t("editorToolbar.imageDelete")}
        onClick={() => editor.chain().focus().deleteSelection().run()}
      >
        <Trash2 className="size-3.5" />
      </ToolbarButton>

      {panel && (
        <AnchoredPanel
          gap={6}
          className="absolute rounded-md border border-line bg-surface-overlay p-1 shadow-4"
        >
          {panel === "caption" && (
            <div className="flex w-72 flex-col gap-1 p-1">
              <input
                ref={captionRef}
                value={caption}
                placeholder={t("editorToolbar.imageCaptionPlaceholder")}
                onChange={(event) => setCaption(event.target.value)}
                onKeyDown={(event) => {
                  event.stopPropagation()
                  if (isEnterKey(event)) {
                    event.preventDefault()
                    applyCaption()
                  }
                  if (event.key === "Escape") {
                    setPanel(null)
                    refocusPicture(editor, pos)
                  }
                }}
                className="h-8 w-full rounded border border-line bg-surface px-2 text-ui text-fg outline-hidden focus:ring-1 focus:ring-focus"
              />
              <span className="px-0.5 text-3xs text-fg-muted">{t("editorToolbar.linkHint")}</span>
            </div>
          )}
          {panel === "align" && (
            <div className="flex gap-1">
              {ALIGNMENTS.map(({ id, Icon, labelKey }) => (
                <ToolbarButton
                  key={id}
                  title={t(labelKey)}
                  active={activeAlign === id}
                  onClick={() => {
                    // Left is how a picture stands anyway: it is written as no alignment.
                    patch({ align: id === "left" ? null : id })
                    setPanel(null)
                  }}
                >
                  <Icon className="size-3.5" />
                </ToolbarButton>
              ))}
            </div>
          )}
        </AnchoredPanel>
      )}
    </div>
  )
}
