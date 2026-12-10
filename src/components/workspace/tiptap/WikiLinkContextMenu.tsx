"use client"

import * as React from "react"
import { createPortal } from "react-dom"
import type { Editor } from "@tiptap/react"
import { useTranslation } from "react-i18next"
import { ExternalLink, FilePenLine, Link2Off, Pencil, RotateCcw, X } from "lucide-react"

import { Button } from "@/components/ui/button"
import { MenuItem, MenuLabel, MenuSurface } from "@/components/ui/menu"
import { menuSurfaceClassName } from "@/components/ui/menu-styles"
import { cn } from "@/lib/utils"
import type { WikiLinkContextDetail } from "./tags-wikilinks"

interface WikiLinkContextMenuProps {
  editor: Editor
  context: WikiLinkContextDetail | null
  onNavigate: (target: string) => void
  onClose: () => void
}

type EditMode = "target" | "label" | null

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(value, max))
}

export function WikiLinkContextMenu({
  editor,
  context,
  onNavigate,
  onClose,
}: WikiLinkContextMenuProps) {
  const { t } = useTranslation()
  const menuRef = React.useRef<HTMLDivElement>(null)
  const inputId = React.useId()
  const inputRef = React.useRef<HTMLInputElement>(null)
  const [mode, setMode] = React.useState<EditMode>(null)
  const [draft, setDraft] = React.useState("")

  React.useEffect(() => {
    setMode(null)
    setDraft("")
  }, [context])

  React.useEffect(() => {
    if (!context) return
    const onMouseDown = (event: MouseEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) onClose()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose()
    }
    document.addEventListener("mousedown", onMouseDown)
    document.addEventListener("keydown", onKeyDown)
    return () => {
      document.removeEventListener("mousedown", onMouseDown)
      document.removeEventListener("keydown", onKeyDown)
    }
  }, [context, onClose])

  React.useEffect(() => {
    if (mode) inputRef.current?.focus()
  }, [mode])

  if (!context) return null

  const activeContext = context
  const editable = editor.isEditable
  const style = {
    left: clamp(activeContext.clientX, 8, window.innerWidth - 272),
    top: clamp(activeContext.clientY, 8, window.innerHeight - 260),
  }

  function replaceToken(next: string) {
    const { state, view } = editor
    if (
      activeContext.from < 0 ||
      activeContext.to < activeContext.from ||
      activeContext.to > state.doc.content.size
    ) {
      onClose()
      return
    }
    view.dispatch(state.tr.insertText(next, activeContext.from, activeContext.to))
    view.focus()
    onClose()
  }

  function openEditor(nextMode: Exclude<EditMode, null>) {
    setMode(nextMode)
    setDraft(nextMode === "target" ? activeContext.target : activeContext.label)
  }

  function saveEdit() {
    const value = draft.trim()
    if (!value) return
    if (mode === "target") {
      const label = activeContext.hasAlias ? activeContext.label : value
      replaceToken(`[[${value}${activeContext.hasAlias ? `|${label}` : ""}]]`)
      return
    }
    const target = activeContext.target
    replaceToken(`[[${target}|${value}]]`)
  }

  const label = (
    <MenuLabel
      className="truncate pr-8 text-xs font-normal text-fg-muted"
      title={activeContext.target}
    >
      {activeContext.target}
    </MenuLabel>
  )

  return createPortal(
    <div
      ref={menuRef}
      className="amby-wikilink-menu"
      style={style}
      onMouseDown={(event) => event.stopPropagation()}
    >
      {mode && (
        <div className={cn(menuSurfaceClassName, "rounded-lg p-1.5")}>
          {label}
          <form
            className="amby-wikilink-menu-edit"
            onSubmit={(event) => {
              event.preventDefault()
              saveEdit()
            }}
          >
            <label htmlFor={inputId}>
              {mode === "target" ? t("wikiLinkMenu.file") : t("wikiLinkMenu.name")}
            </label>
            <input
              id={inputId}
              ref={inputRef}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
            />
            <div className="amby-wikilink-menu-edit-actions">
              <Button type="button" size={null} variant="ghost" onClick={() => setMode(null)}>
                {t("wikiLinkMenu.cancel")}
              </Button>
              <Button type="submit" size={null}>
                {t("wikiLinkMenu.save")}
              </Button>
            </div>
          </form>
          <Button
            type="button"
            size={null}
            variant="toolbar"
            className="absolute top-1.5 right-1.5 size-5"
            onClick={onClose}
            aria-label={t("wikiLinkMenu.close")}
          >
            <X className="size-3.5" />
          </Button>
        </div>
      )}
      <MenuSurface
        hidden={mode !== null}
        aria-label={t("wikiLinkMenu.actions")}
        className="rounded-lg p-1.5"
        onEscape={onClose}
      >
        {label}
        <MenuItem onClick={() => onNavigate(activeContext.raw)}>
          <ExternalLink />
          {t("wikiLinkMenu.open")}
        </MenuItem>
        {editable && (
          <>
            <MenuItem onClick={() => openEditor("target")}>
              <FilePenLine />
              {t("wikiLinkMenu.changeFile")}
            </MenuItem>
            <MenuItem onClick={() => openEditor("label")}>
              <Pencil />
              {t("wikiLinkMenu.rename")}
            </MenuItem>
            {activeContext.hasAlias && (
              <MenuItem onClick={() => replaceToken(`[[${activeContext.raw.split("|")[0]}]]`)}>
                <RotateCcw />
                {t("wikiLinkMenu.resetName")}
              </MenuItem>
            )}
            <MenuItem variant="destructive" onClick={() => replaceToken(activeContext.label)}>
              <Link2Off />
              {t("wikiLinkMenu.removeLink")}
            </MenuItem>
          </>
        )}
        <MenuItem
          className="absolute top-1.5 right-1.5 size-5 justify-center p-0"
          onClick={onClose}
          aria-label={t("wikiLinkMenu.close")}
        >
          <X className="size-3.5" />
        </MenuItem>
      </MenuSurface>
    </div>,
    document.body,
  )
}
