"use client"

import * as React from "react"
import { useTranslation } from "react-i18next"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { motionTransition } from "@/lib/motion-config"
import { SidebarSearch, type SpotlightCreateAction } from "./sidebar-search"
import { searchScopesFor, topLevelSearchScopes } from "./search-scope"
import { spotlightOriginFrom, spotlightTransition } from "./spotlight-motion"
import { usePluginCommands } from "./plugins/plugin-commands"
import type { TreeItem } from "./sidebar-tree"
import { useWebTabStore } from "./web-tab/web-tab-store"
import type { SearchResult } from "@/lib/storage"

interface SearchModalProps {
  open: boolean
  onClose: () => void
  items: TreeItem[]
  onSelect: (id: string) => void
  onOpenInNewTab?: (id: string) => void
  searchNotes?: (query: string) => Promise<SearchResult[]>
  vault?: string | null
  /** The note or folder open when search starts; its folders are offered as places to search. */
  contextItemId?: string | null
  /** Opened to open a file: every file is listed at once and the last row creates a note. */
  onCreateNote?: () => void
  /** Other things to create, shown as icons next to "Create a new note". */
  createActions?: SpotlightCreateAction[]
  /** The control the window grows out of; it simply fades in when that is not on screen. */
  originSelector?: string
}

export function SearchModal({
  open,
  onClose,
  items,
  onSelect,
  onOpenInNewTab,
  searchNotes,
  vault,
  contextItemId,
  onCreateNote,
  createActions,
  originSelector,
}: SearchModalProps) {
  const { t } = useTranslation()
  // Read once per opening: the places and the origin belong to the moment it was opened.
  const scopes = React.useMemo(
    () => (open ? searchScopesFor(items, contextItemId) : []),
    // Deliberately a snapshot taken when the modal opens; later tree edits must not reshuffle it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [open],
  )
  // Every top folder is offered too; one already listed around the open note is not repeated.
  const folderScopes = React.useMemo(() => {
    if (!open) return []
    const nearby = new Set(scopes.map((scope) => scope.id))
    return topLevelSearchScopes(items).filter((scope) => !nearby.has(scope.id))
    // `items` is left out on purpose: the list is fixed for one opening, like `scopes`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, scopes])
  const vaultName =
    vault
      ?.replace(/[\\/]+$/u, "")
      .split(/[\\/]/u)
      .pop() || undefined
  const origin = React.useMemo(
    () => (open ? spotlightOriginFrom(originSelector) : null),
    // The origin element is measured once when the modal opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [open],
  )

  function handleSelect(id: string) {
    onSelect(id)
    onClose()
  }

  function handleOpenInNewTab(id: string) {
    onOpenInNewTab?.(id)
    onClose()
  }

  function handleCreateNote() {
    onClose()
    onCreateNote?.()
  }

  const closingCreateActions = React.useMemo(
    () =>
      createActions?.map((action) => ({
        ...action,
        run: () => {
          onClose()
          action.run()
        },
      })),
    [createActions, onClose],
  )

  const openWebPage = useWebTabStore((state) => state.openWebPage)
  const handleOpenAddress = openWebPage
    ? (address: string) => {
        onClose()
        openWebPage(address)
      }
    : undefined

  const closingCommands = usePluginCommands()
    .filter((command) => command.enabled)
    .map((command) => ({
      ...command,
      run: () => {
        onClose()
        command.run()
      },
    }))

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent
        showCloseButton={false}
        onEscapeKeyDown={(event) => {
          // Radix sees Escape before the field does: with a query typed, the first Escape only
          // clears it (the field handles that) and the window stays open.
          const target = event.target
          if (target instanceof HTMLInputElement && target.value) event.preventDefault()
        }}
        style={{ transformOrigin: origin ?? "50% 0" }}
        initial={{ opacity: 0, scale: origin ? 0.06 : 0.96, x: "-50%", y: 0 }}
        transition={motionTransition(spotlightTransition)}
        className="top-[14%] left-1/2 w-[640px] max-w-[calc(100%-2rem)] translate-y-0 grid-cols-[minmax(0,1fr)] gap-0 overflow-hidden rounded-2xl border-line bg-surface-overlay p-0 shadow-4 sm:max-w-[640px]"
      >
        <DialogTitle className="sr-only">{t("search.title")}</DialogTitle>
        <SidebarSearch
          items={items}
          onSelect={handleSelect}
          onOpenInNewTab={onOpenInNewTab ? handleOpenInNewTab : undefined}
          searchNotes={searchNotes}
          vault={vault}
          scopes={scopes}
          folderScopes={folderScopes}
          vaultName={vaultName}
          onCreateNote={onCreateNote ? handleCreateNote : undefined}
          createActions={closingCreateActions}
          commands={closingCommands}
          onOpenAddress={handleOpenAddress}
        />
      </DialogContent>
    </Dialog>
  )
}
