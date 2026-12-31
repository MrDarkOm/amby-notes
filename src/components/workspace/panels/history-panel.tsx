"use client"

import { isMobileShell } from "@/lib/platform"
import { PanelEmpty } from "./panel-empty"
import { Spinner } from "@/components/ui/primitives"
import * as React from "react"
import { ChevronRight, Clock3, Cloud, History, RefreshCw, Trash2 } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import { MotionSpinner } from "@/lib/motion"
import type { PanelRenderProps } from "../panel-registry"
import { formatHistorySize, groupHistoryByDay, historyReasonKey } from "../history/history-model"
import { HistoryPreview } from "../history/history-preview"
import { useHistory } from "../history/use-history"
import { findTreeItem } from "../workspace-tree-utils"
import { PanelHeader, PanelSearch } from "./panel-header"
import { NoticeLine } from "@/components/workspace/notices/notice-line"

const PAGE_SIZE = 40

export function HistoryPanel(props: PanelRenderProps) {
  // A document/vault change discards selection and invalidates in-flight reads.
  return <HistoryContents key={`${props.vault}:${props.currentDocPath}`} {...props} />
}

function HistoryContents({
  currentDocPath,
  currentDocId,
  treeItems,
  onHistoryRestored,
}: PanelRenderProps) {
  const { t, i18n } = useTranslation()
  const history = useHistory(currentDocPath, onHistoryRestored)
  const clearHistory = history.clearAll
  React.useEffect(() => {
    const handler = () => void clearHistory()
    window.addEventListener("amby:history-clear-all", handler)
    return () => window.removeEventListener("amby:history-clear-all", handler)
  }, [clearHistory])
  const [query, setQuery] = React.useState("")
  const [limit, setLimit] = React.useState(PAGE_SIZE)
  const locale = i18n.language
  const dateFormat = new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "long",
    year: "numeric",
  })
  const timeFormat = new Intl.DateTimeFormat(locale, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  })
  const name =
    (currentDocId ? findTreeItem(treeItems, currentDocId)?.name : undefined) ??
    currentDocPath?.replace(/\\/g, "/").split("/").pop()?.replace(/\.md$/i, "") ??
    t("historyPanel.noNote")
  const search = query.trim().toLocaleLowerCase(locale)
  const versions = history.snapshots.filter((entry) =>
    `${t(historyReasonKey(entry.reason))} ${dateFormat.format(entry.createdAtMs)} ${timeFormat.format(entry.createdAtMs)}`
      .toLocaleLowerCase(locale)
      .includes(search),
  )
  const groups = groupHistoryByDay(versions.slice(0, limit))
  const count = versions.length
  // Versions from the server (appendix И): kept under the local ones, they join the list of the
  // preview. A new computer has no snapshots yet, but the server may still hold the text.
  const serverVersions = (history.server?.available ? history.server.versions : []).filter(
    (version) =>
      `${dateFormat.format(version.committedMs)} ${timeFormat.format(version.committedMs)}`
        .toLocaleLowerCase(locale)
        .includes(search),
  )
  const onServerBySnapshot = new Map(
    (history.server?.available ? (history.server.snapshotsOnServer ?? []) : []).map((mark) => [
      mark.snapshotId,
      mark,
    ]),
  )
  const currentOnServer = Boolean(history.server?.available && history.server.currentOnServer)
  const markLabel = (version: {
    device: "thisDevice" | "otherDevice"
    deviceName?: string | null
  }) =>
    version.deviceName ??
    t(
      version.device === "thisDevice"
        ? "historyPanel.serverThisDevice"
        : "historyPanel.serverOtherDevice",
    )
  function dayLabel(date: Date) {
    const today = new Date()
    const yesterday = new Date(today)
    yesterday.setDate(today.getDate() - 1)
    if (date.toDateString() === today.toDateString()) return t("historyPanel.today")
    if (date.toDateString() === yesterday.toDateString()) return t("historyPanel.yesterday")
    return dateFormat.format(date)
  }
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <PanelHeader
        title={t("panels.history")}
        actions={
          <>
            {(history.snapshots.length > 0 || serverVersions.length > 0) && (
              <Button
                variant="ghost"
                size="icon-sm"
                title={t("historyPanel.openFullHistory")}
                aria-label={t("historyPanel.openFullHistory")}
                disabled={history.loading || history.busy}
                onClick={history.openLatest}
              >
                <Clock3 className="size-4" />
              </Button>
            )}
            <Button
              variant="ghost"
              size="icon-sm"
              disabled={history.loading || history.busy}
              title={t("historyPanel.refresh")}
              aria-label={t("historyPanel.refresh")}
              onClick={() => void history.refresh()}
            >
              {history.loading ? (
                <MotionSpinner>
                  <RefreshCw className="size-4" />
                </MotionSpinner>
              ) : (
                <RefreshCw className="size-4" />
              )}
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              className="text-accent hover:bg-accent/10 hover:text-accent"
              disabled={history.loading || !history.stats.snapshotCount || history.busy}
              title={t("historyPanel.deleteHistory")}
              aria-label={t("historyPanel.deleteHistory")}
              onClick={() => void history.cleanup()}
            >
              <Trash2 className="size-4" />
            </Button>
          </>
        }
      />
      <PanelSearch
        value={query}
        onChange={(value) => {
          setQuery(value)
          setLimit(PAGE_SIZE)
        }}
        ariaLabel={t("historyPanel.searchVersions")}
        placeholder={t("historyPanel.searchVersions")}
      />
      {history.error && !history.selected && !history.selectedServer && (
        <NoticeLine role="alert" text={history.error} className="shrink-0 border-b px-4 py-3" />
      )}
      {history.notice && (
        <p role="status" className="shrink-0 border-b px-4 py-3 text-xs text-fg-muted">
          {history.notice}
        </p>
      )}
      <div
        className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-4 pb-4"
        aria-busy={history.loading}
      >
        {currentOnServer && (
          <p
            data-testid="history-current-on-server"
            className="flex items-center gap-1 px-1 pt-3 text-2xs text-fg-muted"
          >
            <Cloud className="size-3 shrink-0" aria-hidden />
            {t("historyPanel.currentOnServer")}
          </p>
        )}
        {history.error && !count ? (
          <div className="flex justify-center py-8">
            <Button variant="outline" size="sm" onClick={() => void history.refresh()}>
              {t("historyPanel.retry")}
            </Button>
          </div>
        ) : history.loading && !count ? (
          <p
            role="status"
            className="flex items-center justify-center gap-2 py-10 text-xs text-fg-muted"
          >
            <Spinner />
            {t("historyPanel.loading")}
          </p>
        ) : !count &&
          serverVersions.length === 0 &&
          isMobileShell() &&
          !search &&
          currentDocPath ? (
          <PanelEmpty
            icon={History}
            title={t("mobile.empty.historyTitle")}
            hint={t("mobile.empty.historyHint")}
          />
        ) : !count && serverVersions.length === 0 ? (
          <div className="flex flex-col items-center gap-3 px-3 py-10 text-center">
            <History className="size-8 text-fg-muted/50" />
            <p className="text-xs font-medium">
              {t(
                search
                  ? "historyPanel.noResults"
                  : currentDocPath
                    ? "historyPanel.empty"
                    : "historyPanel.openNote",
              )}
            </p>
            <p className="text-2xs leading-relaxed text-fg-muted">
              {t(search ? "historyPanel.searchHint" : "historyPanel.emptyHint")}
            </p>
          </div>
        ) : (
          groups.map((group) => (
            <section key={group.date.toDateString()}>
              <h3 className="flex items-center justify-between px-1 pb-2 pt-4 text-3xs font-semibold uppercase tracking-wider text-fg-muted">
                <span>{dayLabel(group.date)}</span>
                <span className="tabular-nums">{group.entries.length}</span>
              </h3>
              <div className="ml-2 border-l border-line">
                {group.entries.map((entry) => (
                  <button
                    key={entry.id}
                    disabled={history.busy}
                    onClick={() => void history.select(entry)}
                    aria-label={t("historyPanel.viewVersion", {
                      date: `${dateFormat.format(entry.createdAtMs)}, ${timeFormat.format(entry.createdAtMs)}`,
                    })}
                    className={
                      /* The entire timeline entry selects the version, including its time and change summary. */ "group relative ml-2 flex w-[calc(100%-0.5rem)] min-w-0 items-center gap-2 rounded-lg px-2 py-2.5 text-left hover:bg-surface-sunken/60 focus-visible:outline-hidden focus-visible:ring-1 focus-visible:ring-focus"
                    }
                  >
                    <span className="absolute left-[-13px] top-[19px] size-2 rounded-full border-2 border-line bg-editor-bg" />
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs">
                        <span className="font-medium tabular-nums">
                          {timeFormat.format(entry.createdAtMs)}
                        </span>
                        <span className="text-3xs text-fg-muted">
                          {formatHistorySize(entry.sizeBytes, locale)}
                        </span>
                      </p>
                      <p className="mt-1 whitespace-normal text-2xs leading-4 text-fg-muted wrap-anywhere">
                        {t(historyReasonKey(entry.reason))}
                      </p>
                      {onServerBySnapshot.has(entry.id) && (
                        <p className="mt-1 flex items-center gap-1 text-2xs leading-4 text-fg-muted">
                          <Cloud
                            role="img"
                            aria-label={t("historyPanel.onServer")}
                            className="size-3 shrink-0"
                          />
                          <span className="truncate">
                            {markLabel(onServerBySnapshot.get(entry.id)!)}
                          </span>
                        </p>
                      )}
                    </div>
                    <ChevronRight className="size-3.5 shrink-0 text-fg-muted/50 group-hover:text-fg" />
                  </button>
                ))}
              </div>
            </section>
          ))
        )}
        {serverVersions.length > 0 && (
          <section aria-label={t("historyPanel.serverHeading")}>
            <h3 className="flex items-center gap-1 px-1 pb-2 pt-4 text-3xs font-semibold uppercase tracking-wider text-fg-muted">
              <Cloud className="size-3" aria-hidden />
              {t("historyPanel.serverHeading")}
            </h3>
            <div className="ml-2 border-l border-line">
              {serverVersions.map((version) => (
                <button
                  key={`${version.itemId}-${version.version}`}
                  disabled={history.busy}
                  onClick={() => void history.selectServer(version)}
                  aria-label={t("historyPanel.viewVersion", {
                    date: `${dateFormat.format(version.committedMs)}, ${timeFormat.format(version.committedMs)}`,
                  })}
                  className={
                    /* The complete server timeline row selects the version and includes its provenance. */ "group relative ml-2 flex w-[calc(100%-0.5rem)] min-w-0 items-center gap-2 rounded-lg px-2 py-2.5 text-left hover:bg-surface-sunken/60 focus-visible:outline-hidden focus-visible:ring-1 focus-visible:ring-focus"
                  }
                >
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs">
                      <span className="font-medium tabular-nums">
                        {dateFormat.format(version.committedMs)},{" "}
                        {timeFormat.format(version.committedMs)}
                      </span>
                      <span className="text-3xs text-fg-muted">
                        {formatHistorySize(version.sizeBytes, locale)}
                      </span>
                    </p>
                    <p className="mt-1 flex items-center gap-1 text-2xs leading-4 text-fg-muted">
                      <Cloud
                        role="img"
                        aria-label={t("historyPanel.fromServer")}
                        className="size-3 shrink-0"
                      />
                      <span className="truncate">{markLabel(version)}</span>
                    </p>
                  </div>
                  <ChevronRight className="size-3.5 shrink-0 text-fg-muted/50 group-hover:text-fg" />
                </button>
              ))}
            </div>
          </section>
        )}
        {history.server &&
          !history.server.available &&
          !history.loading &&
          !(isMobileShell() && !count) && (
            <p className="px-1 pt-4 text-2xs text-fg-muted">
              {t(
                history.server.reason === "syncOff"
                  ? "historyPanel.serverNeedsSync"
                  : "historyPanel.serverOffline",
              )}
            </p>
          )}
        {count > limit && (
          <Button
            variant="ghost"
            size="sm"
            className="mt-3 w-full text-xs"
            onClick={() => setLimit((value) => value + PAGE_SIZE)}
          >
            {t("historyPanel.showMore", { count: count - limit })}
          </Button>
        )}
      </div>
      <footer className="flex shrink-0 items-center gap-1 border-t bg-surface-sunken/20 px-3 py-2 text-3xs leading-relaxed text-fg-muted">
        <p className="min-w-0 flex-1 wrap-break-word">
          {t("historyPanel.storageVersions", { count: history.stats.snapshotCount })} ·{" "}
          {t("historyPanel.storageNotes", { count: history.stats.noteCount })}
          <br />
          {t("historyPanel.storageSize", {
            size: formatHistorySize(history.stats.sizeBytes, locale),
          })}
        </p>
        <Button
          variant="ghost"
          size="icon-sm"
          className="size-7 shrink-0 text-accent hover:bg-accent/10 hover:text-accent"
          title={t("historyPanel.clearAllHistory")}
          aria-label={t("historyPanel.clearAllHistory")}
          disabled={history.busy || !history.stats.snapshotCount}
          onClick={() => void history.clearAll()}
        >
          <Trash2 className="size-3.5" />
        </Button>
      </footer>
      <HistoryPreview
        history={history}
        name={name}
        path={currentDocPath}
        treeItems={treeItems}
        onRestored={onHistoryRestored}
      />
    </div>
  )
}
