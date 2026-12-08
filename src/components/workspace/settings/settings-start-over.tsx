import * as React from "react"
import { useTranslation } from "react-i18next"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { confirmWithCheckboxes } from "@/lib/confirm"
import { confirmations } from "@/lib/confirmations"
import { flushEditingWindowsToDisk } from "@/lib/flush-all-windows"
import { errorType, logger } from "@/lib/logger"
import { MotionSpinner } from "@/lib/motion"
import {
  clearKnownAmbyLocalStorageKeys,
  hasLocalStorageRecoveryDrafts,
} from "@/lib/start-over-storage"
import {
  resolveStartOverPort,
  StartOverRefusalError,
  type StartOverPort,
  type StartOverRefusal,
  type StartOverReport,
} from "@/lib/storage/start-over-port"
import { NoticeLine } from "@/components/workspace/notices/notice-line"
import { Row } from "./settings-common"

async function defaultRelaunch(): Promise<void> {
  const { relaunch } = await import("@tauri-apps/plugin-process")
  await relaunch()
}

type StartOverFeedback =
  | { kind: "refused"; code: StartOverRefusal }
  | { kind: "result"; report: StartOverReport }
  | { kind: "relaunchFailed" }

/**
 * Settings → About → "Start over": removes Amby's local data outside vaults so the app starts
 * like a fresh install. Vault folders, `.amby/` inside vaults, installed modules, and unknown
 * entries are never touched.
 */
export function StartOverSettings({
  port: given,
  flushToDisk = flushEditingWindowsToDisk,
  relaunchApp = defaultRelaunch,
}: {
  port?: StartOverPort
  flushToDisk?: () => Promise<boolean>
  relaunchApp?: () => Promise<void>
}) {
  const { t } = useTranslation()
  const port = React.useMemo(() => given ?? resolveStartOverPort(), [given])
  const [busy, setBusy] = React.useState(false)
  const [feedback, setFeedback] = React.useState<StartOverFeedback | null>(null)

  if (!port.available) return null

  const triggerRelaunch = async () => {
    try {
      await relaunchApp()
    } catch (error) {
      logger.warn("settings.start_over_relaunch_failed", { errorType: errorType(error) })
      setFeedback({ kind: "relaunchFailed" })
    }
  }

  const handleStartOver = async () => {
    const selected = await confirmWithCheckboxes(confirmations.startOver())
    if (!selected) return

    setBusy(true)
    setFeedback(null)
    try {
      if (hasLocalStorageRecoveryDrafts()) {
        setFeedback({ kind: "refused", code: "recoveryDraftExists" })
        return
      }

      let flushed = false
      try {
        flushed = await flushToDisk()
      } catch (error) {
        logger.warn("settings.start_over_flush_failed", { errorType: errorType(error) })
      }
      if (!flushed) {
        setFeedback({ kind: "refused", code: "unsavedChanges" })
        return
      }

      const removeAiConnections = Boolean(selected.aiConnections)
      const report = await port.startOver({
        removeSyncAccount: Boolean(selected.syncAccount),
        removeAiConnections,
        removeAiChatHistory: removeAiConnections && Boolean(selected.aiChatHistory),
        removePreSyncBackups: Boolean(selected.preSyncBackups),
      })

      // An app-data override does not guarantee a separate WebView storage area.
      if (!report.isolatedProfile) clearKnownAmbyLocalStorageKeys()

      if (report.isolatedProfile || report.hadFailures) {
        setFeedback({ kind: "result", report })
        return
      }

      await triggerRelaunch()
    } catch (error) {
      const code: StartOverRefusal = error instanceof StartOverRefusalError ? error.code : "busy"
      setFeedback({ kind: "refused", code })
    } finally {
      setBusy(false)
    }
  }

  let noticeText: string | null = null
  let canRestart = false
  let testProfileResult = false
  const isolatedResult = feedback?.kind === "result" && feedback.report.isolatedProfile
  if (feedback?.kind === "refused") {
    noticeText = t(`settings.about.startOver.refusals.${feedback.code}`)
  } else if (feedback?.kind === "relaunchFailed") {
    noticeText = t("settings.about.startOver.relaunchFailed")
  } else if (feedback?.kind === "result") {
    const { report } = feedback
    const labelsFor = (status: StartOverReport["items"][number]["status"]) =>
      report.items
        .filter((entry) => entry.status === status)
        .map((entry) => t(`settings.about.startOver.items.${entry.item}`))
        .join(", ")

    if (report.isolatedProfile) {
      // The process plugin cannot guarantee the profile environment survives a bundle relaunch.
      testProfileResult = !report.hadFailures
      const skipped = t("settings.about.startOver.isolatedSkipped", {
        items: labelsFor("skippedIsolated"),
      })
      noticeText = report.hadFailures
        ? `${t("settings.about.startOver.isolatedPartialFailure", { items: labelsFor("failed") })} ${skipped}`
        : skipped
    } else {
      noticeText = t("settings.about.startOver.partialFailure", { items: labelsFor("failed") })
      canRestart = true
    }
  }

  return (
    <Row
      label={t("settings.about.startOver.label")}
      hint={
        <>
          <span>{t("settings.about.startOver.hint")}</span>
          {noticeText ? (
            <div className="mt-1.5 space-y-1.5">
              <NoticeLine
                level={testProfileResult ? "info" : "warning"}
                role={isolatedResult ? undefined : "alert"}
                text={noticeText}
              />
              {canRestart ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void triggerRelaunch()}
                >
                  {t("settings.about.startOver.restartNow")}
                </Button>
              ) : null}
            </div>
          ) : null}
        </>
      }
    >
      <Button
        type="button"
        size="sm"
        variant="destructive"
        disabled={busy}
        aria-busy={busy}
        onClick={() => void handleStartOver()}
      >
        {busy ? (
          <MotionSpinner>
            <Loader2 />
          </MotionSpinner>
        ) : null}
        {t("settings.about.startOver.action")}
      </Button>
    </Row>
  )
}
