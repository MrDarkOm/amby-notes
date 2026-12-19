"use client"

import { Spinner } from "@/components/ui/primitives"
import * as React from "react"
import { RotateCcw, Trash2 } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import { confirm } from "@/lib/confirm"
import { confirmations } from "@/lib/confirmations"
import { logger, errorType } from "@/lib/logger"
import {
  deleteStagingRecovery,
  listStagingRecovery,
  restoreStagingRecoveryCopy,
  type StagingRecoveryEntry,
} from "@/lib/storage"
import { formatSize } from "@/lib/sync/format-size"
import { dispatchArchiveChanged } from "../use-archive-tree-refresh"

import { NoticeLine } from "../notices/notice-line"
import { stagingTitle } from "./staging-title"

function parentOf(entry: StagingRecoveryEntry): string | null {
  if (!entry.originalPath) return null
  const parts = entry.originalPath.replace(/\\/g, "/").split("/")
  parts.pop()
  return parts.join("/")
}

/**
 * Stale staging files a crash left in `.amby/recovery/staging/`. They may hold the only copy of a
 * text, so they are listed here (nothing else shows them). "Restore as a copy" writes a new file
 * next to the original and keeps the entry; "Delete" is the only way an entry goes, after a
 * confirmation. The panel search filters the list; with no entries the section is not shown.
 */
export function ArchiveStagingSection({ query }: { query: string }) {
  const { t, i18n } = useTranslation()
  const [entries, setEntries] = React.useState<StagingRecoveryEntry[]>([])
  const [loading, setLoading] = React.useState(true)
  const [busy, setBusy] = React.useState<string | null>(null)
  const [message, setMessage] = React.useState<{ text: string; error: boolean } | null>(null)
  const inFlight = React.useRef(false)
  const mounted = React.useRef(true)
  const locale = i18n.resolvedLanguage ?? i18n.language

  const refresh = React.useCallback(async () => {
    try {
      const next = await listStagingRecovery()
      if (mounted.current) setEntries(next)
    } catch (cause) {
      logger.warn("archive.staging_list_failed", { errorType: errorType(cause) })
      if (mounted.current) setMessage({ text: t("archivePanel.stagingLoadFailed"), error: true })
    } finally {
      if (mounted.current) setLoading(false)
    }
  }, [t])

  React.useEffect(() => {
    mounted.current = true
    void refresh()
    return () => {
      mounted.current = false
    }
  }, [refresh])

  async function restore(entry: StagingRecoveryEntry) {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(entry.id)
    setMessage(null)
    try {
      const path = await restoreStagingRecoveryCopy(entry.id)
      dispatchArchiveChanged({ paths: [path] })
      if (mounted.current)
        setMessage({ text: t("archivePanel.stagingRestoredAs", { path }), error: false })
    } catch (cause) {
      logger.warn("archive.staging_restore_failed", { errorType: errorType(cause) })
      if (mounted.current) setMessage({ text: t("archivePanel.stagingRestoreFailed"), error: true })
    } finally {
      inFlight.current = false
      if (mounted.current) setBusy(null)
    }
  }

  async function remove(entry: StagingRecoveryEntry) {
    if (inFlight.current) return
    inFlight.current = true
    setMessage(null)
    try {
      if (!(await confirm(confirmations.deleteStagingRecovery({ name: stagingTitle(entry) }))))
        return
      setBusy(entry.id)
      await deleteStagingRecovery(entry.id)
      await refresh()
    } catch (cause) {
      logger.warn("archive.staging_delete_failed", { errorType: errorType(cause) })
      if (mounted.current) setMessage({ text: t("archivePanel.stagingDeleteFailed"), error: true })
    } finally {
      inFlight.current = false
      if (mounted.current) setBusy(null)
    }
  }

  if (loading || (entries.length === 0 && !message)) return null
  const shown = entries.filter((entry) =>
    `${stagingTitle(entry)} ${entry.originalPath ?? ""}`.toLocaleLowerCase().includes(query),
  )
  const dateFormat = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" })
  return (
    <section
      data-testid="archive-staging-section"
      aria-label={t("archivePanel.stagingSection")}
      className="mt-2"
    >
      <h3 className="px-2 pb-1 pt-2 text-3xs font-medium text-fg-muted">
        {t("archivePanel.stagingSection")}
      </h3>
      {entries.length > 0 && (
        <p className="px-2 pb-1 text-3xs leading-4 text-fg-muted">
          {t("archivePanel.stagingHint")}
        </p>
      )}
      <div className="space-y-0.5">
        {shown.map((entry) => {
          const title = stagingTitle(entry)
          const parent = parentOf(entry)
          const date = new Date(entry.recoveredAtMs)
          return (
            <div
              key={entry.id}
              data-testid="archive-staging-row"
              className="rounded-md px-2 py-1.5 hover:bg-surface-hover/40"
            >
              <p
                className="truncate text-xs leading-4"
                title={entry.originalPath ?? entry.fileName}
              >
                {title}
              </p>
              <p className="truncate text-3xs leading-4 text-fg-muted">
                {parent === null
                  ? t("archivePanel.stagingUnknownOrigin")
                  : parent || t("archivePanel.vaultRoot")}
              </p>
              <p className="text-3xs leading-4 text-fg-muted">
                {Number.isFinite(date.getTime())
                  ? t("archivePanel.stagingRecoveredAt", { date: dateFormat.format(date) })
                  : t("archivePanel.unknownDate")}
                {` · ${formatSize(entry.sizeBytes, locale)}`}
              </p>
              <p
                data-testid="archive-staging-preview"
                className="mt-0.5 line-clamp-3 whitespace-pre-wrap break-words text-3xs leading-4 text-fg-muted"
              >
                {entry.preview ? entry.preview : t("archivePanel.stagingNoPreview")}
              </p>
              <div className="flex flex-wrap gap-1 pt-1">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy !== null}
                  aria-label={t("archivePanel.stagingRestoreEntry", { name: title })}
                  onClick={() => void restore(entry)}
                >
                  {busy === entry.id ? <Spinner className="text-inherit" /> : <RotateCcw />}
                  {t("archivePanel.stagingRestore")}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy !== null}
                  aria-label={t("archivePanel.stagingDeleteEntry", { name: title })}
                  onClick={() => void remove(entry)}
                >
                  <Trash2 />
                  {t("archivePanel.stagingDelete")}
                </Button>
              </div>
            </div>
          )
        })}
      </div>
      {message && (
        <div data-testid="archive-staging-result" className="px-2 pt-1">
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
