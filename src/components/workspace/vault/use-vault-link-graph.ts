import * as React from "react"
import { isTauri, readFile, getLinkGraph } from "@/lib/storage"
import { trackBackgroundLoad } from "@/lib/notices/use-background-loads-store"
import { afterOpenNote } from "../after-open-note"
import { useDocStore } from "../use-doc-store"
import { flattenFileItems } from "../workspace-tree-utils"
import { buildLinkGraph } from "../wiki-links"
import { useLinkGraphStore } from "../use-link-graph-store"
import type { TreeItem } from "../sidebar-tree"

/** Keeps the link graph store up to date while a view shows it. */
export function useVaultLinkGraph(vault: string | null, treeItems: TreeItem[]) {
  // re-render the workspace. It is read only while a view needs it (SHELL-02).
  const linkGraphNeeded = useLinkGraphStore((state) => state.consumers > 0)
  // Bumped by the graph's Refresh button to read the links again without a tree change.
  const [linkGraphRequest, setLinkGraphRequest] = React.useState(0)
  const refreshLinkGraph = React.useCallback(() => setLinkGraphRequest((n) => n + 1), [])

  // Link graph: a tree or vault change only marks it stale; it is read again while a view shows it.
  React.useEffect(() => {
    useLinkGraphStore.getState().markStale()
  }, [treeItems, vault, linkGraphRequest])

  React.useEffect(() => {
    if (!vault) {
      useLinkGraphStore.getState().reset()
      return
    }
    if (!linkGraphNeeded) return
    let cancelled = false
    const firstRead = useLinkGraphStore.getState().graph.nodes.length === 0
    const read = async () => {
      if (!useLinkGraphStore.getState().stale) return
      if (isTauri()) {
        try {
          const reading = getLinkGraph(vault)
          const graph = await (firstRead ? trackBackgroundLoad("links", reading) : reading)
          if (!cancelled) useLinkGraphStore.getState().setGraph(graph)
        } catch {
          /* index may be rebuilding */
        }
        return
      }
      const files = flattenFileItems(treeItems)
      const contents: Record<string, string> = {}
      await Promise.allSettled(
        files.map(async (file) => {
          contents[file.id] =
            useDocStore.getState().openDocs[file.id]?.content ?? (await readFile(file.id))
        }),
      )
      if (!cancelled)
        useLinkGraphStore.getState().setGraph(buildLinkGraph(treeItems, contents, vault))
    }
    const timer = firstRead ? undefined : setTimeout(() => void read(), 150)
    const cancelWait = firstRead ? afterOpenNote(() => void read()) : undefined
    return () => {
      cancelled = true
      clearTimeout(timer)
      cancelWait?.()
    }
    // openDocs intentionally excluded: web-mode already reads via openDocsRef; Tauri-mode
    // fetches from SQLite and doesn't need openDocs at all. Removing it prevents this effect
    // from re-running on every keystroke.
  }, [treeItems, vault, linkGraphRequest, linkGraphNeeded])

  return { refreshLinkGraph }
}
