// What differs between the systems the suite runs on. Specs take it from here and never
// name a system or its keys themselves; `platform-guard.test.ts` refuses that.

/** The Playwright process and the page run on the same machine, so Node's answer is enough. */
export const HOST_IS_MAC = process.platform === "darwin"
export const HOST_IS_WINDOWS = process.platform === "win32"

/**
 * Caret keys. macOS moves by line and document with Cmd and the arrows (WebKit ignores Home
 * in a contenteditable there); Windows and Linux use Home and End.
 *
 * App shortcuts need no entry: write them as `ControlOrMeta+K`, which is Cmd on macOS and
 * Ctrl elsewhere, the same as `Mod` in the app.
 */
export const caretKeys = HOST_IS_MAC
  ? {
      lineStart: "Meta+ArrowLeft",
      lineEnd: "Meta+ArrowRight",
      selectToLineEnd: "Shift+Meta+ArrowRight",
      documentEnd: "Meta+ArrowDown",
    }
  : {
      lineStart: "Home",
      lineEnd: "End",
      selectToLineEnd: "Shift+End",
      documentEnd: "Control+End",
    }

/** Folds the section the caret is in: CodeMirror's keys, used in Live too. */
export const foldKey = HOST_IS_MAC ? "Meta+Alt+BracketLeft" : "Control+Shift+BracketLeft"
export const unfoldKey = HOST_IS_MAC ? "Meta+Alt+BracketRight" : "Control+Shift+BracketRight"

/** Source: deletes to the end of the line on a Mac and the whole line elsewhere. */
export const deleteLineKey = HOST_IS_MAC ? "Control+k" : "Control+Shift+k"
