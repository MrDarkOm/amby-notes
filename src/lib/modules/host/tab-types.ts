export type TabKind =
  | "document"
  | "folder"
  | "graph"
  | "canvas"
  | "database"
  | "sketch"
  | "creative"
  | "whatsNew"
  | "web"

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
