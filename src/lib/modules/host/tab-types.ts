import type { PluginScopedId } from "./plugin-ids"

export type BuiltinTabKind =
  "document" | "folder" | "graph" | "canvas" | "database" | "sketch" | "creative" | "whatsNew"

/** A kind the app knows, or one a plugin registered. */
export type TabKind = BuiltinTabKind | PluginScopedId

export interface Tab {
  key: string
  kind: TabKind
  fileId: string
  title: string
  history: string[]
  historyIndex: number
}

export type TabTarget = Pick<Tab, "fileId" | "title"> & {
  kind: TabKind
}
