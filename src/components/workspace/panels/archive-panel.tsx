"use client"

import { isMobileShell } from "@/lib/platform"
import { PanelEmpty } from "./panel-empty"
import { Spinner } from "@/components/ui/primitives"
import * as React from "react"
import { Archive, Eye, MoreHorizontal, RotateCcw, Trash2 } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { confirm } from "@/lib/confirm"
import { confirmations } from "@/lib/confirmations"
import { listArchive, purgeArchive, restoreArchive, type ArchiveEntry } from "@/lib/storage"
import { dispatchArchiveChanged } from "../use-archive-tree-refresh"
import { mutationPaths } from "../workspace-mutations"
import type { PanelRenderProps } from "../panel-registry"
import { TreeIcon } from "../tree/tree-icons"
import { ArchivePreview } from "./archive-preview"
import { ArchiveRecoverySection } from "./archive-recovery-section"
import { ArchiveServerSection } from "./archive-server-section"
import { ArchiveStagingSection } from "./archive-staging-section"
import { ArchiveViewSwitch } from "./archive-view-switch"
import { useArchiveServer } from "./use-archive-server"
import { useSettingsStore } from "../use-settings-store"
import { archiveEntryLabel, groupArchiveEntries, isServicePath } from "./archive-model"
import { PanelHeader, PanelSearch } from "./panel-header"

export function ArchivePanel({ vault }: PanelRenderProps) {
  return vault ? <ArchiveContents key={vault} vault={vault} /> : null
}

function ArchiveContents({ vault }: { vault: string }) {
  const { t, i18n } = useTranslation()
  const [entries, setEntries] = React.useState<ArchiveEntry[]>([])
  const [loading, setLoading] = React.useState(true)
  const [busy, setBusy] = React.useState<string | null>(null)
  const [query, setQuery] = React.useState("")
  // The archive is read again after a pass of the sync: it may have brought or moved a file (К1).
  const refreshOnPass = React.useCallback(() => {
    void refreshRef.current()
  }, [])
  const refreshRef = React.useRef<() => Promise<void>>(async () => {})
  const server = useArchiveServer(undefined, refreshOnPass)
  // The cloud button switches the panel between the archive and the server list (И9а). Not
  // remembered between launches; sync going off ends the server view.
  const [serverView, setServerView] = React.useState(false)
  const showServer = serverView && server.syncOn
  React.useEffect(() => {
    if (!server.syncOn) setServerView(false)
  }, [server.syncOn])
  const [previewEntry, setPreviewEntry] = React.useState<ArchiveEntry | null>(null)
  const previewOpening = React.useRef(false)
  const [openMenuId, setOpenMenuId] = React.useState<string | null>(null)
  // Close autofocus runs after a menu unmounts; it must see the newest target.
  const menuTarget = React.useRef<string | null>(null)
  function changeMenu(id: string, open: boolean) {
    if (open) {
      menuTarget.current = id
      setOpenMenuId(id)
    } else if (menuTarget.current === id) {
      menuTarget.current = null
      setOpenMenuId(null)
    }
  }
  function showPreview(entry: ArchiveEntry) {
    setError(null)
    previewOpening.current = true
    menuTarget.current = null
    setOpenMenuId(null)
    setPreviewEntry(entry)
  }
  function closePreview() {
    previewOpening.current = false
    setPreviewEntry(null)
  }
  const [error, setError] = React.useState<string | null>(null)
  const [now, setNow] = React.useState(() => new Date())
  const request = React.useRef({ sequence: 0 })
  const actionInFlight = React.useRef(false)
  const refresh = React.useCallback(async () => {
    const sequence = ++request.current.sequence
    try {
      const next = await listArchive(vault)
      if (sequence === request.current.sequence) {
        setEntries(next)
        setError(null)
      }
    } catch {
      if (sequence === request.current.sequence) setError(t("archivePanel.loadFailed"))
    } finally {
      if (sequence === request.current.sequence) setLoading(false)
    }
  }, [t, vault])
  React.useEffect(() => {
    refreshRef.current = refresh
  }, [refresh])
  React.useEffect(() => {
    const tracker = request.current
    void refresh()
    const handleArchiveChanged = () => void refresh()
    window.addEventListener("amby:archive-changed", handleArchiveChanged)
    return () => {
      tracker.sequence++
      window.removeEventListener("amby:archive-changed", handleArchiveChanged)
    }
  }, [refresh])
  React.useEffect(() => {
    const nextDay = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
    const timer = window.setTimeout(
      () => setNow(new Date()),
      Math.max(0, nextDay.getTime() - Date.now()) + 100,
    )
    return () => window.clearTimeout(timer)
  }, [now])
  const normalizedQuery = query.trim().toLocaleLowerCase()
  const visibleEntries = entries.filter((entry) =>
    `${entry.name} ${entry.originalPath}`.toLocaleLowerCase().includes(normalizedQuery),
  )
  const groups = groupArchiveEntries(visibleEntries, now)
  // The counter of the header is the number of rows of the list that shows (И9б).
  const shownCount = showServer
    ? (server.list?.files ?? []).filter((file) => !isServicePath(file.path)).length
    : entries.length
  const locale = i18n.resolvedLanguage ?? i18n.language
  const timeFormat = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" })
  const dateFormat = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" })
  const fullDateFormat = new Intl.DateTimeFormat(locale, { dateStyle: "long", timeStyle: "short" })
  const deleteMode = useSettingsStore((state) => state.prefs.files.deleteMode)
  const [restoredAs, setRestoredAs] = React.useState<string | null>(null)
  async function runAction(entry: ArchiveEntry, action: "restore" | "purge") {
    if (actionInFlight.current) return
    actionInFlight.current = true
    menuTarget.current = null
    setOpenMenuId(null)
    setBusy(entry.id)
    setError(null)
    setRestoredAs(null)
    try {
      // К4: only a permanent deletion asks; the system trash keeps the file for the person.
      if (
        action === "purge" &&
        deleteMode === "permanent" &&
        !(await confirm(confirmations.deleteArchived({ name: archiveEntryLabel(entry).title })))
      )
        return
      if (action === "restore") {
        const restored = await restoreArchive(entry.id, vault)
        // The note is back: the tree shows it without reloading the vault.
        dispatchArchiveChanged({ paths: mutationPaths(restored) })
        // К6: a taken place gives a free name; the person is told the final one.
        const finalName = restored.primaryPath?.replace(/\\/g, "/").split("/").pop()
        if (finalName && finalName !== entry.name) setRestoredAs(finalName)
      } else await purgeArchive(entry.id, deleteMode)
      closePreview()
      await refresh()
    } catch {
      setError(t(action === "restore" ? "archivePanel.restoreFailed" : "archivePanel.deleteFailed"))
    } finally {
      actionInFlight.current = false
      setBusy(null)
    }
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <PanelHeader
        title={t("panels.archive")}
        count={(showServer ? server.list?.available : !loading) ? shownCount : undefined}
        countTestId="archive-count"
        actions={
          server.syncOn ? (
            <ArchiveViewSwitch
              cloud={showServer}
              onChange={(cloud) => {
                // The list is asked for again on every switch to it: it may be minutes old (И13).
                if (cloud && !serverView) void server.reload()
                setServerView(cloud)
              }}
            />
          ) : undefined
        }
      />
      {(showServer || entries.length > 0) && (
        <PanelSearch
          value={query}
          onChange={setQuery}
          ariaLabel={t("historyPanel.searchArchive")}
          placeholder={t("historyPanel.searchArchive")}
        />
      )}
      {restoredAs && (
        <p role="status" className="px-4 pb-2 text-xs text-fg-muted">
          {t("archivePanel.restoredAs", { name: restoredAs })}
        </p>
      )}
      {error && (
        <div role="alert" className="px-4 pb-3 text-xs text-danger">
          <p>{error}</p>
          <Button variant="ghost" size="sm" disabled={busy !== null} onClick={() => void refresh()}>
            {t("historyPanel.refresh")}
          </Button>
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
        {showServer ? (
          <ArchiveServerSection list={server.list} query={normalizedQuery} reload={server.reload} />
        ) : loading ? (
          <p className="flex justify-center py-10 text-fg-muted">
            <Spinner />
          </p>
        ) : entries.length === 0 ? (
          !error &&
          (isMobileShell() ? (
            <PanelEmpty
              icon={Archive}
              title={t("mobile.empty.archiveTitle")}
              hint={t("mobile.empty.archiveHint")}
            />
          ) : (
            <div className="flex flex-col items-center gap-2 py-10 text-center text-fg-muted">
              <Archive className="size-7" />
              <p className="text-xs">{t("historyPanel.archiveEmpty")}</p>
            </div>
          ))
        ) : visibleEntries.length === 0 ? (
          <p className="py-10 text-center text-xs text-fg-muted">{t("historyPanel.noResults")}</p>
        ) : (
          groups.map((group) => (
            <section key={group.key} className="mb-3" aria-label={t(`archivePanel.${group.key}`)}>
              <h3 className="px-2 pb-1 pt-2 text-3xs font-medium text-fg-muted">
                {t(`archivePanel.${group.key}`)}
              </h3>
              <div className="space-y-0.5">
                {group.entries.map((entry) => {
                  const { title, parent, icon } = archiveEntryLabel(entry)
                  const date = new Date(entry.archivedAtMs)
                  const validDate = Number.isFinite(date.getTime())
                  const fullDate = validDate
                    ? fullDateFormat.format(date)
                    : t("archivePanel.unknownDate")
                  const shortDate = !validDate
                    ? t("archivePanel.unknownDate")
                    : group.key !== "earlier"
                      ? timeFormat.format(date)
                      : date.getFullYear() === now.getFullYear()
                        ? dateFormat.format(date)
                        : new Intl.DateTimeFormat(locale, {
                            day: "numeric",
                            month: "short",
                            year: "numeric",
                          }).format(date)
                  return (
                    <div
                      key={entry.id}
                      className="group relative flex items-center gap-1 rounded-md px-2 py-1.5 hover:bg-surface-hover/40"
                    >
                      {icon ? (
                        <TreeIcon icon={icon} className="mr-1 self-start mt-0.5 text-fg-muted" />
                      ) : (
                        <Archive className="mr-1 mt-0.5 size-4 shrink-0 self-start text-fg-muted" />
                      )}
                      <button
                        type="button"
                        className={
                          /* The archive title and metadata share the preview hit area beside the restore action. */ "min-w-0 flex-1 text-left"
                        }
                        onClick={() => showPreview(entry)}
                        disabled={busy !== null}
                        aria-label={t("archivePanel.previewEntry", { name: title })}
                      >
                        <p className="truncate text-xs leading-4" title={entry.name}>
                          {title}
                        </p>
                        <div className="flex min-w-0 items-center gap-2 text-3xs leading-4 text-fg-muted">
                          <span className="min-w-0 flex-1 truncate" title={entry.originalPath}>
                            {parent || t("archivePanel.vaultRoot")}
                          </span>
                          <time
                            className="min-w-0 truncate"
                            dateTime={validDate ? date.toISOString() : undefined}
                            title={t("archivePanel.archivedAt", { date: fullDate })}
                          >
                            {shortDate}
                          </time>
                        </div>
                      </button>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        className="absolute inset-y-0 right-10 my-auto bg-surface opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100 disabled:opacity-50"
                        disabled={busy !== null}
                        title={t("archivePanel.restoreEntry", { name: title })}
                        aria-label={t("archivePanel.restoreEntry", { name: title })}
                        onClick={() => void runAction(entry, "restore")}
                      >
                        {busy === entry.id ? (
                          <Spinner className="[&_svg]:size-3.5 text-inherit" />
                        ) : (
                          <RotateCcw className="size-3.5" />
                        )}
                      </Button>
                      <DropdownMenu
                        modal={false}
                        open={openMenuId === entry.id}
                        onOpenChange={(open) => changeMenu(entry.id, open)}
                      >
                        <DropdownMenuTrigger asChild>
                          <Button
                            // Radix handles Enter; Motion's synthetic press would toggle it again.
                            whileTap={undefined}
                            variant="ghost"
                            size="icon-sm"
                            disabled={busy !== null}
                            title={t("historyPanel.actions")}
                            aria-label={t("archivePanel.entryActions", { name: title })}
                          >
                            <MoreHorizontal className="size-3.5" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent
                          align="end"
                          className="min-w-48"
                          onCloseAutoFocus={(event) => {
                            if (
                              previewOpening.current ||
                              (menuTarget.current !== null && menuTarget.current !== entry.id)
                            ) {
                              event.preventDefault()
                            }
                          }}
                        >
                          <DropdownMenuItem onSelect={() => showPreview(entry)}>
                            <Eye />
                            {t("archivePanel.preview")}
                          </DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => void runAction(entry, "restore")}>
                            <RotateCcw />
                            {t("historyPanel.return")}
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            variant="destructive"
                            onSelect={() => void runAction(entry, "purge")}
                          >
                            <Trash2 />
                            {t("archivePanel.deleteFromArchive")}
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  )
                })}
              </div>
            </section>
          ))
        )}
        {!showServer && <ArchiveRecoverySection vault={vault} query={normalizedQuery} />}
        {!showServer && <ArchiveStagingSection query={normalizedQuery} />}
      </div>
      {previewEntry && (
        <ArchivePreview
          key={previewEntry.id}
          entry={previewEntry}
          busy={busy !== null}
          actionError={error}
          onClose={closePreview}
          onRestore={() => void runAction(previewEntry, "restore")}
        />
      )}
    </div>
  )
}
