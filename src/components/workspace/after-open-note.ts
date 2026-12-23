import { useDocStore } from "./use-doc-store"
import { useTabsStore } from "./use-tabs-store"
import { useVaultStore } from "./use-vault-store"

const CHECK_EVERY_MS = 100
/** Lets changes that come together settle, when there was nothing to wait for. */
const SETTLE_MS = 150
/** The window is quiet after so many checks in a row that came on time: the note is drawn. */
const QUIET_CHECKS = 5
const LATE_MS = 40
/** A note that does not load, or a window that stays busy, holds the rest no longer than this. */
const LONGEST_WAIT_MS = 5000

/** True from the opening of a vault until the window was quiet, whoever asks and however often. */
let settling = false
useVaultStore.subscribe((state) => {
  if (state.switching) settling = true
})

function noteIsPending(): boolean {
  const { tabs, activeTabKey } = useTabsStore.getState()
  const active = tabs.find((tab) => tab.key === activeTabKey)
  return active?.kind === "document" && !useDocStore.getState().openDocs[active.fileId]
}

/**
 * Runs `work` when the vault is open, the note of the active tab is loaded and the window has become
 * quiet: what the note does not need must not take the window from it. Returns a cancel function.
 */
export function afterOpenNote(work: () => void): () => void {
  let timer: ReturnType<typeof setTimeout>
  let openSince: number | null = null
  let quiet = 0
  let due = 0
  const checkLater = () => {
    due = Date.now() + CHECK_EVERY_MS
    timer = setTimeout(check, CHECK_EVERY_MS)
  }
  const check = () => {
    const now = Date.now()
    if (useVaultStore.getState().switching) return checkLater()
    openSince ??= now
    quiet = noteIsPending() || now - due > LATE_MS ? 0 : quiet + 1
    if (quiet < QUIET_CHECKS && now - openSince < LONGEST_WAIT_MS) return checkLater()
    settling = false
    work()
  }
  settling ||= noteIsPending()
  if (settling) checkLater()
  else timer = setTimeout(work, SETTLE_MS)
  return () => clearTimeout(timer)
}
