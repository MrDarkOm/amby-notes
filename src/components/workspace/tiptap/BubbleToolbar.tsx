"use client"

import { AnchoredPanel } from "@/components/ui/fitted-panel"
import { Button } from "@/components/ui/button"
import { IconButton } from "@/components/ui/icon-button"
import * as React from "react"
import { formatShortcut } from "../keyboard-shortcuts"
import type { Editor } from "@tiptap/react"
import { useTranslation } from "react-i18next"
import { Spinner } from "@/components/ui/primitives"
import {
  Bold,
  CheckSquare,
  Code2,
  Hash,
  Heading,
  Highlighter,
  Italic,
  Link,
  List,
  ListOrdered,
  MessageSquare,
  Palette,
  Pilcrow,
  Puzzle,
  Quote,
  Sparkles,
  Strikethrough,
  Underline,
} from "lucide-react"

import { TextStylePalette } from "../text-style-palette"
import { CALLOUT_DEFAULTS } from "./callout-node"
import { wrapSelectionInCallout } from "./block-insert-items"
import { aiChat, aiErrorMessage } from "@/lib/ai"
import { activeModel, loadSettings, resolveAiConfig } from "../app-config"
import { isEnterKey } from "@/lib/keyboard"
import { usePluginSelectionMenu } from "../plugins/plugin-menus"
import { captureTiptapTarget } from "./insert-target"

type Panel = "heading" | "color" | "list" | "tag" | "link" | "wikilink" | "ai" | "plugins" | null

interface AiAction {
  id: string
  labelKey: string
  /** "replace" overwrites the selection; "after" appends below it. */
  mode: "replace" | "after"
  prompt: (text: string) => string
}

const AI_ACTIONS: AiAction[] = [
  {
    id: "rewrite",
    labelKey: "ai.actions.rewrite",
    mode: "replace",
    prompt: (text) =>
      `Rewrite the text to be clearer and better, preserving its meaning and language. Return only the result:\n\n${text}`,
  },
  {
    id: "shorten",
    labelKey: "ai.actions.shorten",
    mode: "replace",
    prompt: (text) =>
      `Shorten the text, preserving its essence and language. Return only the result:\n\n${text}`,
  },
  {
    id: "continue",
    labelKey: "ai.actions.continue",
    mode: "after",
    prompt: (text) =>
      `Continue the text in the same style and language. Return only the continuation:\n\n${text}`,
  },
  {
    id: "explain",
    labelKey: "ai.actions.explain",
    mode: "after",
    prompt: (text) =>
      `Explain the following fragment in simple terms, in the same language as the fragment. Return only the explanation:\n\n${text}`,
  },
]

interface BubbleToolbarProps {
  editor: Editor
  noteId?: string
  /** The left and right edge of the selection the toolbar belongs to. */
  left: number
  right: number
  top: number
  /** Out of sight with what it belongs to: kept, not shown. */
  hidden?: boolean
  /** The panel the toolbar opens with; Mod-K opens it on the link panel. */
  initialPanel?: "link" | null
}

function ToolbarButton({
  title,
  active,
  children,
  onClick,
}: {
  title: string
  active?: boolean
  children: React.ReactNode
  onClick: () => void
}) {
  return (
    <IconButton
      size="icon-compact"
      type="button"
      label={title}
      className={`flex size-7 items-center justify-center rounded ${
        active ? "bg-surface-hover text-fg" : "text-fg-muted hover:bg-surface-hover hover:text-fg"
      }`}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
    >
      {children}
    </IconButton>
  )
}

const HEADINGS: Array<{
  label: string
  level: 1 | 2 | 3 | 4 | 5 | 6 | null
  Icon?: React.ElementType
}> = [
  { label: "P", level: null, Icon: Pilcrow },
  { label: "H1", level: 1 },
  { label: "H2", level: 2 },
  { label: "H3", level: 3 },
  { label: "H4", level: 4 },
  { label: "H5", level: 5 },
  { label: "H6", level: 6 },
]

export function BubbleToolbar({
  editor,
  noteId,
  left,
  right,
  top,
  hidden = false,
  initialPanel = null,
}: BubbleToolbarProps) {
  const { t } = useTranslation()
  const toolbarRef = React.useRef<HTMLDivElement>(null)
  const [measuredWidth, setMeasuredWidth] = React.useState(480)
  const [panel, setPanel] = React.useState<Panel>(initialPanel)
  // Opened on the link panel (Mod-K): the address of the link under the selection is shown.
  const [inputValue, setInputValue] = React.useState(() =>
    initialPanel === "link" ? String(editor.getAttributes("link").href ?? "") : "",
  )
  const [linkLabel, setLinkLabel] = React.useState("")
  // Track whether selection was empty when the link panel was opened.
  const [linkHasSelection, setLinkHasSelection] = React.useState(
    () => initialPanel === "link" && !editor.state.selection.empty,
  )
  // The selection the link panel was opened for. The address field takes the focus, and
  // the webview may collapse the editor's selection on the way; the link goes here.
  const linkRangeRef = React.useRef(
    initialPanel === "link" && !editor.state.selection.empty
      ? { from: editor.state.selection.from, to: editor.state.selection.to }
      : null,
  )
  const [aiBusy, setAiBusy] = React.useState(false)
  const [aiError, setAiError] = React.useState<string | null>(null)
  const mountedRef = React.useRef(true)
  React.useLayoutEffect(() => {
    if (toolbarRef.current && toolbarRef.current.offsetWidth > 0) {
      setMeasuredWidth(toolbarRef.current.offsetWidth)
    }
  }, [left, right, top, panel])
  React.useEffect(
    () => () => {
      mountedRef.current = false
    },
    [],
  )

  const pluginItems = usePluginSelectionMenu()
  function runPluginItem(item: (typeof pluginItems)[number]) {
    const { from, to } = editor.state.selection
    const target = noteId ? captureTiptapTarget(editor, noteId) : null
    if (!target) return
    closePanel()
    item.run(editor.state.doc.textBetween(from, to, "\n"), target)
  }

  async function runAiAction(action: AiAction) {
    if (aiBusy) return
    const { from, to } = editor.state.selection
    const selected = editor.state.doc.textBetween(from, to, " ").trim()
    if (!selected) return
    setAiBusy(true)
    setAiError(null)
    try {
      const settings = await loadSettings()
      const model = activeModel(settings.ai)
      if (!model) {
        if (mountedRef.current) setAiError(t("ai.noModelShort"))
        return
      }
      const result = (
        await aiChat(resolveAiConfig(model), [{ role: "user", content: action.prompt(selected) }])
      ).trim()
      if (!result) return
      if (action.mode === "after") {
        editor.chain().focus().insertContentAt(to, `\n\n${result}`).run()
      } else {
        editor.chain().focus().insertContentAt({ from, to }, result).run()
      }
      if (mountedRef.current) setPanel(null)
    } catch (e) {
      if (mountedRef.current) {
        setAiError(aiErrorMessage(e))
      }
    } finally {
      if (mountedRef.current) setAiBusy(false)
    }
  }

  function openPanel(next: Exclude<Panel, null>) {
    setInputValue("")
    setLinkLabel("")
    setPanel((prev) => (prev === next ? null : next))
  }

  function closePanel() {
    setPanel(null)
    setInputValue("")
    setLinkLabel("")
  }

  function setHeading(level: 1 | 2 | 3 | 4 | 5 | 6 | null) {
    if (level === null) editor.chain().focus().setParagraph().run()
    else editor.chain().focus().setHeading({ level }).run()
    closePanel()
  }

  function applyTextColor(color: string | null) {
    editor.chain().focus().setAmbyTextStyle({ color }).run()
  }

  function applyBackgroundColor(color: string | null) {
    editor.chain().focus().setAmbyTextStyle({ backgroundColor: color }).run()
  }

  // ── Tag panel ──────────────────────────────────────────────────────────────
  function openTagPanel() {
    if (panel === "tag") {
      closePanel()
      return
    }
    const { from, to } = editor.state.selection
    if (from !== to) {
      // Selection exists: wrap immediately without opening the input panel
      const selected = editor.state.doc.textBetween(from, to, " ").trim()
      const slug = selected.replace(/\s+/g, "-").replace(/[^\p{L}\p{N}_\-/]/gu, "")
      if (slug) {
        editor.chain().focus().insertContentAt({ from, to }, `#${slug} `).run()
        return
      }
    }
    setInputValue("")
    setPanel("tag")
  }

  function applyTag() {
    const tag = inputValue.replace(/^#/, "").trim()
    if (!tag) return
    editor.chain().focus().insertContent(`#${tag} `).run()
  }

  // ── Link panel ─────────────────────────────────────────────────────────────
  function openLinkPanel() {
    if (panel === "link") {
      closePanel()
      return
    }
    const isEmpty = editor.state.selection.empty
    linkRangeRef.current = isEmpty
      ? null
      : { from: editor.state.selection.from, to: editor.state.selection.to }
    setLinkHasSelection(!isEmpty)
    setInputValue("")
    setLinkLabel("")
    setPanel("link")
  }

  function applyLink() {
    const url = inputValue.trim()
    if (!url) return
    if (!linkHasSelection) {
      const label = linkLabel.trim() || url
      editor
        .chain()
        .focus()
        .insertContent({
          type: "text",
          text: label,
          marks: [{ type: "link", attrs: { href: url } }],
        })
        .run()
    } else {
      const range = linkRangeRef.current
      const chain = editor.chain().focus()
      if (range && range.to <= editor.state.doc.content.size) chain.setTextSelection(range)
      chain.extendMarkRange("link").setLink({ href: url }).run()
    }
  }

  // ── Wikilink panel ─────────────────────────────────────────────────────────
  function openWikilinkPanel() {
    if (panel === "wikilink") {
      closePanel()
      return
    }
    const { from, to } = editor.state.selection
    const selected = editor.state.doc.textBetween(from, to, " ").trim()
    if (from !== to && selected) {
      // Selection exists: wrap immediately as [[selected text]]
      editor.chain().focus().insertContentAt({ from, to }, `[[${selected}]]`).run()
      return
    }
    setInputValue(selected)
    setPanel("wikilink")
  }

  function applyWikilink() {
    const target = inputValue.trim()
    if (!target) return
    editor.chain().focus().insertContent(`[[${target}]]`).run()
  }

  // ── Callout ────────────────────────────────────────────────────────────────
  function insertCallout() {
    const { from, to } = editor.state.selection
    if (from !== to) {
      // Selection exists: wrap the selected block(s) in a callout
      wrapSelectionInCallout(editor)
      return
    }
    editor
      .chain()
      .focus()
      .insertContent({
        type: "callout",
        attrs: { calloutType: "NOTE", emoji: CALLOUT_DEFAULTS.NOTE },
        content: [{ type: "paragraph" }],
      })
      .run()
  }

  // Shared input key handler
  function handleInputKey(e: React.KeyboardEvent<HTMLInputElement>, onEnter: () => void) {
    if (isEnterKey(e)) {
      e.preventDefault()
      onEnter()
      closePanel()
    }
    if (e.key === "Escape") closePanel()
  }

  // It starts at the left edge of the selection; where that would run it out of the window or
  // under the icon rail on the right, which lies above it, it ends at the right edge of the
  // selection instead.
  const rail = document.querySelector('[data-activity-bar="right"]')?.getBoundingClientRect()
  const limit = Math.min(window.innerWidth, rail?.width ? rail.left : window.innerWidth) - 8
  const overflows = left + measuredWidth > limit
  const resolvedLeft = Math.max(
    8,
    Math.min(overflows ? right - measuredWidth : left, limit - measuredWidth),
  )

  return (
    <div
      ref={toolbarRef}
      className="amby-floating-menu fixed z-popover flex items-center gap-1 rounded-md border border-line bg-surface-overlay p-1 shadow-4 backdrop-blur-sm"
      style={{ left: resolvedLeft, top, visibility: hidden ? "hidden" : undefined }}
      onMouseDown={(e) => {
        // Prevent editor blur when clicking toolbar buttons; allow it for
        // <input> elements so they can receive focus naturally.
        if (!(e.target instanceof HTMLInputElement)) e.preventDefault()
      }}
    >
      <ToolbarButton
        title={t("editor.heading")}
        active={panel === "heading"}
        onClick={() => openPanel("heading")}
      >
        <Heading className="size-3.5" />
      </ToolbarButton>
      <ToolbarButton
        title={t("editorToolbar.bold")}
        active={editor.isActive("bold")}
        onClick={() => editor.chain().focus().toggleBold().run()}
      >
        <Bold className="size-3.5" />
      </ToolbarButton>
      <ToolbarButton
        title={t("editorToolbar.italic")}
        active={editor.isActive("italic")}
        onClick={() => editor.chain().focus().toggleItalic().run()}
      >
        <Italic className="size-3.5" />
      </ToolbarButton>
      <ToolbarButton
        title={t("editorToolbar.underline")}
        active={editor.isActive("ambyUnderline")}
        onClick={() => editor.chain().focus().toggleAmbyUnderline().run()}
      >
        <Underline className="size-3.5" />
      </ToolbarButton>
      <ToolbarButton
        title={t("editorToolbar.highlight", { shortcut: formatShortcut("Mod+Shift+H") })}
        active={editor.isActive("highlight")}
        onClick={() => editor.chain().focus().toggleMark("highlight").run()}
      >
        <Highlighter className="size-3.5" />
      </ToolbarButton>
      <ToolbarButton
        title={t("editorToolbar.strike")}
        active={editor.isActive("strike")}
        onClick={() => editor.chain().focus().toggleStrike().run()}
      >
        <Strikethrough className="size-3.5" />
      </ToolbarButton>
      <ToolbarButton
        title={t("editorToolbar.code")}
        active={editor.isActive("code")}
        onClick={() => editor.chain().focus().toggleCode().run()}
      >
        <Code2 className="size-3.5" />
      </ToolbarButton>

      <ToolbarButton
        title={t("editorToolbar.list")}
        active={panel === "list"}
        onClick={() => openPanel("list")}
      >
        <List className="size-3.5" />
      </ToolbarButton>
      <ToolbarButton
        title={t("editorToolbar.quote")}
        active={editor.isActive("blockquote")}
        onClick={() => editor.chain().focus().toggleBlockquote().run()}
      >
        <Quote className="size-3.5" />
      </ToolbarButton>
      <ToolbarButton title={t("editorToolbar.callout")} onClick={insertCallout}>
        <MessageSquare className="size-3.5" />
      </ToolbarButton>

      <div className="mx-1 h-5 w-px bg-surface-hover" />

      <ToolbarButton title={t("editor.tag")} active={panel === "tag"} onClick={openTagPanel}>
        <Hash className="size-3.5" />
      </ToolbarButton>
      <ToolbarButton
        title={t("editorToolbar.wikiLink")}
        active={panel === "wikilink"}
        onClick={openWikilinkPanel}
      >
        <span className="text-3xs font-semibold">[[</span>
      </ToolbarButton>
      <ToolbarButton
        title={t("editorToolbar.urlLink", { shortcut: formatShortcut("Mod+K") })}
        active={panel === "link"}
        onClick={openLinkPanel}
      >
        <Link className="size-3.5" />
      </ToolbarButton>

      <div className="mx-1 h-5 w-px bg-surface-hover" />

      <ToolbarButton
        title={t("editor.color")}
        active={panel === "color"}
        onClick={() => openPanel("color")}
      >
        <Palette className="size-3.5" />
      </ToolbarButton>

      <div className="mx-1 h-5 w-px bg-surface-hover" />

      <ToolbarButton
        title={t("editorToolbar.ai")}
        active={panel === "ai"}
        onClick={() => openPanel("ai")}
      >
        <Sparkles className="size-3.5 text-accent" />
      </ToolbarButton>
      {noteId && pluginItems.length > 0 && (
        <ToolbarButton
          title={t("settings.tabs.plugins")}
          active={panel === "plugins"}
          onClick={() => openPanel("plugins")}
        >
          <Puzzle className="size-3.5" />
        </ToolbarButton>
      )}

      {panel && (
        <AnchoredPanel
          gap={6}
          // The buttons of these two are the last ones of the toolbar.
          align={panel === "plugins" || panel === "ai" ? "end" : "start"}
          className="absolute w-max rounded-md border border-line bg-surface-overlay p-1 shadow-4"
        >
          {/* ── Heading picker ─────────────────────────────────────────────── */}
          {panel === "heading" && (
            <div className="grid grid-cols-3 gap-1">
              {HEADINGS.map(({ label, level, Icon }) =>
                Icon ? (
                  <IconButton
                    key={label}
                    size="icon-sm"
                    label={t("blockItems.paragraph.title")}
                    className="min-w-10 rounded text-fg"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setHeading(level)}
                  >
                    <Icon className="size-3.5" />
                  </IconButton>
                ) : (
                  <Button
                    key={label}
                    variant="toolbar"
                    size={null}
                    type="button"
                    className="h-8 min-w-10 rounded px-2 text-xs font-semibold text-fg"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setHeading(level)}
                  >
                    {label}
                  </Button>
                ),
              )}
            </div>
          )}

          {/* ── Color palette ───────────────────────────────────────────────── */}
          {panel === "color" && (
            <TextStylePalette
              onTextColor={(color) => applyTextColor(color)}
              onBackgroundColor={(color) => applyBackgroundColor(color)}
              onClearTextColor={() => applyTextColor(null)}
              onClearBackgroundColor={() => applyBackgroundColor(null)}
            />
          )}

          {/* ── List type picker ────────────────────────────────────────────── */}
          {panel === "list" && (
            <div className="flex items-center gap-1">
              <ToolbarButton
                title={t("editorToolbar.bulletList")}
                onClick={() => {
                  editor.chain().focus().toggleBulletList().run()
                  closePanel()
                }}
              >
                <List className="size-3.5" />
              </ToolbarButton>
              <ToolbarButton
                title={t("editorToolbar.orderedList")}
                onClick={() => {
                  editor.chain().focus().toggleOrderedList().run()
                  closePanel()
                }}
              >
                <ListOrdered className="size-3.5" />
              </ToolbarButton>
              <ToolbarButton
                title={t("editorToolbar.taskList")}
                onClick={() => {
                  editor.chain().focus().toggleTaskList().run()
                  closePanel()
                }}
              >
                <CheckSquare className="size-3.5" />
              </ToolbarButton>
            </div>
          )}

          {/* ── Tag input ───────────────────────────────────────────────────── */}
          {panel === "tag" && (
            <div className="flex items-center gap-1.5 px-1.5 py-1">
              <span className="text-xs text-fg-muted">#</span>
              <input
                autoFocus
                type="text"
                className="w-40 bg-transparent text-sm text-fg outline-hidden placeholder:text-fg-muted"
                placeholder={t("editorToolbar.tagPlaceholder")}
                value={inputValue}
                onChange={(e) => setInputValue(e.target.value)}
                onKeyDown={(e) => handleInputKey(e, applyTag)}
                onMouseDown={
                  (e) => e.stopPropagation() /* let focus transfer; outer guard handles blur */
                }
              />
            </div>
          )}

          {/* ── Link input ──────────────────────────────────────────────────── */}
          {panel === "link" && (
            <div className="flex flex-col gap-1 px-1.5 py-1">
              <div className="flex items-center gap-1.5">
                <span className="w-8 shrink-0 text-3xs text-fg-muted">
                  {t("editorToolbar.url")}
                </span>
                <input
                  autoFocus
                  type="url"
                  className="w-48 bg-transparent text-sm text-fg outline-hidden placeholder:text-fg-muted"
                  placeholder={t("editorToolbar.urlPlaceholder")}
                  value={inputValue}
                  onChange={(e) => setInputValue(e.target.value)}
                  onKeyDown={(e) => handleInputKey(e, applyLink)}
                  onMouseDown={
                    (e) => e.stopPropagation() /* let focus transfer; outer guard handles blur */
                  }
                />
              </div>
              {!linkHasSelection && (
                <div className="flex items-center gap-1.5">
                  <span className="w-8 shrink-0 text-3xs text-fg-muted">
                    {t("editorToolbar.linkText")}
                  </span>
                  <input
                    type="text"
                    className="w-48 bg-transparent text-sm text-fg outline-hidden placeholder:text-fg-muted"
                    placeholder={t("editorToolbar.linkLabel")}
                    value={linkLabel}
                    onChange={(e) => setLinkLabel(e.target.value)}
                    onKeyDown={(e) => handleInputKey(e, applyLink)}
                    onMouseDown={
                      (e) => e.stopPropagation() /* let focus transfer; outer guard handles blur */
                    }
                  />
                </div>
              )}
              <p className="text-3xs text-fg-muted">{t("editorToolbar.linkHint")}</p>
            </div>
          )}

          {/* ── AI actions ──────────────────────────────────────────────────── */}
          {panel === "ai" && (
            <div className="flex w-44 flex-col gap-0.5 p-0.5">
              {AI_ACTIONS.map((action) => (
                <Button
                  variant="toolbar"
                  size={null}
                  key={action.id}
                  type="button"
                  disabled={aiBusy}
                  className="justify-start gap-2 rounded px-2 py-1.5 text-ui text-fg disabled:opacity-50 h-auto min-w-0 shrink text-left whitespace-normal font-normal"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => void runAiAction(action)}
                >
                  <Sparkles className="size-3.5 text-accent" />
                  {t(action.labelKey)}
                </Button>
              ))}
              {aiBusy && (
                <div className="flex items-center gap-2 px-2 py-1.5 text-xs/[inherit] text-fg-muted">
                  <Spinner className="[&_svg]:size-3.5" />
                  {t("ai.generating")}
                </div>
              )}
              {aiError && <div className="px-2 py-1.5 text-2xs text-danger">{aiError}</div>}
            </div>
          )}

          {/* ── Plugin items ────────────────────────────────────────────────── */}
          {panel === "plugins" && (
            <div className="flex max-h-64 w-52 flex-col gap-0.5 overflow-y-auto p-0.5">
              {pluginItems.map((item) => (
                <Button
                  variant="toolbar"
                  size={null}
                  key={item.key}
                  type="button"
                  className="justify-start gap-2 rounded px-2 py-1.5 text-ui text-fg h-auto min-w-0 shrink text-left whitespace-normal font-normal"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => runPluginItem(item)}
                >
                  <span aria-hidden className="size-3.5 shrink-0">
                    <item.icon className="size-3.5 text-fg-muted" />
                  </span>
                  <span className="min-w-0 wrap-anywhere">{item.title}</span>
                </Button>
              ))}
            </div>
          )}

          {/* ── Wikilink input ──────────────────────────────────────────────── */}
          {panel === "wikilink" && (
            <div className="flex items-center gap-1.5 px-1.5 py-1">
              <span className="text-3xs text-fg-muted">[[</span>
              <input
                autoFocus
                type="text"
                className="w-44 bg-transparent text-sm text-fg outline-hidden placeholder:text-fg-muted"
                placeholder={t("editorToolbar.noteName")}
                value={inputValue}
                onChange={(e) => setInputValue(e.target.value)}
                onKeyDown={(e) => handleInputKey(e, applyWikilink)}
                onMouseDown={
                  (e) => e.stopPropagation() /* let focus transfer; outer guard handles blur */
                }
              />
              <span className="text-3xs text-fg-muted">]]</span>
            </div>
          )}
        </AnchoredPanel>
      )}
    </div>
  )
}
