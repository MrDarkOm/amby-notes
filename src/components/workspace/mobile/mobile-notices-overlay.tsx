import * as React from "react"
import { useTranslation } from "react-i18next"
import {
  Bell,
  ChevronRight,
  CircleCheck,
  Cloud,
  CloudOff,
  Download,
  RefreshCw,
  TriangleAlert,
  X,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import type { JournalEntry } from "@/lib/notices/notice-journal"
import { useNoticeJournalStore } from "@/lib/notices/use-notice-journal-store"
import { resolveSyncPort, type SyncPort } from "@/lib/sync/sync-port"
import { canUndo } from "../file-actions/undo-operation"
import type { CentreEntry } from "../notices/centre-entries"
import { requestOpenNote } from "../notices/note-open-request"
import { NoticeLine } from "../notices/notice-line"
import { entryWords, formatWhen, journalWords } from "../notices/notice-words"
import { EntryCard, JournalRow } from "../notices/notices-stack"
import { useNoticeCardContext, type RowContext } from "../notices/use-notice-card-context"
import { canRestore } from "../notices/restore-from-journal"
import { useNoticesCentre } from "../notices/use-notices-centre"
import { appDataConflictKind } from "../sync/app-data-conflict"
import { useSyncNoticesStore } from "../sync/use-sync-notices-store"
import type { RefreshSync } from "../sync/use-refresh-sync"

/** The lines of the journal shown before "Show all". */
const JOURNAL_PREVIEW = 3

/**
 * The notification centre of the phone: a sync pill in place of the header, and one pill per
 * notice below it. A notice with more to decide than one tap unfolds into its full card.
 */
export function MobileNotices({
  port: given,
  syncState,
  onClose,
  onOpenSync,
}: {
  port?: SyncPort
  syncState: RefreshSync["state"]
  onClose: () => void
  onOpenSync: () => void
}) {
  const { t } = useTranslation()
  const port = React.useMemo(() => given ?? resolveSyncPort(), [given])
  const centre = useNoticesCentre()
  const journal = useNoticeJournalStore((state) => state.entries)
  const clearJournal = useNoticeJournalStore((state) => state.clear)
  const { context, error } = useNoticeCardContext(port, onClose, onOpenSync)
  const [showAll, setShowAll] = React.useState(false)
  const entries = [...centre.decision, ...centre.warning]
  const shownJournal = showAll ? journal : journal.slice(0, JOURNAL_PREVIEW)

  const local = syncState === "local" || syncState === "checking"
  const SyncIcon = local ? Cloud : syncState === "problem" ? CloudOff : RefreshCw
  const syncTitle = local
    ? t("settings.tabs.sync")
    : syncState === "synced"
      ? t("mobile.sync.synced")
      : syncState === "problem"
        ? t("mobile.sync.problem")
        : t("mobile.sync.syncing")
  const syncSub = local
    ? t("mobile.sync.notConfigured")
    : syncState === "synced"
      ? t("mobile.sync.syncedSub")
      : syncState === "problem"
        ? t("mobile.sync.problemSub")
        : t("mobile.sync.syncingSub")

  return (
    <div className="amby-mobile-notices" data-mobile-notices="">
      <div className="amby-mobile-notices-head">
        <Button
          type="button"
          variant="custom"
          className="amby-mobile-pill amby-mobile-sync-pill"
          data-mobile-action="open-sync-settings"
          data-sync-state={syncState}
          onClick={() => {
            onClose()
            onOpenSync()
          }}
        >
          <SyncIcon />
          <PillText title={syncTitle} sub={syncSub} />
          <ChevronRight />
        </Button>
        <Button
          type="button"
          variant="custom"
          className="amby-mobile-pill-round"
          aria-label={t("common.close")}
          onClick={onClose}
        >
          <X />
        </Button>
      </div>

      <div className="amby-mobile-pill-stack" data-anchor="top">
        {error && <NoticeLine role="alert" text={error} />}
        {entries.map((entry) => (
          <EntryPill key={entry.id} entry={entry} context={context} />
        ))}
        {shownJournal.map((entry) => (
          <JournalPill key={entry.id} entry={entry} leave={onClose} />
        ))}
        {journal.length > JOURNAL_PREVIEW && (
          <Button
            type="button"
            variant="custom"
            className="amby-mobile-pill"
            onClick={() => setShowAll((value) => !value)}
          >
            {showAll
              ? t("notices.centre.collapse")
              : t("notices.centre.showAll", { count: journal.length })}
          </Button>
        )}
        {journal.length > 0 && (
          <Button
            type="button"
            variant="custom"
            className="amby-mobile-pill"
            onClick={clearJournal}
          >
            {t("notices.centre.clear")}
          </Button>
        )}
        {entries.length === 0 && journal.length === 0 && (
          <p data-testid="notices-empty" className="amby-mobile-pill">
            {t("notices.centre.journalEmpty")}
          </p>
        )}
      </div>
    </div>
  )
}

function PillText({ title, sub }: { title: string; sub: string }) {
  return (
    <span className="amby-mobile-pill-text">
      <span className="amby-mobile-pill-title">{title}</span>
      <span className="amby-mobile-pill-sub">{sub}</span>
    </span>
  )
}

function EntryPill({ entry, context }: { entry: CentreEntry; context: RowContext }) {
  const { t, i18n } = useTranslation()
  const [open, setOpen] = React.useState(false)
  const openCompare = useSyncNoticesStore((state) => state.openCompare)
  const { title, line } = entryWords(entry, t, i18n.language)
  const appData = entry.conflict ? appDataConflictKind(entry.conflict.originalPath) : null
  // A card that can be hidden, closed or decided in place needs its own buttons.
  const unfolds =
    entry.section === "warning" ||
    Boolean(appData) ||
    entry.kind === "app-notice" ||
    (entry.kind === "note-card" && entry.card === "property-failed")
  if (open)
    return (
      <div className="amby-mobile-notice-card">
        <EntryCard entry={entry} context={context} />
      </div>
    )
  return (
    <Button
      type="button"
      variant="custom"
      className="amby-mobile-pill"
      data-testid="notices-pill"
      data-kind={entry.kind}
      onClick={() => {
        if (unfolds) return setOpen(true)
        context.leave()
        if (entry.action.kind === "note") requestOpenNote({ id: entry.action.id })
        else if (entry.action.kind === "compare") openCompare(entry.action.conflictId)
        else context.openSync()
      }}
    >
      {entry.level === "info" ? <Bell /> : <TriangleAlert data-level={entry.level} />}
      <PillText title={title || (entry.name ?? "")} sub={line} />
    </Button>
  )
}

function JournalPill({ entry, leave }: { entry: JournalEntry; leave: () => void }) {
  const { t, i18n } = useTranslation()
  const [open, setOpen] = React.useState(false)
  const unfolds = canRestore(entry) || canUndo(entry) || entry.kind === "updateFailed"
  if (open)
    return (
      <ul className="amby-mobile-notice-card">
        <JournalRow entry={entry} leave={leave} />
      </ul>
    )
  return (
    <Button
      type="button"
      variant="custom"
      className="amby-mobile-pill"
      data-testid="notices-pill"
      data-kind={entry.kind}
      onClick={() => {
        if (unfolds) return setOpen(true)
        if (!entry.target) return
        leave()
        requestOpenNote({ path: entry.target })
      }}
    >
      {entry.kind === "updateFailed" ? <Download /> : <CircleCheck />}
      <PillText title={journalWords(entry, t)} sub={formatWhen(entry.at, i18n.language)} />
    </Button>
  )
}
