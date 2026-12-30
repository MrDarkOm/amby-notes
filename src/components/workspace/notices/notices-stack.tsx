import * as React from "react"
import { useTranslation } from "react-i18next"

import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import type { JournalEntry } from "@/lib/notices/notice-journal"
import { useNoticeJournalStore } from "@/lib/notices/use-notice-journal-store"
import { isMobileShell } from "@/lib/platform"
import { resolveSyncPort, type SyncPort } from "@/lib/sync/sync-port"
import { ManualDownloadLink } from "../manual-download-link"
import { OPEN_SETTINGS_REQUEST_EVENT } from "../settings-navigation"
import { appDataConflictKind } from "../sync/app-data-conflict"
import { AppDataConflictBody } from "../sync/sync-vault-parts"
import { useNoteNoticesStore } from "../note-notices/use-note-notices-store"
import { useSyncNoticesStore } from "../sync/use-sync-notices-store"
import type { CentreEntry } from "./centre-entries"
import { NoticeLevelIcon, NoticeShell } from "./notice-level"
import { NOTICE_CALM_CLASS } from "./notice-look"
import { requestOpenNote } from "./note-open-request"
import { canRestore, restoreFromJournal, type RestoreOutcome } from "./restore-from-journal"
import { canUndo, undoFromJournal } from "../file-actions/undo-operation"
import { useAppNoticesStore } from "./use-app-notices-store"
import { useNoticesCentre } from "./use-notices-centre"
import { useBellAnchor } from "./use-bell-anchor"
import { useNoticesCentreStore } from "./use-notices-centre-store"
import { useNoticesStackStore } from "./use-notices-stack-store"
import { NoticeLine } from "@/components/workspace/notices/notice-line"
import { entryWords, journalWords, formatWhen } from "./notice-words"
import { useNoticeCardContext, type RowContext } from "./use-notice-card-context"

function openSyncSettings(): void {
  window.dispatchEvent(
    new CustomEvent(OPEN_SETTINGS_REQUEST_EVENT, { detail: { section: "sync" } }),
  )
}

/** One card of "Needs a decision" or "Attention": a title, one line, one main button (docs/notices.md, section 10). */
export function EntryCard({ entry, context }: { entry: CentreEntry; context: RowContext }) {
  const { t, i18n } = useTranslation()
  const hide = useNoticesCentreStore((state) => state.hide)
  const dismissAppNotice = useAppNoticesStore((state) => state.dismiss)
  const setPropertyFailed = useNoteNoticesStore((state) => state.setPropertyFailed)
  const openCompare = useSyncNoticesStore((state) => state.openCompare)
  const conflict = entry.conflict
  const appData = conflict ? appDataConflictKind(conflict.originalPath) : null
  const { title, line, button } = entryWords(entry, t, i18n.language)
  const go = () => {
    context.leave()
    if (entry.appNotice?.action) void entry.appNotice.action.run()
    else if (entry.action.kind === "note") requestOpenNote({ id: entry.action.id })
    else if (entry.action.kind === "compare") openCompare(entry.action.conflictId)
    else context.openSync()
  }
  const primary = button && (
    <Button
      type="button"
      size="sm"
      variant="outline"
      className="h-auto min-h-8 max-w-full whitespace-normal py-1.5 text-left"
      onClick={go}
      disabled={entry.appNotice?.action?.busy}
    >
      {button}
    </Button>
  )
  return (
    <NoticeShell
      level={entry.level}
      variant="calm"
      data-testid="notices-entry"
      data-entry-id={entry.id}
      data-kind={entry.kind}
      className="flex items-start gap-2 rounded-lg px-3 py-2.5 text-fg"
    >
      <NoticeLevelIcon level={entry.level} className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0 flex-1 space-y-1">
        {conflict && appData ? (
          <AppDataConflictBody
            item={conflict}
            busy={context.busy}
            onResolve={context.resolve}
            groups={context.groups}
          />
        ) : (
          <>
            <p className="text-ui font-medium">{title}</p>
            <p className="text-xs/[inherit] text-fg-muted">{line}</p>
            <div className="flex flex-wrap gap-2 pt-1">
              {primary}
              {entry.kind === "note-card" &&
              entry.card === "property-failed" &&
              entry.action.kind === "note" ? (
                // An event with nothing left to write: closing it is the decision, here or in the card.
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    entry.action.kind === "note" && setPropertyFailed(entry.action.id, null)
                  }
                >
                  {t("notices.centre.close")}
                </Button>
              ) : entry.kind === "app-notice" && entry.appNotice ? (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => dismissAppNotice(entry.appNotice!.id, { byUser: true })}
                >
                  {t("notices.centre.close")}
                </Button>
              ) : (
                entry.section === "warning" && (
                  <Button type="button" size="sm" variant="ghost" onClick={() => hide(entry.id)}>
                    {t("notices.centre.hide")}
                  </Button>
                )
              )}
            </div>
          </>
        )}
      </div>
    </NoticeShell>
  )
}

export function JournalRow({ entry, leave }: { entry: JournalEntry; leave: () => void }) {
  const { t, i18n } = useTranslation()
  const [busy, setBusy] = React.useState(false)
  const [outcome, setOutcome] = React.useState<RestoreOutcome | null>(null)
  const [undoRefusal, setUndoRefusal] = React.useState<{
    key: string
    params?: Record<string, unknown>
  } | null>(null)
  const restore = async () => {
    setBusy(true)
    setOutcome(await restoreFromJournal(entry))
    setBusy(false)
  }
  const undo = async () => {
    setBusy(true)
    const result = await undoFromJournal(entry)
    setUndoRefusal(result.outcome === "refused" ? { key: result.key, params: result.params } : null)
    setBusy(false)
  }
  return (
    <li
      data-testid="notices-journal-entry"
      data-level={entry.level}
      className={cn(NOTICE_CALM_CLASS, "flex items-start gap-2 rounded-md px-2.5 py-1.5")}
    >
      <NoticeLevelIcon level={entry.level} className="mt-0.5 size-3.5 shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="text-xs/[inherit] text-fg">
          {journalWords(entry, t)}
          {entry.count > 1 && <span className="ml-1 text-fg-muted">×{entry.count}</span>}
        </p>
        <div className="flex items-center gap-2 text-2xs text-fg-muted">
          <time dateTime={new Date(entry.at).toISOString()}>
            {formatWhen(entry.at, i18n.language)}
          </time>
          {entry.target && (
            <Button
              variant="link"
              size={null}
              type="button"
              className="text-2xs font-normal text-inherit underline-offset-2 hover:text-fg"
              onClick={() => {
                leave()
                requestOpenNote({ path: entry.target as string })
              }}
            >
              {t("notices.centre.open")}
            </Button>
          )}
          {entry.kind === "updateFailed" && entry.params.version && (
            <ManualDownloadLink version={entry.params.version} />
          )}
          {canRestore(entry) && (
            <Button
              variant="link"
              size={null}
              type="button"
              disabled={busy}
              className="text-2xs font-normal text-inherit underline-offset-2 hover:text-fg"
              onClick={() => void restore()}
            >
              {t("notices.journal.restore")}
            </Button>
          )}
          {canUndo(entry) && (
            <Button
              variant="link"
              size={null}
              type="button"
              disabled={busy}
              className="text-2xs font-normal text-inherit underline-offset-2 hover:text-fg"
              onClick={() => void undo()}
            >
              {t("notices.journal.restore")}
            </Button>
          )}
          {entry.params.restored && (
            <span>
              {entry.params.restoredCopy
                ? t("historyPanel.restoredCopy", { name: entry.params.restoredCopy })
                : t("notices.journal.restoredDone")}
            </span>
          )}
        </div>
        {outcome === "saveFirst" && <NoticeLine text={t("notices.journal.restoreSaveFirst")} />}
        {outcome === "failed" && <NoticeLine text={t("notices.journal.restoreFailed")} />}
        {outcome === "changed" && <NoticeLine text={t("operationErrors.revision_conflict")} />}
        {outcome === "held" && <NoticeLine text={t("operationErrors.recoveryRequired")} />}
        {undoRefusal && <NoticeLine text={t(undoRefusal.key, undoRefusal.params ?? {})} />}
      </div>
    </li>
  )
}

/** The lines of the journal that are seen before "Show all". */
const JOURNAL_PREVIEW = 3

function Heading({ children }: { children: React.ReactNode }) {
  return (
    <h3 className="px-1 text-3xs font-medium uppercase tracking-wider text-fg-muted">{children}</h3>
  )
}

const stay = () => {}

/**
 * The cards and the journal, without a frame of their own: the stack beside the bell draws them on the
 * desktop, a bottom sheet on the phone. `onLeave` is called before a card leads somewhere else.
 */
export function NoticesList({
  port,
  onLeave = stay,
  onOpenSync = openSyncSettings,
}: {
  port: SyncPort
  onLeave?: () => void
  onOpenSync?: () => void
}) {
  const { t } = useTranslation()
  const centre = useNoticesCentre()
  const journal = useNoticeJournalStore((state) => state.entries)
  const clearJournal = useNoticeJournalStore((state) => state.clear)
  const { context, error } = useNoticeCardContext(port, onLeave, onOpenSync)
  const [showAll, setShowAll] = React.useState(false)

  const nothing =
    centre.decision.length === 0 && centre.warning.length === 0 && journal.length === 0
  const shownJournal = showAll ? journal : journal.slice(0, JOURNAL_PREVIEW)
  return (
    <>
      {centre.decision.length > 0 && (
        <section data-testid="notices-section-decision" className="space-y-2">
          <Heading>{t("notices.centre.decision")}</Heading>
          {error && <NoticeLine role="alert" text={error} className="px-1" />}
          {centre.decision.map((entry) => (
            <EntryCard key={entry.id} entry={entry} context={context} />
          ))}
        </section>
      )}
      {centre.warning.length > 0 && (
        <section data-testid="notices-section-warning" className="space-y-2">
          <Heading>{t("notices.centre.warning")}</Heading>
          {centre.warning.map((entry) => (
            <EntryCard key={entry.id} entry={entry} context={context} />
          ))}
        </section>
      )}
      {journal.length > 0 && (
        <section data-testid="notices-section-journal" className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <Heading>{t("notices.centre.earlier")}</Heading>
            <Button type="button" size="sm" variant="ghost" onClick={clearJournal}>
              {t("notices.centre.clear")}
            </Button>
          </div>
          <ul className="space-y-1">
            {shownJournal.map((entry) => (
              <JournalRow key={entry.id} entry={entry} leave={onLeave} />
            ))}
          </ul>
          {journal.length > JOURNAL_PREVIEW && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setShowAll((value) => !value)}
            >
              {showAll
                ? t("notices.centre.collapse")
                : t("notices.centre.showAll", { count: journal.length })}
            </Button>
          )}
        </section>
      )}
      {nothing && (
        <p data-testid="notices-empty" className="px-1 py-1 text-xs/[inherit] text-fg-muted">
          {t("notices.centre.journalEmpty")}
        </p>
      )}
    </>
  )
}

function StackBody({ port }: { port: SyncPort }) {
  const { t } = useTranslation()
  const close = useNoticesStackStore((state) => state.close)
  const anchor = useBellAnchor(true)
  const rootRef = React.useRef<HTMLDivElement>(null)

  // The focus goes into the stack when it opens and back to the bell when it closes by Escape or a click away.
  React.useEffect(() => {
    rootRef.current?.focus({ preventScroll: true })
  }, [])
  React.useEffect(() => {
    const bell = () => document.querySelector<HTMLElement>('[data-activity-button="notices"]')
    const closeAndReturn = () => {
      const root = rootRef.current
      const focusWasInside = Boolean(root && root.contains(document.activeElement))
      close()
      if (focusWasInside) bell()?.focus()
    }
    const onPointerDown = (event: Event) => {
      const target = event.target as Node | null
      if (!target) return
      if (rootRef.current?.contains(target)) return
      // The bell toggles by itself on its click.
      if (bell()?.contains(target)) return
      closeAndReturn()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return
      close()
      bell()?.focus()
    }
    document.addEventListener("pointerdown", onPointerDown, true)
    document.addEventListener("keydown", onKeyDown)
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true)
      document.removeEventListener("keydown", onKeyDown)
    }
  }, [close])

  return (
    <div
      ref={rootRef}
      data-testid="notices-centre"
      role="region"
      aria-label={t("notices.centre.title")}
      tabIndex={-1}
      style={anchor}
      className="fixed z-toast flex w-[min(22rem,calc(100vw-5rem))] flex-col gap-3 overflow-y-auto rounded-xl border border-line bg-surface-overlay p-2.5 text-fg shadow-3 outline-hidden"
    >
      <NoticesList port={port} />
    </div>
  )
}

/**
 * The notification centre (docs/notices.md, section 5): a floating stack of cards beside the bell of the dock,
 * growing upwards from it. "Needs a decision" and "Attention" are derived from the live causes; the journal
 * ("Earlier") is read from the data of the application. Deciding happens where it always did (the
 * comparison, the settings of the sync, the note); a card leads there with one button.
 */
export function NoticesStack({ port: given }: { port?: SyncPort }) {
  const isOpen = useNoticesStackStore((state) => state.isOpen)
  const port = React.useMemo(() => given ?? resolveSyncPort(), [given])
  // The phone shows the same cards in a bottom sheet (mobile/mobile-notices-sheet.tsx).
  if (!isOpen || isMobileShell()) return null
  return <StackBody port={port} />
}
