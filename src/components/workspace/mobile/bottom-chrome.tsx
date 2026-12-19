import { BottomIslands, type BottomIslandsProps } from "./bottom-islands"
import { useMobileKeyboardStore, selectKeyboardOpen } from "./keyboard-store"
import { KeyboardToolbar } from "./keyboard-toolbar"

/** The bottom islands, or the formatting toolbar in their place while the keyboard is open. */
export function BottomIslandsOrKeyboard(props: BottomIslandsProps) {
  const open = useMobileKeyboardStore(selectKeyboardOpen)
  const editor = useMobileKeyboardStore((s) => s.editor)
  if (open && editor) return <KeyboardToolbar editor={editor} />
  return <BottomIslands {...props} />
}
