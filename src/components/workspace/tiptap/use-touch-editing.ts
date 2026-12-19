import * as React from "react"
import { redoDepth, undoDepth } from "@tiptap/pm/history"
import type { Editor } from "@tiptap/react"
import { useMobileKeyboardStore } from "../mobile/keyboard-store"

/** A press that moves farther than this is a scroll, not a tap. */
export const TAP_SLOP = 8

function scrollParent(node: HTMLElement | null): HTMLElement | null {
  for (let el = node?.parentElement ?? null; el; el = el.parentElement) {
    const overflow = getComputedStyle(el).overflowY
    if ((overflow === "auto" || overflow === "scroll") && el.scrollHeight > el.clientHeight)
      return el
  }
  return null
}

/**
 * Touch only: a drag that scrolls the page must not put the caret in the text. When the pointer moved
 * more than {@link TAP_SLOP} or the scroller moved between press and release, the compatibility mouse
 * events that follow (they focus the editor) are cancelled.
 */
export function useTapScrollGuard(
  wrapperRef: React.RefObject<HTMLElement | null>,
  enabled: boolean,
) {
  React.useEffect(() => {
    const wrapper = wrapperRef.current
    if (!enabled || !wrapper) return
    let press: { x: number; y: number; scroller: HTMLElement | null; top: number } | null = null
    let scrolled = false
    const onDown = (event: PointerEvent) => {
      const scroller = scrollParent(wrapper)
      press = { x: event.clientX, y: event.clientY, scroller, top: scroller?.scrollTop ?? 0 }
      scrolled = false
    }
    const judge = (event: PointerEvent) => {
      if (!press) return
      const moved = Math.hypot(event.clientX - press.x, event.clientY - press.y) > TAP_SLOP
      scrolled ||= moved || (press.scroller ? press.scroller.scrollTop !== press.top : false)
    }
    const onMove = (event: PointerEvent) => {
      if (!scrolled) judge(event)
    }
    const onUp = (event: PointerEvent) => {
      judge(event)
      press = null
    }
    const cancel = (event: Event) => {
      if (!scrolled) return
      event.preventDefault()
      event.stopPropagation()
    }
    const onClick = (event: Event) => {
      cancel(event)
      scrolled = false
    }
    wrapper.addEventListener("pointerdown", onDown, true)
    wrapper.addEventListener("pointermove", onMove, true)
    wrapper.addEventListener("pointerup", onUp, true)
    wrapper.addEventListener("mousedown", cancel, true)
    wrapper.addEventListener("mouseup", cancel, true)
    wrapper.addEventListener("click", onClick, true)
    return () => {
      wrapper.removeEventListener("pointerdown", onDown, true)
      wrapper.removeEventListener("pointermove", onMove, true)
      wrapper.removeEventListener("pointerup", onUp, true)
      wrapper.removeEventListener("mousedown", cancel, true)
      wrapper.removeEventListener("mouseup", cancel, true)
      wrapper.removeEventListener("click", onClick, true)
    }
  }, [wrapperRef, enabled])
}

/**
 * Touch only: the IME shrinks the window (and the visual viewport), so bring the caret back above
 * the keyboard toolbar. Also runs when the toolbar replaces the islands, as the margin it needs appears.
 */
export function useCaretAboveKeyboard(editor: Editor | null, enabled: boolean) {
  React.useEffect(() => {
    if (!enabled || !editor) return
    let frame = 0
    const reveal = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        if (editor.isDestroyed || !editor.isFocused) return
        editor.view.dispatch(editor.state.tr.scrollIntoView())
      })
    }
    const viewport = window.visualViewport
    window.addEventListener("resize", reveal)
    viewport?.addEventListener("resize", reveal)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener("resize", reveal)
      viewport?.removeEventListener("resize", reveal)
    }
  }, [editor, enabled])
}

/**
 * Touch only: registers the editor with the shell while it has the focus, so the keyboard toolbar
 * knows which editor to drive. Only a focused editor can own the keyboard.
 */
export function useKeyboardEditorBinding(editor: Editor | null, enabled: boolean) {
  React.useEffect(() => {
    if (!enabled || !editor) return
    const store = useMobileKeyboardStore.getState
    const onFocus = () => store().setEditor(editor)
    const onBlur = () => {
      if (store().editor === editor) store().setEditor(null)
    }
    editor.on("focus", onFocus)
    editor.on("blur", onBlur)
    if (!editor.isDestroyed && editor.isFocused) onFocus()
    return () => {
      editor.off("focus", onFocus)
      editor.off("blur", onBlur)
      onBlur()
    }
  }, [editor, enabled])
}

/** Touch only: reports whether undo and redo are available, on every transaction. */
export function useHistoryReport(
  editor: Editor | null,
  onChange: ((state: { canUndo: boolean; canRedo: boolean }) => void) | undefined,
) {
  const callback = React.useRef(onChange)
  callback.current = onChange
  const enabled = Boolean(onChange)
  React.useEffect(() => {
    if (!enabled || !editor) return
    const report = () => {
      if (editor.isDestroyed) return
      callback.current?.({
        canUndo: undoDepth(editor.state) > 0,
        canRedo: redoDepth(editor.state) > 0,
      })
    }
    report()
    editor.on("transaction", report)
    return () => {
      editor.off("transaction", report)
    }
  }, [editor, enabled])
}
