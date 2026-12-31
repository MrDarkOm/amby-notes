import * as React from "react"
import { errorType, logger } from "@/lib/logger"
import { moduleHost } from "@/lib/modules/host"
import { isMobileShell } from "@/lib/platform"
import type { TreeItem } from "@/lib/storage"
import { preloadDatabaseWorkspace } from "./orchestration/lazy-surfaces"
import { preloadSettingsDialog } from "./orchestration/workspace-settings-overlay"

/** The vault settles first: its tree, tabs and the note that was open. */
const START_DELAY_MS = 2000
/** Running a large editor's code blocks the window, so it waits for a pause in the work. */
const QUIET_MS = 1500
const INPUT_EVENTS = ["keydown", "pointerdown", "wheel"] as const

type Heavy = "canvas" | "sketch" | "database"
type Task = Heavy | "settings"

function heavyKinds(items: readonly TreeItem[], found = new Set<Heavy>()): Set<Heavy> {
  for (const item of items) {
    if (item.type === "canvas" || item.type === "sketch" || item.type === "database") {
      found.add(item.type)
    }
    if (item.children) heavyKinds(item.children, found)
    if (item.bundleMembers) heavyKinds(item.bundleMembers, found)
  }
  return found
}

const subscribeEditors = (listener: () => void) => moduleHost.documentEditors.subscribe(listener)

/** True once a module or plugin offers the editor; a plugin may register after the tree is read. */
function useHasEditor(layer: "canvas" | "sketch") {
  return React.useSyncExternalStore(subscribeEditors, () =>
    moduleHost.documentEditors.getComponent(layer),
  )
}

/**
 * Loads the code of the heavy editors the open vault needs and of the settings window, one at a
 * time, while the person is not working, so their first opening does not wait for it.
 */
export function EditorWarmup({ items }: { items: readonly TreeItem[] }) {
  const canvasEditor = useHasEditor("canvas")
  const sketchEditor = useHasEditor("sketch")
  const kinds = React.useMemo(() => heavyKinds(items), [items])
  const canvas = kinds.has("canvas") && canvasEditor !== null
  const sketch = kinds.has("sketch") && sketchEditor !== null
  const database = kinds.has("database")

  React.useEffect(() => {
    if (isMobileShell()) return
    const tasks: [Task, () => Promise<void>][] = []
    if (sketch) tasks.push(["sketch", () => moduleHost.documentEditors.preload("sketch")])
    if (canvas) tasks.push(["canvas", () => moduleHost.documentEditors.preload("canvas")])
    if (database) tasks.push(["database", preloadDatabaseWorkspace])
    tasks.push(["settings", preloadSettingsDialog])

    let cancelled = false
    let timer = 0
    let lastInput = Date.now() - QUIET_MS
    const onInput = () => {
      lastInput = Date.now()
    }
    for (const type of INPUT_EVENTS) window.addEventListener(type, onInput, true)

    const next = async () => {
      if (cancelled) return
      const wait = lastInput + QUIET_MS - Date.now()
      if (wait > 0) {
        timer = window.setTimeout(next, wait)
        return
      }
      const task = tasks.shift()
      if (!task) return
      try {
        await task[1]()
      } catch (error) {
        // Optional: opening the document tries again.
        logger.warn("editor.warmup_failed", { kind: task[0], errorType: errorType(error) })
      }
      if (!cancelled) timer = window.setTimeout(next, QUIET_MS)
    }
    timer = window.setTimeout(next, START_DELAY_MS)

    return () => {
      cancelled = true
      window.clearTimeout(timer)
      for (const type of INPUT_EVENTS) window.removeEventListener(type, onInput, true)
    }
  }, [canvas, sketch, database])

  return null
}
