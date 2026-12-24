// A dialog that opens by itself arrives while the person is typing. Focus alone does not keep their
// keys away from the note: a WebKit web view inserts typed text at the DOM selection, and the
// selection can stay in an editor behind the dialog. So the selection is dropped, and keys and text
// aimed at anything editable outside every dialog are refused until the dialog is gone.

const EDITABLE = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])'
const EVENTS = ["keydown", "keypress", "beforeinput", "paste", "cut", "drop"] as const

function refuseOutsideDialogs(event: Event) {
  // Tab and Escape stay: they lead into the dialog and close it. Shortcuts of the app stay too.
  if (event instanceof KeyboardEvent) {
    if (event.key === "Tab" || event.key === "Escape" || event.metaKey || event.ctrlKey) return
  }
  const target = event.target
  if (!(target instanceof Element) || !target.closest(EDITABLE)) return
  if (target.closest('[role="dialog"], [role="alertdialog"]')) return
  event.preventDefault()
  event.stopPropagation()
}

/** Holds back the person's typing from what is behind a dialog. Returns the function that lets go. */
export function holdInputOutsideDialogs(): () => void {
  window.getSelection()?.removeAllRanges()
  for (const name of EVENTS) document.addEventListener(name, refuseOutsideDialogs, true)
  return () => {
    for (const name of EVENTS) document.removeEventListener(name, refuseOutsideDialogs, true)
  }
}
