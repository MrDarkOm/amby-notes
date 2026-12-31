"use client"

import * as React from "react"
import { isTauri, openNativeNoteWindow } from "@/lib/storage"
import { findTreeItem } from "../workspace-tree-utils"
import type { TreeItem } from "../sidebar-tree"

export function useNoteWindows(treeItems: TreeItem[]) {
  const handleOpenInNewWindow = React.useCallback(
    (fileId: string) => {
      const item = findTreeItem(treeItems, fileId)
      if (!item || item.type !== "file") return
      const url = `/?ambyFile=${encodeURIComponent(fileId)}`
      if (!isTauri()) {
        window.open(url, "_blank", "noopener,noreferrer")
        return
      }
      void openNativeNoteWindow(fileId, item.name).catch((error) =>
        console.error("Failed to open note window:", error),
      )
    },
    [treeItems],
  )

  return {
    handleOpenInNewWindow,
  }
}
