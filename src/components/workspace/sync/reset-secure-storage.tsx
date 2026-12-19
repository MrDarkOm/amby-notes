import * as React from "react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { NoticeLine } from "@/components/workspace/notices/notice-line"
import { confirm } from "@/lib/confirm"
import { confirmations } from "@/lib/confirmations"
import { syncErrorMessage } from "@/lib/sync/sync-errors"
import type { SyncPort } from "@/lib/sync/sync-port"

/**
 * Android only. When the Keystore key is permanently broken the sync sign-in and the saved AI keys
 * can be neither read nor replaced, and "Clear app data" would also delete the notes. This empties
 * just those two stores, after a confirmation; notes and files are never touched.
 */
export function ResetSecureStorage({ port, onAttempt }: { port: SyncPort; onAttempt: () => void }) {
  const { t } = useTranslation()
  const [busy, setBusy] = React.useState(false)
  const [done, setDone] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const working = React.useRef(false)

  const reset = async () => {
    if (working.current) return
    working.current = true
    setBusy(true)
    setDone(false)
    setError(null)
    try {
      if (!(await confirm(confirmations.resetSecureStorage()))) return
      try {
        await port.resetSecureStorage()
      } finally {
        // The sync store may have been cleared even when the AI store failed.
        onAttempt()
      }
      setDone(true)
    } catch (caught) {
      setError(syncErrorMessage(caught, t))
    } finally {
      working.current = false
      setBusy(false)
    }
  }

  return (
    <section className="sync-section space-y-2" aria-labelledby="sync-reset-secure-title">
      <h3 id="sync-reset-secure-title" className="sync-section-title">
        {t("sync.resetSecure.title")}
      </h3>
      <p className="text-xs/[inherit] text-fg-muted">{t("sync.resetSecure.hint")}</p>
      {done && (
        <p role="status" className="text-xs/[inherit] text-fg-muted">
          {t("sync.resetSecure.done")}
        </p>
      )}
      {error && <NoticeLine role="alert" text={error} />}
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={busy}
        onClick={() => void reset()}
      >
        {t("sync.resetSecure.button")}
      </Button>
    </section>
  )
}
