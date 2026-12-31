import { useState } from "react"
import { errorType, logger } from "@/lib/logger"
import { androidVaultAccess } from "@/lib/storage"
import { isAndroidShell } from "@/lib/platform"

export function useSavedVaultSelection(onSelect: (folder: string) => void) {
  const [denied, setDenied] = useState(false)
  const [pending, setPending] = useState(false)

  async function select(folder: string) {
    if (pending) return
    setDenied(false)
    if (isAndroidShell() && folder.startsWith("/storage/")) {
      setPending(true)
      try {
        if (!(await androidVaultAccess(true))) {
          setDenied(true)
          return
        }
      } catch (error) {
        logger.warn("vault.pick_failed", { errorType: errorType(error) })
        setDenied(true)
        return
      } finally {
        setPending(false)
      }
    }
    onSelect(folder)
  }
  return { select, denied, pending }
}
