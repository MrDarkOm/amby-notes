"use client"

import { Spinner } from "@/components/ui/primitives"
import * as React from "react"
import { FolderOpen, RotateCcw } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import { logger, errorType } from "@/lib/logger"
import { listRecoveryIssues, retryRecovery, type RecoveryIssue } from "@/lib/storage"

import { applyRecoveryIssues } from "../database/recovery-hold"
import { NoticeLine } from "../notices/notice-line"
import { useAppNoticesStore } from "../notices/use-app-notices-store"
import { showInFileManager } from "../show-in-file-manager"

/**
 * Operations that crash recovery could not finish: databases that stay read-only because of them, and
 * records that were set aside. Nothing here deletes anything. "Try again" runs the same recovery as
 * opening the vault; "Show the data" opens the place where the record and its backups lie.
 */
export function ArchiveRecoverySection({ vault, query }: { vault: string; query: string }) {
  const { t, i18n } = useTranslation()
  const [issues, setIssues] = React.useState<RecoveryIssue[]>([])
  const [busy, setBusy] = React.useState(false)
  const [message, setMessage] = React.useState<{ text: string; error: boolean } | null>(null)
  const inFlight = React.useRef(false)
  const mounted = React.useRef(true)

  React.useEffect(() => {
    mounted.current = true
    listRecoveryIssues(vault).then(
      (next) => {
        applyRecoveryIssues(vault, next)
        if (mounted.current) setIssues(next)
      },
      (cause: unknown) => {
        logger.warn("archive.recovery_list_failed", { errorType: errorType(cause) })
        if (mounted.current) setMessage({ text: t("archivePanel.issuesLoadFailed"), error: true })
      },
    )
    return () => {
      mounted.current = false
    }
  }, [vault, t])

  async function retry() {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true)
    setMessage(null)
    try {
      const next = await retryRecovery(vault)
      applyRecoveryIssues(vault, next)
      const blocked = next.some((issue) => issue.kind === "blocking")
      if (!blocked) useAppNoticesStore.getState().dismiss("recovery-blocked-databases")
      if (!mounted.current) return
      setIssues(next)
      setMessage({
        text: t(blocked ? "archivePanel.issuesRetryStill" : "archivePanel.issuesRetryDone"),
        error: blocked,
      })
    } catch (cause) {
      logger.warn("archive.recovery_retry_failed", { errorType: errorType(cause) })
      if (mounted.current) setMessage({ text: t("archivePanel.issuesRetryFailed"), error: true })
    } finally {
      inFlight.current = false
      if (mounted.current) setBusy(false)
    }
  }

  if (issues.length === 0 && !message) return null
  const dateFormat = new Intl.DateTimeFormat(i18n.resolvedLanguage ?? i18n.language, {
    dateStyle: "medium",
    timeStyle: "short",
  })
  const shown = issues
    .map((issue) => ({ issue, title: t(`archivePanel.issueOperation.${issue.operation}`) }))
    .filter(({ issue, title }) =>
      `${title} ${issue.databases.join(" ")} ${issue.location}`.toLocaleLowerCase().includes(query),
    )
  return (
    <section
      data-testid="archive-recovery-section"
      aria-label={t("archivePanel.issuesSection")}
      className="mt-2"
    >
      <h3 className="px-2 pb-1 pt-2 text-3xs font-medium text-fg-muted">
        {t("archivePanel.issuesSection")}
      </h3>
      {issues.length > 0 && (
        <p className="px-2 pb-1 text-3xs leading-4 text-fg-muted">{t("archivePanel.issuesHint")}</p>
      )}
      <div className="space-y-0.5">
        {shown.map(({ issue, title }) => (
          <div
            key={issue.id}
            data-testid="archive-recovery-row"
            className="rounded-md px-2 py-1.5 hover:bg-surface-hover/40"
          >
            <p className="text-xs leading-4">{title}</p>
            <p className="break-words text-3xs leading-4 text-fg-muted">
              {issue.kind === "setAside"
                ? t("archivePanel.issueSetAside")
                : issue.allDatabases || issue.databases.length === 0
                  ? t("archivePanel.issueBlockedAll")
                  : t("archivePanel.issueBlocked", { names: issue.databases.join(", ") })}
            </p>
            {issue.kind === "blocking" && (
              <p className="text-3xs leading-4 text-fg-muted">
                {t(
                  issue.unreadable
                    ? "archivePanel.issueUnreadable"
                    : "archivePanel.issueUnfinished",
                )}
              </p>
            )}
            <p className="break-all text-3xs leading-4 text-fg-muted">
              {issue.savedAtMs !== null && `${dateFormat.format(new Date(issue.savedAtMs))} · `}
              {issue.location}
            </p>
            <Button
              variant="ghost"
              size="sm"
              className="mt-1"
              aria-label={t("archivePanel.issueShowEntry", { name: title })}
              onClick={() => void showInFileManager(`${vault}/${issue.location}`)}
            >
              <FolderOpen />
              {t("archivePanel.issueShow")}
            </Button>
          </div>
        ))}
      </div>
      {issues.some((issue) => issue.kind === "blocking") && (
        <div className="px-2 pt-1">
          <Button variant="outline" size="sm" disabled={busy} onClick={() => void retry()}>
            {busy ? <Spinner className="text-inherit" /> : <RotateCcw />}
            {t("archivePanel.issuesRetry")}
          </Button>
        </div>
      )}
      {message && (
        <div data-testid="archive-recovery-result" className="px-2 pt-1">
          {message.error ? (
            <NoticeLine text={message.text} role="alert" />
          ) : (
            <p role="status" className="text-xs text-fg-muted">
              {message.text}
            </p>
          )}
        </div>
      )}
    </section>
  )
}
