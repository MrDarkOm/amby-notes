import type { ViewBlock } from "../tiptap/view-block"

/** State owned by a tab across view eviction. Keep editor views and extension instances out of it. */
export type EditorViewSnapshot =
  | {
      kind: "live"
      anchor: number
      head: number
      /** The block the caret was in, for a note that changed since (`stale`). */
      block?: ViewBlock
      /** The note is not the one the positions were taken in: use `block`, not the positions. */
      stale?: boolean
    }
  | { kind: "source"; value: string; anchor: number; head: number; history: unknown }

export interface EditorViewSession {
  saved?: EditorViewSnapshot
  mounted?: {
    /** Use the lifecycle serializer. Return false while an input composition is still active. */
    flush(): boolean
    capture(): EditorViewSnapshot
  }
}
