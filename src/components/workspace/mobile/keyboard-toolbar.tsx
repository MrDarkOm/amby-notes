import * as React from "react"
import { useTranslation } from "react-i18next"
import { motion, useReducedMotion } from "motion/react"
import type { Editor } from "@tiptap/react"
import {
  Bold,
  Heading2,
  ImagePlus,
  KeyboardOff,
  Link2,
  List,
  ListIndentIncrease,
  ListTodo,
  Redo2,
  Undo2,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { mobileTransition } from "@/lib/motion-config"
import { INLINE_INSERT_ITEMS } from "../tiptap/block-insert-items"
import { getAssetContext } from "../tiptap/asset-resolver"
import { markEditorUserIntent } from "../tiptap/editor-user-intent"
import { canEditImageFiles } from "../tiptap/image-commands"
import { indentSelection } from "../tiptap/indent-shortcut"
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

function insertPhoto(editor: Editor) {
  const context = getAssetContext(editor)
  const item = INLINE_INSERT_ITEMS.find((entry) => entry.id === "image-local")
  if (!item) return
  markEditorUserIntent(editor)
  void item.inline(editor, { vaultPath: context?.vaultPath, notePath: context?.notePath })
}

interface ToolButton {
  id: string
  label: string
  icon: React.ReactNode
  active?: boolean
  disabled?: boolean
  onRun: () => void
}

/**
 * The keyboard formatting strip, shown instead of the bottom islands while the keyboard is up.
 * Buttons never take the focus away from the text (the compatibility mousedown is cancelled; cancelling
 * pointerdown would also cancel the click in WebKit), so the keyboard stays open. Link and "/" type their trigger so the editor's own suggestion lists open.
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

  const typed = (command: () => boolean) => () => {
    markEditorUserIntent(editor)
    command()
  }
  const byId: Record<KeyboardToolId, ToolButton> = {
    undo: {
      id: "undo",
      label: t("mobile.navigation.undo"),
      icon: <Undo2 className="size-4" />,
      disabled: !canUndo || !undo,
      onRun: () => undo?.(),
    },
    bold: {
      id: "bold",
      label: t("mobile.keyboard.bold"),
      icon: <Bold className="size-4" />,
      active: editor.isActive("bold"),
      onRun: typed(() => editor.chain().focus().toggleBold().run()),
    },
    "bullet-list": {
      id: "bullet-list",
      label: t("mobile.keyboard.bulletList"),
      icon: <List className="size-4" />,
      active: editor.isActive("bulletList"),
      onRun: typed(() => editor.chain().focus().toggleBulletList().run()),
    },
    "task-list": {
      id: "task-list",
      label: t("mobile.keyboard.taskList"),
      icon: <ListTodo className="size-4" />,
      active: editor.isActive("taskList"),
      onRun: typed(() => editor.chain().focus().toggleTaskList().run()),
    },
    link: {
      id: "link",
      label: t("mobile.keyboard.link"),
      icon: <Link2 className="size-4" />,
      onRun: typed(() => editor.chain().focus().insertContent("[[").run()),
    },
    photo: {
      id: "photo",
      label: t("mobile.keyboard.photo"),
      icon: <ImagePlus className="size-4" />,
      disabled: !canEditImageFiles(editor),
      onRun: () => insertPhoto(editor),
    },
    heading: {
      id: "heading",
      label: t("mobile.keyboard.heading"),
      icon: <Heading2 className="size-4" />,
      active: editor.isActive("heading"),
      onRun: typed(() => editor.chain().focus().toggleHeading({ level: 2 }).run()),
    },
    slash: {
      id: "slash",
      label: t("mobile.keyboard.insertBlock"),
      icon: <strong className="text-base leading-none font-semibold">/</strong>,
      onRun: typed(() => editor.chain().focus().insertContent("/").run()),
    },
    indent: {
      id: "indent",
      label: t("mobile.keyboard.indent"),
      icon: <ListIndentIncrease className="size-4" />,
      onRun: typed(() => {
        editor.commands.focus()
        return indentSelection(editor)
      }),
    },
    redo: {
      id: "redo",
      label: t("mobile.navigation.redo"),
      icon: <Redo2 className="size-4" />,
      disabled: !canRedo || !redo,
      onRun: () => redo?.(),
    },
  }
  const buttons: ToolButton[] = toolConfig
    .filter((item) => item.enabled)
    .map((item) => byId[item.id])

  const keepFocus = (event: React.SyntheticEvent) => event.preventDefault()
  const render = (b: ToolButton) => (
    <Button
      key={b.id}
      type="button"
      variant="ghost"
      size="icon"
      className="amby-mobile-kb-btn"
      data-keyboard-action={b.id}
      aria-label={b.label}
      aria-pressed={b.active === undefined ? undefined : b.active}
      disabled={b.disabled}
      onMouseDown={keepFocus}
      onClick={b.onRun}
    >
      {b.icon}
    </Button>
  )

  return (
    <motion.div
      className="amby-mobile-kb-toolbar z-sticky"
      data-keyboard-toolbar=""
      role="toolbar"
      aria-label={t("mobile.keyboard.label")}
      initial={reducedMotion ? { opacity: 0 } : { y: "100%", opacity: 0 }}
      animate={reducedMotion ? { opacity: 1 } : { y: 0, opacity: 1 }}
      transition={mobileTransition("std", reducedMotion)}
    >
      <div className="amby-mobile-kb-scroll" data-keyboard-scroll="" data-hscroll="">
        {buttons.map(render)}
      </div>
      <div className="amby-mobile-kb-pin" data-keyboard-pin="">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="amby-mobile-kb-btn"
          data-keyboard-action="hide"
          aria-label={t("mobile.keyboard.hide")}
          onMouseDown={keepFocus}
          onClick={() => editor.commands.blur()}
        >
          <KeyboardOff className="size-4" />
        </Button>
      </div>
    </motion.div>
  )
}
