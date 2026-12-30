import type { TFunction } from "i18next"
import type { JournalEntry } from "@/lib/notices/notice-journal"
import { formatSize } from "@/lib/sync/format-size"
import type { CentreEntry } from "./centre-entries"
import { stopTitle } from "./stop-words"

/** The title, the one line under it and the main button of a record (docs/notices.md, section 10). */
export function entryWords(
  entry: CentreEntry,
  t: TFunction,
  language: string,
): { title: string; line: string; button: string | null } {
  const name = entry.name ?? ""
  switch (entry.kind) {
    case "sync-stop": {
      const { key, params } = entry.stop
        ? stopTitle(entry.stop)
        : { key: "notices.centre.stopUnknown", params: { count: 0 } }
      return {
        title: t(key, params ?? {}),
        line: t("notices.centre.stopLine"),
        button: t("notices.centre.openSyncSettings"),
      }
    }
    case "sync-conflict":
      return {
        title: t(
          entry.conflict?.kind === "bothCreated"
            ? "sync.vault.conflicts.createdTitle"
            : "sync.vault.conflicts.editedTitle",
          { name },
        ),
        line: t("sync.vault.conflicts.bothSafe"),
        button: t("sync.notices.compare"),
      }
    case "note-card":
      return {
        title: t(`notices.centre.note.${entry.card}.title`, { name }),
        line: t(`notices.centre.note.${entry.card}.line`),
        button: t("notices.centre.openNote"),
      }
    case "closed-save-failed":
      return {
        title: t("notices.centre.closedSaveFailed", { name }),
        line: t("notices.centre.closedSaveFailedLine"),
        button: t("notices.centre.open"),
      }
    case "limit-too-large":
      return {
        title: t("notices.centre.tooLarge", { count: entry.count ?? 0 }),
        line: t("notices.centre.tooLargeLine", {
          limit: formatSize(entry.maxBytes ?? 0, language),
        }),
        button: t("notices.centre.show"),
      }
    case "limit-quota-full":
      return {
        title: t("notices.centre.quotaFull"),
        line: t("notices.centre.quotaFullLine"),
        button: null,
      }
    case "limit-subscription-required":
      return {
        title: t("notices.centre.subscriptionRequired"),
        line: t("notices.centre.subscriptionRequiredLine"),
        button: null,
      }
    case "item-errors":
      return {
        title: t("notices.centre.itemErrors", { count: entry.count ?? 0 }),
        line: t("notices.centre.itemErrorsLine"),
        button: t("notices.centre.show"),
      }
    case "app-notice":
      return {
        title: entry.appNotice ? t(entry.appNotice.titleKey, entry.appNotice.params ?? {}) : "",
        line: entry.appNotice ? t(entry.appNotice.lineKey) : "",
        button: entry.appNotice?.action ? t(entry.appNotice.action.labelKey) : null,
      }
    default:
      return { title: "", line: "", button: null }
  }
}

/** What an entry of the journal says, in the language of the person now. */
export function journalWords(entry: JournalEntry, t: TFunction): string {
  const name = entry.params.name ?? ""
  switch (entry.kind) {
    case "restored":
      return t("sync.notices.restoredAfterDeletion", { name })
    case "conflictOutcome":
      return t(`sync.notices.outcome.${entry.params.choice ?? "keepBoth"}`, { name })
    case "merged":
      return t("notices.journal.merged", { name })
    case "backupReady":
      return entry.params.what === "properties"
        ? t("notices.journal.propertiesBackup", { name })
        : t("notices.journal.backupReady")
    case "renamedWithLinks":
    case "movedWithLinks":
      return t(`notices.journal.${entry.kind}`, { name, count: Number(entry.params.count ?? 0) })
    case "movedManyWithLinks":
      return t("notices.journal.movedManyWithLinks", {
        items: entry.params.items ?? "",
        count: Number(entry.params.count ?? 0),
      })
    case "notesMerged":
      return t("notices.journal.notesMerged", {
        source: entry.params.source ?? "",
        target: entry.params.target ?? "",
      })
    case "updateFailed":
      // With a version, the update was found and could not be installed; without one, the check failed.
      return entry.params.version
        ? t("notices.journal.updateInstallFailed", { version: entry.params.version })
        : t("notices.journal.updateFailed")
    default:
      return t("notices.journal.unknown")
  }
}

export function formatWhen(at: number, language: string): string {
  const date = new Date(at)
  const today = new Date()
  const sameDay = date.toDateString() === today.toDateString()
  return new Intl.DateTimeFormat(
    language,
    sameDay
      ? { hour: "2-digit", minute: "2-digit" }
      : { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" },
  ).format(date)
}
