import * as React from "react"
import { useTranslation } from "react-i18next"
import { motion, useReducedMotion } from "motion/react"
import type { Editor } from "@tiptap/react"
import { CaseSensitive, Command, Link2, Paperclip, Redo2, TextSelect, Undo2, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { mobileTransition } from "@/lib/motion-config"
import { markEditorUserIntent } from "../tiptap/editor-user-intent"
import { canEditImageFiles } from "../tiptap/image-commands"
import { insertItem, revealCaret } from "./keyboard-commands"
import { FormatPanel, GamepadPanel } from "./keyboard-panels"
import { useMobileKeyboardStore, type KeyboardPanel } from "./keyboard-store"
import { useMobileChromeStore } from "./mobile-chrome-store"
import { useKeyboardToolbarConfig, type KeyboardToolId } from "./keyboard-toolbar-config"

/** Re-renders on every transaction and selection change so active states follow the caret. */
function useEditorTick(editor: Editor) {
  const [, setTick] = React.useState(0)
  React.useEffect(() => {
    const bump = () => setTick((n) => n + 1)
    editor.on("transaction", bump)
    editor.on("selectionUpdate", bump)
    return () => {
      editor.off("transaction", bump)
      editor.off("selectionUpdate", bump)
    }
  }, [editor])
}

interface ToolButton {
  id: KeyboardToolId
  label: string
  icon: React.ReactNode
  active?: boolean
  disabled?: boolean
  onRun: () => void
}

const PANELS = ["format", "gamepad"] as const
const SWIPE_MIN = 48

/**
 * Show one of our panels where the keyboard was, or bring the keyboard back. The system keyboard
 * reads `inputmode` when focus arrives, so the text is blurred and focused again.
 */
function switchPanel(editor: Editor, panel: KeyboardPanel) {
  const dom = editor.view.dom
  const { setEditor, setPanel, panel: current } = useMobileKeyboardStore.getState()
  if (panel === "typing") dom.removeAttribute("inputmode")
  else dom.setAttribute("inputmode", "none")
  if (panel === "typing" || !current) {
    dom.blur()
    dom.focus({ preventScroll: true })
  }
  setEditor(editor)
  setPanel(panel)
  revealCaret(editor)
}

/**
 * The strip above the keyboard, shown instead of the bottom islands while it is up, and the two
 * panels that can stand in the keyboard's place: formatting ("Aa") and the caret pad. Buttons never
 * take the focus away from the text (the compatibility mousedown is cancelled; cancelling
 * pointerdown would also cancel the click in WebKit). Link and commands type their trigger so the
 * editor's own suggestion lists open.
 */
export function KeyboardToolbar({ editor }: { editor: Editor }) {
  const { t } = useTranslation()
  const reducedMotion = useReducedMotion()
  useEditorTick(editor)
  const canUndo = useMobileChromeStore((s) => s.canUndo)
  const canRedo = useMobileChromeStore((s) => s.canRedo)
  const undo = useMobileChromeStore((s) => s.undo)
  const redo = useMobileChromeStore((s) => s.redo)
  const toolConfig = useKeyboardToolbarConfig((s) => s.tools)
  const stored = useMobileKeyboardStore((s) => s.panel)
  const panel = stored === "typing" ? null : stored
  const swipeFrom = React.useRef<number | null>(null)

  // Leaving the toolbar gives the text its keyboard back.
  React.useEffect(
    () => () => {
      if (!editor.isDestroyed) editor.view.dom.removeAttribute("inputmode")
    },
    [editor],
  )

  const typed = (text: string) => () => {
    markEditorUserIntent(editor)
    editor.chain().focus().insertContent(text).run()
    if (panel) switchPanel(editor, "typing")
  }
  const panelButton = (
    id: (typeof PANELS)[number],
    label: string,
    icon: React.ReactNode,
  ): ToolButton => ({
    id,
    label,
    icon,
    active: panel === id,
    onRun: () => switchPanel(editor, panel === id ? "typing" : id),
  })
  const byId: Record<KeyboardToolId, ToolButton> = {
    attach: {
      id: "attach",
      label: t("mobile.keyboard.photo"),
      icon: <Paperclip />,
      disabled: !canEditImageFiles(editor),
      onRun: () => insertItem(editor, "image-local"),
    },
    commands: {
      id: "commands",
      label: t("mobile.keyboard.insertBlock"),
      icon: <Command />,
      onRun: typed("/"),
    },
    link: { id: "link", label: t("mobile.keyboard.link"), icon: <Link2 />, onRun: typed("[[") },
    undo: {
      id: "undo",
      label: t("mobile.navigation.undo"),
      icon: <Undo2 />,
      disabled: !canUndo || !undo,
      onRun: () => undo?.(),
    },
    redo: {
      id: "redo",
      label: t("mobile.navigation.redo"),
      icon: <Redo2 />,
      disabled: !canRedo || !redo,
      onRun: () => redo?.(),
    },
    format: panelButton("format", t("mobile.keyboard.formatPanel"), <CaseSensitive />),
    gamepad: panelButton("gamepad", t("mobile.keyboard.padPanel"), <TextSelect />),
  }
  const buttons = toolConfig.filter((item) => item.enabled).map((item) => byId[item.id])
  const keepFocus = (event: React.SyntheticEvent) => event.preventDefault()

  return (
    <motion.div
      className="amby-mobile-kb-toolbar z-sticky"
      data-keyboard-toolbar=""
      initial={reducedMotion ? { opacity: 0 } : { y: "100%", opacity: 0 }}
      animate={reducedMotion ? { opacity: 1 } : { y: 0, opacity: 1 }}
      transition={mobileTransition("std", reducedMotion)}
    >
      <div className="amby-mobile-kb-row" role="toolbar" aria-label={t("mobile.keyboard.label")}>
        <div className="amby-mobile-kb-pill" data-keyboard-scroll="">
          {buttons.map((b) => (
            <Button
              key={b.id}
              type="button"
              variant="custom"
              className="amby-mobile-kb-btn"
              data-keyboard-action={b.id}
              aria-label={b.label}
              aria-pressed={b.active}
              disabled={b.disabled}
              onMouseDown={keepFocus}
              onClick={b.onRun}
            >
              {b.icon}
            </Button>
          ))}
        </div>
        <Button
          type="button"
          variant="custom"
          className="amby-mobile-kb-close"
          data-keyboard-action="hide"
          aria-label={t("mobile.keyboard.hide")}
          onMouseDown={keepFocus}
          onClick={() => {
            editor.view.dom.removeAttribute("inputmode")
            editor.commands.blur()
          }}
        >
          <X />
        </Button>
      </div>
      {panel ? (
        <div
          className="amby-mobile-kb-panel"
          data-keyboard-panel={panel}
          data-hscroll=""
          onTouchStart={(event) => {
            swipeFrom.current = event.touches[0]?.clientX ?? null
          }}
          onTouchEnd={(event) => {
            const from = swipeFrom.current
            const to = event.changedTouches[0]?.clientX
            swipeFrom.current = null
            if (from === null || to === undefined || Math.abs(to - from) < SWIPE_MIN) return
            switchPanel(editor, to < from ? "gamepad" : "format")
          }}
        >
          {panel === "format" ? <FormatPanel editor={editor} /> : <GamepadPanel editor={editor} />}
          <div className="amby-mobile-kb-dots">
            {PANELS.map((id) => (
              <Button
                key={id}
                type="button"
                variant="custom"
                className="amby-mobile-kb-dot"
                aria-label={t(
                  id === "format" ? "mobile.keyboard.formatPanel" : "mobile.keyboard.padPanel",
                )}
                aria-pressed={panel === id}
                onMouseDown={keepFocus}
                onClick={() => switchPanel(editor, id)}
              />
            ))}
          </div>
        </div>
      ) : null}
    </motion.div>
  )
}
