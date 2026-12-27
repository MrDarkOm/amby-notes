import * as React from "react"
import { useTranslation } from "react-i18next"
import { ChevronDown, ChevronUp, GitCompare, History } from "lucide-react"
import { motion, useReducedMotion } from "motion/react"

import { Button } from "@/components/ui/button"
import { errorType, logger } from "@/lib/logger"
import { flushAutosaveGeneration } from "../autosave/autosave-lifecycle"
import { relativeToVault } from "../editor/document-breadcrumbs-utils"
import { conflictName } from "../sync/conflict-outcome"
import { restoreArchivedNote } from "../sync/restore-archived-note"
import { requestOpenPanel } from "../panel-navigation"
import { conflictForPath, useSyncNoticesStore } from "../sync/use-sync-notices-store"
import { useDocStore } from "../use-doc-store"
import { useVaultStore } from "../use-vault-store"
import { NoticeLevelIcon } from "../notices/notice-level"
import { mostSeriousNoticeLevel, noticeIsUrgent, noticeSeverityRank } from "../notices/notice-look"
import { motionTransitions } from "@/lib/motion-config"
import { Card, type Notice } from "./notice-card"
import { usePropertyNotices } from "./property-notices"
import { usePropertyMoveRetryStore } from "../file-actions/property-move-retry-store"
import { useNoteNoticesStore } from "./use-note-notices-store"

/** How long the pill says the title of a new notice before it rests as a circle, in milliseconds. */
export const NOTICE_TITLE_MS = 6_000

export interface NoteNoticesProps {
  document: {
    id: string
    path: string
    externallyDeleted?: boolean
    externallyArchived?: boolean
  }
  /** The key of the warning about the note's properties or Live admission, if any. */
  warningKey: string | null
  /** Whether the open text can be written back after the file was deleted. */
  canRestoreDeleted?: boolean
  onRestoreDeleted?: () => void | Promise<void>
  onCloseTab?: () => void
}

/**
 * The notices of a note above its bottom bar (docs/sync-plan.md, stage Э4б К3): a bulb with the number
 * and a stack of cards. Every warning that used to be a strip above the note is a card here, with the
 * same buttons. Urgent cards open the stack by themselves; a card goes away when its question is decided.
 */
export function NoteNotices(props: NoteNoticesProps) {
  return <NoteNoticesOf key={props.document.id} {...props} />
}

function NoteNoticesOf({
  document,
  warningKey,
  canRestoreDeleted = false,
  onRestoreDeleted,
  onCloseTab,
}: NoteNoticesProps) {
  const { t } = useTranslation()
  const vault = useVaultStore((state) => state.vault)
  const conflicts = useSyncNoticesStore((state) => state.conflicts)
  const openCompare = useSyncNoticesStore((state) => state.openCompare)
  const relative = vault ? relativeToVault(document.path, vault).normalize("NFC") : null
  const remoteDeleted = useSyncNoticesStore((state) =>
    relative ? state.remoteDeleted.includes(relative) : false,
  )
  const outcomes = useSyncNoticesStore((state) => state.outcomes)
  const dismissOutcome = useSyncNoticesStore((state) => state.dismissOutcome)
  const conflictOutcomes = outcomes.filter((item) => item.path === relative)
  const externalConflict = useDocStore((state) => state.externalConflicts[document.id])
  const openConflictDialog = useDocStore((state) => state.openConflictDialog)
  const saveFailed = useNoteNoticesStore((state) => Boolean(state.saveFailed[document.id]))
  const layerConflict = useNoteNoticesStore((state) => state.layerConflicts[document.id])
  const propertyFailed = useNoteNoticesStore((state) => Boolean(state.propertyFailed[document.id]))
  const recoveryProblem = useNoteNoticesStore((state) => state.recoveryProblems[document.id])
  const draftOffer = useNoteNoticesStore((state) => state.draftOffers[document.id])
  const revision = useDocStore((state) => state.openDocs[document.id]?.revision)
  const deleteRefused = useNoteNoticesStore((state) => state.deleteRefused[document.id])
  const moveRefused = useNoteNoticesStore((state) => state.moveRefused[document.id])
  const layerRefused = useNoteNoticesStore((state) => state.layerRefused[document.id])
  const mediaRefused = useNoteNoticesStore((state) => state.mediaRefused[document.id])
  const restored = useNoteNoticesStore((state) =>
    relative ? state.restored.includes(relative) : false,
  )
  const merged = useNoteNoticesStore((state) =>
    relative ? state.merged.includes(relative) : false,
  )

  const propertyMoveRetry = usePropertyMoveRetryStore((state) => state.failed[document.id])
  const [retryingPropertyMove, setRetryingPropertyMove] = React.useState(false)
  const [restoringDeleted, setRestoringDeleted] = React.useState(false)
  const [deletedRestoreError, setDeletedRestoreError] = React.useState(false)
  React.useEffect(() => {
    setDeletedRestoreError(false)
    setRestoringDeleted(false)
  }, [document.externallyDeleted])

  const [restoringArchived, setRestoringArchived] = React.useState(false)
  const [archivedRestoreError, setArchivedRestoreError] = React.useState(false)
  const restoreArchived = async () => {
    if (restoringArchived || !vault) return
    setRestoringArchived(true)
    setArchivedRestoreError(false)
    try {
      await restoreArchivedNote(vault, document.id)
    } catch (error) {
      logger.warn("sync.restore_remote_deleted_failed", { errorType: errorType(error) })
      setArchivedRestoreError(true)
    } finally {
      setRestoringArchived(false)
    }
  }

  const restoreDeleted = async () => {
    if (!onRestoreDeleted || restoringDeleted) return
    setRestoringDeleted(true)
    setDeletedRestoreError(false)
    try {
      await onRestoreDeleted()
    } catch {
      setDeletedRestoreError(true)
    } finally {
      setRestoringDeleted(false)
    }
  }

  const notices: Notice[] = []
  const propertyNotices = usePropertyNotices(document.id)
  const found = vault ? conflictForPath(conflicts, vault, document.path) : null
  if (found) {
    notices.push({
      id: `sync-conflict:${found.conflict.id}`,
      card: (
        <Card
          key="sync-conflict"
          testId="note-notice-sync-conflict"
          level="decision"
          title={t(
            found.conflict.kind === "bothCreated"
              ? "sync.vault.conflicts.createdTitle"
              : "sync.vault.conflicts.editedTitle",
            { name: conflictName(found.conflict.originalPath) },
          )}
          lines={[t("sync.vault.conflicts.bothSafe")]}
          actions={
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => openCompare(found.conflict.id)}
            >
              <GitCompare />
              {t("sync.notices.compare")}
            </Button>
          }
        />
      ),
    })
  }
  // What was done after a choice in the comparison (docs/notices.md, section 10): news, not a question.
  for (const outcome of conflictOutcomes) {
    notices.push({
      id: `conflict-outcome:${outcome.conflictId}`,
      card: (
        <Card
          key={`conflict-outcome:${outcome.conflictId}`}
          testId="note-notice-conflict-outcome"
          level="info"
          title={t(`sync.notices.outcome.${outcome.choice}`, { name: outcome.name })}
          actions={
            <>
              {(outcome.choice === "keepCopy" || outcome.choice === "assembled") && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => requestOpenPanel("history")}
                >
                  <History />
                  {t("sync.notices.openHistory")}
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => dismissOutcome(outcome.conflictId)}
              >
                {t("sync.notices.dismiss")}
              </Button>
            </>
          }
        />
      ),
    })
  }
  // The file of the open note is gone (К12): one card, no window. The text is still open and autosave
  // stays paused until the person decides: "Вернуть" saves it at the old path, "Закрыть заметку" closes
  // the tab. The reason says which computer did it; a deletion on another one steps in front.
  if (document.externallyArchived) {
    // К13: the file went into the archive on another computer. The tab keeps the text; "Вернуть из архива"
    // brings the file back by К6 (no replacing), "Закрыть заметку" closes the tab.
    notices.push({
      id: "archived-elsewhere",
      card: (
        <Card
          key="archived-elsewhere"
          testId="note-notice-archived-elsewhere"
          level="decision"
          title={t("sync.notices.archivedElsewhere")}
          error={archivedRestoreError ? t("sync.notices.restoreArchivedFailed") : null}
          actions={
            <>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={restoringArchived}
                onClick={() => void restoreArchived()}
              >
                {restoringArchived
                  ? t("sync.notices.restoring")
                  : t("sync.notices.restoreArchived")}
              </Button>
              {onCloseTab && (
                <Button type="button" size="sm" variant="outline" onClick={onCloseTab}>
                  {t("noteNotices.closeNote")}
                </Button>
              )}
            </>
          }
        />
      ),
    })
  } else if (remoteDeleted || document.externallyDeleted) {
    notices.push({
      id: remoteDeleted ? "remote-deleted" : "external-deleted",
      card: (
        <Card
          key={remoteDeleted ? "remote-deleted" : "external-deleted"}
          testId={remoteDeleted ? "note-notice-remote-deleted" : "note-notice-deleted"}
          level="decision"
          title={t(remoteDeleted ? "sync.notices.remoteDeleted" : "conflict.deletedBannerTitle")}
          error={deletedRestoreError ? t("conflict.restoreFailed") : null}
          actions={
            <>
              {canRestoreDeleted && onRestoreDeleted && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={restoringDeleted}
                  onClick={() => void restoreDeleted()}
                >
                  {restoringDeleted ? t("sync.notices.restoring") : t("sync.notices.restore")}
                </Button>
              )}
              {onCloseTab && (
                <Button type="button" size="sm" variant="outline" onClick={onCloseTab}>
                  {t("noteNotices.closeNote")}
                </Button>
              )}
            </>
          }
        />
      ),
    })
  }
  if (externalConflict && !document.externallyDeleted) {
    notices.push({
      id: "external-change",
      card: (
        <Card
          key="external-change"
          testId="note-notice-external-change"
          level="decision"
          title={t("conflict.pausedAutosaveBannerTitle")}
          lines={[t("conflict.pausedAutosaveBannerDescription")]}
          actions={
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => openConflictDialog(document.id)}
            >
              {t("conflict.resolveConflict")}
            </Button>
          }
        />
      ),
    })
  }
  if (layerConflict && !document.externallyDeleted) {
    notices.push({
      id: "layer-change",
      card: (
        <Card
          key="layer-change"
          testId="note-notice-layer-change"
          level="decision"
          title={t("conflict.pausedAutosaveBannerTitle")}
          lines={[t("conflict.pausedAutosaveBannerDescription")]}
          actions={
            <Button type="button" size="sm" variant="outline" onClick={layerConflict.ask}>
              {t("conflict.resolveConflict")}
            </Button>
          }
        />
      ),
    })
  }
  if (saveFailed) {
    notices.push({
      id: "save-failed",
      card: (
        <Card
          key="save-failed"
          testId="note-notice-save-failed"
          level="danger"
          title={t("noteNotices.saveFailedTitle")}
          lines={[t("noteNotices.saveFailedDescription")]}
          actions={
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                // Like the save shortcut: the editor hands over its text, then the queue writes again.
                window.dispatchEvent(new Event("amby:manual-save"))
                void flushAutosaveGeneration(useVaultStore.getState().generation).catch((error) =>
                  logger.warn("note_notice.save_now_failed", { errorType: errorType(error) }),
                )
              }}
            >
              {t("noteNotices.saveNow")}
            </Button>
          }
        />
      ),
    })
  }
  if (propertyFailed) {
    notices.push({
      id: "property-failed",
      card: (
        <Card
          key="property-failed"
          testId="note-notice-property-failed"
          level="danger"
          title={t("noteNotices.properties.saveFailed")}
          actions={
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => useNoteNoticesStore.getState().setPropertyFailed(document.id, null)}
            >
              {t("notices.centre.close")}
            </Button>
          }
        />
      ),
    })
  }
  // The copy for a crash could not be written or read: the note itself is fine, only the safety net is thin.
  if (recoveryProblem) {
    notices.push({
      id: `recovery-${recoveryProblem}-failed`,
      card: (
        <Card
          key={`recovery-${recoveryProblem}-failed`}
          testId={`note-notice-recovery-${recoveryProblem}-failed`}
          level="warning"
          title={t(`noteNotices.recovery.${recoveryProblem}FailedTitle`)}
          lines={[
            // "Saved as usual" would contradict the card that says the note could not be saved.
            recoveryProblem === "write" && saveFailed
              ? t("noteNotices.recovery.writeFailedUnsavedLine")
              : t(`noteNotices.recovery.${recoveryProblem}FailedLine`),
          ]}
        />
      ),
    })
  }
  // The note went into a database and its properties were not carried over: they are still in the note.
  if (propertyMoveRetry) {
    notices.push({
      id: "properties-to-database",
      card: (
        <Card
          key="properties-to-database"
          testId="note-notice-properties-to-database"
          level="warning"
          title={t("noteNotices.propertiesToDatabase.title")}
          lines={[t("noteNotices.propertiesToDatabase.line")]}
          actions={
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={retryingPropertyMove}
              onClick={() => {
                setRetryingPropertyMove(true)
                void propertyMoveRetry.retry().finally(() => setRetryingPropertyMove(false))
              }}
            >
              {retryingPropertyMove
                ? t("noteNotices.propertiesToDatabase.busy")
                : t("noteNotices.propertiesToDatabase.action")}
            </Button>
          }
        />
      ),
    })
  }
  if (deleteRefused) {
    const close = () => useNoteNoticesStore.getState().setDeleteRefused(document.id, null)
    const { retryArchive } = deleteRefused
    notices.push({
      id: "delete-refused",
      card: (
        <Card
          key="delete-refused"
          testId="note-notice-delete-refused"
          level="warning"
          title={t(
            deleteRefused.archive
              ? "noteNotices.archiveFailedTitle"
              : "noteNotices.deleteFailedTitle",
          )}
          lines={[t(deleteRefused.lineKey)]}
          actions={
            <>
              {retryArchive && (
                <Button type="button" size="sm" onClick={() => void retryArchive()}>
                  {t("workspace.archive")}
                </Button>
              )}
              <Button type="button" size="sm" variant="outline" onClick={close}>
                {t("common.close")}
              </Button>
            </>
          }
        />
      ),
    })
  }
  if (moveRefused) {
    notices.push({
      id: "move-refused",
      card: (
        <Card
          key="move-refused"
          testId="note-notice-move-refused"
          level="warning"
          title={t("noteNotices.moveFailedTitle")}
          lines={[t(moveRefused.lineKey)]}
          actions={
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => useNoteNoticesStore.getState().setMoveRefused(document.id, null)}
            >
              {t("common.close")}
            </Button>
          }
        />
      ),
    })
  }
  if (layerRefused) {
    notices.push({
      id: "layer-refused",
      card: (
        <Card
          key="layer-refused"
          testId="note-notice-layer-refused"
          level="warning"
          title={t(layerRefused.titleKey, layerRefused.params)}
          lines={[t(layerRefused.lineKey)]}
          actions={
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => useNoteNoticesStore.getState().setLayerRefused(document.id, null)}
            >
              {t("common.close")}
            </Button>
          }
        />
      ),
    })
  }
  if (mediaRefused) {
    notices.push({
      id: `media-refused:${mediaRefused.serial}`,
      card: (
        <Card
          key="media-refused"
          testId="note-notice-media-refused"
          level="warning"
          title={t(mediaRefused.titleKey)}
          lines={[t(mediaRefused.lineKey)]}
          actions={
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => useNoteNoticesStore.getState().setMediaRefused(document.id, null)}
            >
              {t("common.close")}
            </Button>
          }
        />
      ),
    })
  }
  if (draftOffer) {
    notices.push({
      id: "draft",
      card: (
        <Card
          key="draft"
          testId="note-notice-draft"
          level="decision"
          title={t("noteNotices.draftTitle")}
          lines={[
            // Claimed only when both revisions are known and differ.
            t(
              draftOffer.baseRevision && revision && draftOffer.baseRevision !== revision
                ? "noteNotices.draftChangedDescription"
                : "noteNotices.draftDescription",
            ),
          ]}
          actions={
            <>
              <Button type="button" size="sm" onClick={draftOffer.accept}>
                {t("noteNotices.draftRestore")}
              </Button>
              <Button type="button" size="sm" variant="outline" onClick={draftOffer.reject}>
                {t("noteNotices.draftDiscard")}
              </Button>
            </>
          }
        />
      ),
    })
  }
  if (warningKey) {
    // A lost id switches the properties off for good: the person decides what to do. The other
    // warnings about the header only limit what the note can do.
    const warningLevel = warningKey === "workspace.identityReadOnly" ? "decision" : "warning"
    notices.push({
      id: `warning:${warningKey}`,
      card: (
        <Card
          key="warning"
          testId="note-notice-warning"
          level={warningLevel}
          title={t(warningKey)}
        />
      ),
    })
  }
  // The program merged the edits of two computers by itself (docs/notices.md, section 12): it says so,
  // quietly, and shows where the earlier version is.
  if (merged && relative) {
    notices.push({
      id: "merged",
      card: (
        <Card
          key="merged"
          testId="note-notice-merged"
          level="info"
          title={t("noteNotices.mergedTitle")}
          lines={[t("noteNotices.mergedLine")]}
          actions={
            <>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => requestOpenPanel("history")}
              >
                <History />
                {t("sync.notices.openHistory")}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => useNoteNoticesStore.getState().clearMerged(relative)}
              >
                {t("sync.notices.dismiss")}
              </Button>
            </>
          }
        />
      ),
    })
  }
  if (restored && relative) {
    const name = (relative.split("/").pop() ?? relative).replace(/\.md$/iu, "")
    notices.push({
      id: "restored",
      card: (
        <Card
          key="restored"
          testId="note-notice-restored"
          level="info"
          title={t("sync.notices.restoredAfterDeletion", { name })}
          actions={
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => useNoteNoticesStore.getState().clearRestored(relative)}
            >
              {t("sync.notices.dismiss")}
            </Button>
          }
        />
      ),
    })
  }

  notices.push(...propertyNotices)
  // The panel reads from the most serious down (docs/notices.md, section 7); inside one level the order
  // in which the cards were collected stays (the sort is stable).
  notices.sort(
    (a, b) => noticeSeverityRank(a.card.props.level) - noticeSeverityRank(b.card.props.level),
  )

  const reducedMotion = useReducedMotion()
  const [open, setOpen] = React.useState(false)
  const seen = React.useRef<Set<string>>(new Set())
  const urgentKey = notices
    .filter((notice) => noticeIsUrgent(notice.card.props.level))
    .map((notice) => notice.id)
    .join("\u0000")
  React.useEffect(() => {
    const urgent = new Set(urgentKey ? urgentKey.split("\u0000") : [])
    if ([...urgent].some((id) => !seen.current.has(id))) setOpen(true)
    seen.current = urgent
  }, [urgentKey])

  // A new notice says its title for a while; then the pill rests as a circle with the icon of the level.
  // Opening the cards counts as reading them. The mouse or keyboard focus shows the title again.
  const [speaking, setSpeaking] = React.useState(true)
  const [round, setRound] = React.useState(0)
  const [pointed, setPointed] = React.useState(false)
  const [focused, setFocused] = React.useState(false)
  const announced = React.useRef<Set<string>>(new Set())
  const noticeKey = notices.map((notice) => notice.id).join("\u0000")
  React.useEffect(() => {
    const current = new Set(noticeKey ? noticeKey.split("\u0000") : [])
    const fresh = [...current].some((id) => !announced.current.has(id))
    announced.current = current
    if (current.size === 0) {
      // The button is gone and will not report that the pointer or the focus left it.
      setPointed(false)
      setFocused(false)
    }
    if (!fresh) return
    setSpeaking(true)
    setRound((value) => value + 1)
  }, [noticeKey])
  // Apart from the effect above: a notice that goes away must not stop the clock of the others.
  React.useEffect(() => {
    if (!speaking) return
    const timer = setTimeout(() => setSpeaking(false), NOTICE_TITLE_MS)
    return () => clearTimeout(timer)
  }, [speaking, round])
  React.useEffect(() => {
    if (open) setSpeaking(false)
  }, [open, noticeKey])
  const resting = !open && !speaking && !pointed && !focused

  // The panel never grows wider than the note's own area (a narrow column beside the side panels): the
  // bar sits 1rem from its right edge, so the room to the left of that edge is the width minus 2rem.
  const [rootEl, setRootEl] = React.useState<HTMLElement | null>(null)
  const [room, setRoom] = React.useState<number | null>(null)
  React.useEffect(() => {
    const area = rootEl?.closest<HTMLElement>("[data-note-area]")
    if (!area) return
    const measure = () => setRoom(Math.max(0, area.clientWidth - 32))
    measure()
    if (typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(measure)
    observer.observe(area)
    return () => observer.disconnect()
  }, [rootEl])

  if (notices.length === 0) return null
  const topLevel = mostSeriousNoticeLevel(notices.map((notice) => notice.card.props.level))!
  const top = notices.find((notice) => notice.card.props.level === topLevel)!
  const more = notices.length - 1
  const frameStyle = room === null ? undefined : { maxWidth: `min(${room}px, calc(100vw - 3rem))` }
  // The inline width replaces the one of the class, so the pill repeats its own cap.
  const pillStyle =
    room === null ? undefined : { maxWidth: `min(${room}px, 20rem, calc(100vw - 3rem))` }
  const Chevron = open ? ChevronDown : ChevronUp
  const toggle = {
    type: "button" as const,
    "data-testid": "note-notices-strip",
    "data-urgent": noticeIsUrgent(topLevel),
    "data-level": topLevel,
    "aria-label": t("noteNotices.stripLabel", { count: notices.length }),
    title: resting
      ? top.card.props.title
      : t(open ? "noteNotices.stripCollapse" : "noteNotices.stripExpand"),
    "aria-expanded": open,
    onClick: () => {
      setOpen((value) => !value)
      // The button moves away from the mouse, and the browser does not always report it.
      setPointed(false)
    },
    // A finger leaves no hover behind, so only a mouse counts.
    onPointerEnter: (event: React.PointerEvent) => setPointed(event.pointerType === "mouse"),
    onPointerLeave: () => setPointed(false),
    onFocus: (event: React.FocusEvent<HTMLElement>) =>
      setFocused(event.currentTarget.matches(":focus-visible")),
    onBlur: () => setFocused(false),
  }
  return (
    <div
      ref={setRootEl}
      data-testid="note-notices"
      className="pointer-events-none absolute inset-x-0 bottom-2 flex justify-end"
    >
      {/* Its own small element at the right edge of the floating bar of the note, a gap above the bar (it
          never covers the bar's buttons). Folded it is a pill that fits its content; open it is a rounded
          panel: a header row, then the cards, which scroll when there are many. */}
      {open ? (
        <div
          data-testid="note-notices-frame"
          style={frameStyle}
          className="note-notices-panel pointer-events-auto flex w-[min(24rem,calc(100vw-3rem))] max-w-[calc(100vw-3rem)] shrink-0 flex-col overflow-hidden rounded-xl border border-line bg-surface-overlay text-fg shadow-3"
        >
          <Button
            variant="row"
            size={null}
            {...toggle}
            className="h-9 rounded-none px-3 text-xs/[inherit] font-medium select-none hover:bg-surface-hover/40"
          >
            <NoticeLevelIcon level={topLevel} className="size-4 shrink-0" />
            <span className="min-w-0 flex-1 truncate">
              {t("noteNotices.panelTitle", { count: notices.length })}
            </span>
            <Chevron className="size-4 shrink-0 text-fg-muted" aria-hidden="true" />
          </Button>
          <motion.div
            data-testid="note-notices-stack"
            className="flex max-h-[min(55vh,24rem)] flex-col gap-2 overflow-y-auto border-t border-line/60 p-2"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            transition={reducedMotion ? motionTransitions.instant : motionTransitions.panel}
          >
            {notices.map((notice) => notice.card)}
          </motion.div>
        </div>
      ) : (
        <div
          data-testid="note-notices-frame"
          style={pillStyle}
          className="note-notices-pill pointer-events-auto w-fit max-w-[min(20rem,calc(100vw-3rem))] shrink-0 overflow-hidden rounded-full border border-line bg-surface-overlay text-fg shadow-2"
        >
          <Button
            variant="row"
            size={null}
            {...toggle}
            data-resting={resting}
            className="h-7 gap-0 rounded-none px-1.75 text-xs/[inherit] select-none hover:bg-surface-hover/40"
          >
            <NoticeLevelIcon level={topLevel} className="size-3.5 shrink-0" />
            <motion.span
              className="flex min-w-0 items-center gap-1.5 overflow-hidden"
              initial={false}
              animate={resting ? { width: 0, opacity: 0 } : { width: "auto", opacity: 1 }}
              transition={reducedMotion ? motionTransitions.instant : motionTransitions.panel}
            >
              <span className="min-w-0 truncate pl-1.5 font-medium">{top.card.props.title}</span>
              {more > 0 && (
                <span className="shrink-0 text-2xs text-fg-muted">
                  {t("noteNotices.stripMore", { count: more })}
                </span>
              )}
              <Chevron className="size-3.5 shrink-0 text-fg-muted" aria-hidden="true" />
            </motion.span>
          </Button>
        </div>
      )}
    </div>
  )
}
