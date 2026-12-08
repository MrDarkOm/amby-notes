"use client"

import * as React from "react"
import { SmilePlus } from "lucide-react"
import { useTranslation } from "react-i18next"
import { motion } from "motion/react"

import { motionTransitions } from "@/lib/motion-config"
import { IconValue } from "../icon-value"
import { KNOWN_ICONS } from "../tree/tree-types"
import { renameFailureText, type RenameOutcome } from "../file-actions/rename-outcome"
import { RenameHint } from "../notices/rename-hint"
import { EmojiPickerPanel } from "../tiptap/EmojiPickerPanel"
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover"
import { CLOSE_BLOCK_MENUS_EVENT, CLOSE_EDITOR_MENUS_EVENT } from "../tiptap/floating-menu-events"
import { isEnterKey } from "@/lib/keyboard"

export interface DocumentTitleProps {
  title: string
  fileIcon?: string
  editingTitle: boolean
  onEditingTitleChange: (editing: boolean) => void
  /** Resolves with how the rename ended; a refused name keeps the field open with the reason under it. */
  onRenameTitle?: (newName: string) => Promise<RenameOutcome | void> | void
  onFileIconChange?: (icon: string) => void
  onSubmit?: () => void
  /** Controls at the end of the title row (the note pages switch). */
  trailing?: React.ReactNode
}

export function DocumentTitle({
  title,
  fileIcon,
  editingTitle,
  onEditingTitleChange,
  onRenameTitle,
  onFileIconChange,
  onSubmit,
  trailing,
}: DocumentTitleProps) {
  const { t } = useTranslation()
  const [titleValue, setTitleValue] = React.useState(title)
  const [emojiPickerOpen, setEmojiPickerOpen] = React.useState(false)
  const titleInputRef = React.useRef<HTMLTextAreaElement>(null)
  const emojiSlotRef = React.useRef<HTMLDivElement>(null)
  const renamingRef = React.useRef(false)
  // The name just taken: leaving the field after Enter must not hand it over a second time.
  const settledRef = React.useRef<string | null>(null)
  const [refused, setRefused] = React.useState<{ name: string; text: string } | null>(null)

  React.useEffect(() => {
    setTitleValue(title)
  }, [title])

  React.useEffect(() => {
    if (editingTitle) titleInputRef.current?.focus()
  }, [editingTitle])

  React.useLayoutEffect(() => {
    const field = titleInputRef.current
    if (!field) return
    const fit = () => {
      field.style.height = "0px"
      field.style.height = `${Math.max(field.scrollHeight, 32)}px`
    }
    fit()
    // The width changes with the pane and with controls beside the title (note pages switch).
    if (typeof ResizeObserver === "undefined") return
    let width = field.clientWidth
    let settle = 0
    const observer = new ResizeObserver(() => {
      if (field.clientWidth === width) return
      width = field.clientWidth
      // Fitting collapses the field and lays the whole note out twice, so it is not done on every
      // frame while a side panel moves the pane's width: a title that no longer fits grows at once
      // (read without collapsing), and the exact fit follows when the width has settled.
      if (field.scrollHeight > field.clientHeight) {
        field.style.height = `${Math.max(field.scrollHeight, 32)}px`
      }
      window.clearTimeout(settle)
      settle = window.setTimeout(fit, 120)
    })
    observer.observe(field)
    return () => {
      observer.disconnect()
      window.clearTimeout(settle)
    }
  }, [titleValue])

  /**
   * Hand the typed name over and wait for the outcome. `true` when the field may close; `false` when
   * the name was refused, and then the field stays with the typed name and the reason under it.
   */
  async function commitTitleRename(): Promise<boolean> {
    const trimmed = titleValue.trim()
    if (renamingRef.current) return false
    if (trimmed && trimmed === settledRef.current) {
      onEditingTitleChange(false)
      return true
    }
    // Leaving the field with the refused name still in it gives up, instead of asking again.
    if (!trimmed || trimmed === title || trimmed === refused?.name) {
      giveUp()
      return true
    }
    renamingRef.current = true
    try {
      const outcome = await onRenameTitle?.(trimmed)
      const text = renameFailureText(outcome)
      if (text) {
        setRefused({ name: trimmed, text })
        return false
      }
      setRefused(null)
      settledRef.current = trimmed
      onEditingTitleChange(false)
      return true
    } catch {
      // The rename reports its own failure as an outcome; a throw has nothing to show.
      onEditingTitleChange(false)
      return true
    } finally {
      renamingRef.current = false
    }
  }

  function giveUp() {
    setTitleValue(title)
    setRefused(null)
    onEditingTitleChange(false)
  }

  function handleTitleKeyDown(e: React.KeyboardEvent) {
    if (isEnterKey(e)) {
      e.preventDefault()
      void commitTitleRename().then((closed) => {
        if (!closed) return
        titleInputRef.current?.blur()
        onSubmit?.()
      })
    }
    if (e.key === "Escape") giveUp()
  }

  const hintText = refused && titleValue.trim() === refused.name ? refused.text : null

  const hasPageEmoji = Boolean(fileIcon && !KNOWN_ICONS.has(fileIcon))

  return (
    <div className="amby-page-title relative mb-4 flex items-center gap-3">
      <Popover
        open={emojiPickerOpen}
        onOpenChange={(open) => {
          if (!open) setEmojiPickerOpen(false)
        }}
      >
        <PopoverAnchor asChild>
          <div
            ref={emojiSlotRef}
            className={
              // The add button keeps its 4px gap to the title, which is inset by the editor padding.
              hasPageEmoji
                ? "relative shrink-0"
                : "absolute left-[calc(var(--amby-editor-inline-pad)-2.5rem)] top-0"
            }
          >
            {hasPageEmoji ? (
              <motion.button
                type="button"
                className="text-3xl leading-none focus:outline-hidden"
                whileTap={{ scale: 0.96 }}
                transition={motionTransitions.default}
                title={t("docEditor.changeIcon")}
                onClick={() => {
                  if (emojiPickerOpen) {
                    setEmojiPickerOpen(false)
                  } else {
                    window.dispatchEvent(new Event(CLOSE_BLOCK_MENUS_EVENT))
                    window.dispatchEvent(new Event(CLOSE_EDITOR_MENUS_EVENT))
                    setEmojiPickerOpen(true)
                  }
                }}
              >
                <IconValue value={fileIcon} className="size-8 rounded-md text-3xl" />
              </motion.button>
            ) : (
              <motion.button
                type="button"
                className="amby-page-emoji-add flex size-9 items-center justify-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground focus:outline-hidden"
                whileTap={{ scale: 0.96 }}
                transition={motionTransitions.default}
                title={t("docEditor.changeIcon")}
                aria-label={t("docEditor.changeIcon")}
                onClick={() => {
                  if (emojiPickerOpen) {
                    setEmojiPickerOpen(false)
                  } else {
                    window.dispatchEvent(new Event(CLOSE_BLOCK_MENUS_EVENT))
                    window.dispatchEvent(new Event(CLOSE_EDITOR_MENUS_EVENT))
                    setEmojiPickerOpen(true)
                  }
                }}
              >
                <SmilePlus className="size-5" />
              </motion.button>
            )}
          </div>
        </PopoverAnchor>
        {/* A portal: the editor pane no longer clips the picker, and Esc closes it. */}
        <PopoverContent
          align="start"
          side="bottom"
          sideOffset={4}
          collisionPadding={16}
          className="w-auto border-0 bg-transparent p-0 shadow-none"
          onOpenAutoFocus={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => event.preventDefault()}
          onInteractOutside={(event) => {
            if (emojiSlotRef.current?.contains(event.target as Node)) event.preventDefault()
          }}
        >
          <EmojiPickerPanel
            triggerRef={emojiSlotRef}
            onSelect={(emojiData) => {
              onFileIconChange?.(emojiData.native)
              setEmojiPickerOpen(false)
            }}
            onClear={() => {
              onFileIconChange?.("file")
              setEmojiPickerOpen(false)
            }}
            clearLabel={t("tree.resetIcon")}
            onClose={() => setEmojiPickerOpen(false)}
          />
        </PopoverContent>
      </Popover>
      <textarea
        ref={titleInputRef}
        rows={1}
        wrap="soft"
        value={titleValue}
        readOnly={!editingTitle}
        aria-label={title}
        aria-invalid={hintText ? true : undefined}
        aria-describedby={hintText ? "document-title-rename-hint" : undefined}
        onFocus={() => {
          if (!editingTitle) onEditingTitleChange(true)
        }}
        onChange={(e) => {
          settledRef.current = null
          setTitleValue(e.target.value)
        }}
        onBlur={() => void commitTitleRename()}
        onKeyDown={handleTitleKeyDown}
        className="min-h-8 min-w-0 flex-1 cursor-text resize-none overflow-hidden whitespace-pre-wrap wrap-break-word border-0 bg-transparent p-0 text-2xl font-semibold leading-tight tracking-tight text-foreground outline-hidden sm:text-3xl sm:leading-9"
      />
      {hintText && (
        <RenameHint
          id="document-title-rename-hint"
          text={hintText}
          className="absolute left-0 top-full z-10 mt-1 max-w-full"
        />
      )}
      {trailing}
    </div>
  )
}
