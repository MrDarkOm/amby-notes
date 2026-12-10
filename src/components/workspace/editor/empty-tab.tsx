import { Button } from "@/components/ui/button"
import { Kbd } from "@/components/ui/primitives"
import * as React from "react"
import {
  BookOpen,
  Database,
  Feather,
  FileText,
  FolderOpen,
  Globe2,
  LayoutGrid,
  PenLine,
  Search,
} from "lucide-react"
import { useTranslation } from "react-i18next"
import { formatShortcut } from "../keyboard-shortcuts"
import { useSettingsStore } from "../use-settings-store"
import { useEmptyTabSections, type EmptyTabActionContext } from "@/lib/modules/host"

interface EmptyTabProps {
  /** No vault is open: the only thing to offer is opening one. */
  hasVault: boolean
  onNewNote?: () => void
  onNewDatabase?: () => void
  onNewCanvas?: () => void
  onNewSketch?: () => void
  onQuickOpen?: () => void
  onOpenVault?: () => void
  /** Host context handed to plugin-contributed empty-tab actions. */
  pluginActionContext?: EmptyTabActionContext
  /** Offered, under their own heading, only while the creative module is on (legacy direct prop). */
  creative?: {
    onNewStory: () => void
    onNewUniverse: () => void
    onOpenWorkshop: () => void
  }
}

interface Action {
  id: string
  label: string
  icon: React.ComponentType<{ className?: string }>
  shortcut?: string
  run: () => void
}

/** A shortcut as keycaps: "⌘ N" on a Mac, "Ctrl + N" elsewhere. */
function keycaps(binding: string): string {
  const mac = typeof navigator !== "undefined" && /Mac/i.test(navigator.platform)
  const text = formatShortcut(binding, mac)
  return mac ? text.split(" + ").join(" ") : text
}

/**
 * What a tab with no file shows: the few things one does next, each with its shortcut. Only the
 * actions whose module is on and whose handler exists are offered.
 */
export function EmptyTab({
  hasVault,
  onNewNote,
  onNewDatabase,
  onNewCanvas,
  onNewSketch,
  onQuickOpen,
  onOpenVault,
  pluginActionContext,
  creative,
}: EmptyTabProps) {
  const { t } = useTranslation()
  const shortcuts = useSettingsStore((state) => state.prefs.shortcuts)
  const contributedSections = useEmptyTabSections()

  const actions: Action[] = []
  if (!hasVault) {
    if (onOpenVault) {
      actions.push({
        id: "vault",
        label: t("docEditor.openVault"),
        icon: FolderOpen,
        run: onOpenVault,
      })
    }
  } else {
    if (onNewNote) {
      actions.push({
        id: "note",
        label: t("docEditor.empty.newNote"),
        icon: FileText,
        shortcut: shortcuts.newNote,
        run: onNewNote,
      })
    }
    if (onNewDatabase) {
      actions.push({
        id: "database",
        label: t("docEditor.empty.newDatabase"),
        icon: Database,
        run: onNewDatabase,
      })
    }
    if (onNewCanvas) {
      actions.push({
        id: "canvas",
        label: t("docEditor.empty.newCanvas"),
        icon: LayoutGrid,
        run: onNewCanvas,
      })
    }
    if (onNewSketch) {
      actions.push({
        id: "sketch",
        label: t("docEditor.empty.newSketch"),
        icon: PenLine,
        run: onNewSketch,
      })
    }
    if (onQuickOpen) {
      actions.push({
        id: "open",
        label: t("docEditor.empty.goToFile"),
        icon: Search,
        shortcut: shortcuts.quickOpen,
        run: onQuickOpen,
      })
    }
  }

  const creativeActions: Action[] =
    hasVault && creative
      ? [
          {
            id: "story",
            label: t("docEditor.empty.newStory"),
            icon: BookOpen,
            run: creative.onNewStory,
          },
          {
            id: "universe",
            label: t("docEditor.empty.newUniverse"),
            icon: Globe2,
            run: creative.onNewUniverse,
          },
          {
            id: "workshop",
            label: t("docEditor.empty.openWorkshop"),
            icon: Feather,
            run: creative.onOpenWorkshop,
          },
        ]
      : []

  const renderAction = ({ id, label, icon: Icon, shortcut, run }: Action) => (
    <Button
      variant="outline"
      size={null}
      key={id}
      type="button"
      onClick={run}
      className="w-full gap-3 rounded-full border-line/70 bg-surface-raised px-4 py-3 text-sm text-fg hover:border-accent/40 hover:bg-surface-hover/40 h-auto min-w-0 shrink text-left whitespace-normal justify-start shadow-none dark:border-line/70 dark:bg-surface-raised dark:hover:bg-surface-hover/40"
    >
      <Icon className="size-4 shrink-0" />
      <span className="min-w-0 flex-1">{label}</span>
      {shortcut && (
        <Kbd className="shrink-0 rounded-full bg-surface-hover px-2.5 py-0.5 font-sans text-xs text-fg-muted border-0 leading-[inherit]">
          {keycaps(shortcut)}
        </Kbd>
      )}
    </Button>
  )

  const pluginSections =
    hasVault && pluginActionContext
      ? contributedSections
          .filter((section) => section.actions.length > 0)
          .map((section) => ({
            id: section.id,
            title: t(section.titleKey),
            actions: section.actions.map((action) => ({
              id: action.id,
              label: t(action.labelKey),
              icon: action.icon,
              run: () => action.run(pluginActionContext),
            })),
          }))
      : []

  return (
    <div className="flex flex-1 flex-col items-center justify-center overflow-y-auto px-6 py-6">
      <div className="flex w-full max-w-xs flex-col gap-2.5">{actions.map(renderAction)}</div>
      {creativeActions.length > 0 && (
        <div className="mt-7 flex w-full max-w-xs flex-col gap-2.5">
          <p className="px-2 text-2xs font-medium uppercase tracking-wide text-fg-muted">
            {t("docEditor.empty.creative")}
          </p>
          {creativeActions.map(renderAction)}
        </div>
      )}
      {pluginSections.map((section) => (
        <div key={section.id} className="mt-7 flex w-full max-w-xs flex-col gap-2.5">
          <p className="px-2 text-2xs font-medium uppercase tracking-wide text-fg-muted">
            {section.title}
          </p>
          {section.actions.map(renderAction)}
        </div>
      ))}
    </div>
  )
}
