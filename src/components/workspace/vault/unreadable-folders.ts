import { useAppNoticesStore } from "../notices/use-app-notices-store"

/** Begins the scan's warning about a folder it could not enter (`CLOSED_FOLDER_WARNING` in the core). */
const PREFIX = "closed-folder:"
const NOTICE = "unreadable-folders"
const NAMED = 3

/** Folders of the open vault, relative to it, that the last full scan could not enter. */
let folders: string[] = []

/** Shows the folders a full scan could not enter, or takes the notice away once there are none. */
export function reportUnreadableFolders(warnings: readonly string[] = []) {
  const found = warnings
    .filter((warning) => warning.startsWith(PREFIX))
    .map((warning) => warning.slice(PREFIX.length))
  const same = found.join("\n") === folders.join("\n")
  folders = found
  // The same folders again: a notice the person closed does not come back with every refresh.
  if (same) return
  const { post, dismiss } = useAppNoticesStore.getState()
  if (found.length === 0) return dismiss(NOTICE)
  const names = found.slice(0, NAMED).map((folder) => `«${folder}»`)
  post({
    id: NOTICE,
    level: "warning",
    titleKey: "notices.app.unreadableFolders.title",
    params: { count: found.length, names: names.join(", ") + (found.length > NAMED ? "…" : "") },
    lineKey: "notices.app.unreadableFolders.line",
  })
}

/** Another vault is opened: what the last one reported is not a reason to stay silent. */
export function forgetUnreadableFolders() {
  reportUnreadableFolders()
}

/** Only a full scan can tell that such a folder opened again, so a change in it is not patched. */
export function touchesUnreadableFolder(vault: string, paths: readonly string[]): boolean {
  const root = vault.replace(/\\/g, "/")
  return folders.some((folder) => {
    const closed = `${root}/${folder}`
    return paths.some((path) => {
      const changed = path.replace(/\\/g, "/")
      return `${changed}/`.startsWith(`${closed}/`) || `${closed}/`.startsWith(`${changed}/`)
    })
  })
}
