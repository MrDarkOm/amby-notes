"use client"

import { flattenTree } from "./sidebar-search-tree"
import { Kbd } from "@/components/ui/primitives"
import { IconButton } from "@/components/ui/icon-button"
import { Button } from "@/components/ui/button"
import * as React from "react"
import {
  Globe,
  Check,
  ChevronDown,
  Folder,
  Hash,
  Plus,
  Search,
  SquareTerminal,
  X,
} from "lucide-react"
import type { LucideIcon } from "lucide-react"
import { useTranslation } from "react-i18next"
import { motion } from "motion/react"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { motionTransition } from "@/lib/motion-config"
import { cn } from "@/lib/utils"
import type { SearchResult as StorageSearchResult } from "@/lib/storage"
import type { TreeItem } from "./sidebar-tree"
import { TreeItemIcon } from "./tree/tree-icons"
import { formatShortcut } from "./keyboard-shortcuts"
import { caseInsensitiveRange } from "./search-text"
import { isInSearchScope, type SearchScope } from "./search-scope"
import { searchedAddress, webSearchAddress } from "./web-tab/web-tab"
import { useSettingsStore } from "./use-settings-store"
import { rankQuickOpenFiles } from "./quick-open-utils"
import { spotlightResizeTransition } from "./spotlight-motion"
import { isEnterKey } from "@/lib/keyboard"

interface SearchResult {
  item: TreeItem
  path: string
  /** `item` comes from the names in the tree; the others from the search index. */
  matchType: "item" | "name" | "content" | "tag"
  snippet?: string
}

/** Something else the window can create, shown as an icon next to "Create a new note". */
export interface SpotlightCreateAction {
  id: string
  label: string
  icon: LucideIcon
  run: () => void
}

export interface SpotlightCommand {
  key: string
  title: string
  pluginName: string
  icon?: React.ComponentType<{ className?: string }>
  shortcut: string | null
  run: () => void
}

/** What a search is narrowed to; `tag` searches tags instead of names and text. */
type SearchKind = "all" | "file" | "folder" | "database" | "canvas" | "sketch" | "tag"
const KINDS: SearchKind[] = ["all", "file", "folder", "database", "canvas", "sketch", "tag"]

interface SidebarSearchProps {
  items: TreeItem[]
  onSelect: (id: string) => void
  onOpenInNewTab?: (id: string) => void
  searchNotes?: (query: string) => Promise<StorageSearchResult[]>
  vault?: string | null
  /** Folders around the place search was opened from, nearest first, offered as "where". */
  scopes?: SearchScope[]
  /** The folders at the top of the vault, also offered as "where". */
  folderScopes?: SearchScope[]
  /** Shown in "Everywhere in …", so the vault is not mistaken for a folder of the same name. */
  vaultName?: string
  /**
   * Given when the window was opened to open a file (a new tab, Quick Open): the files are
   * listed before anything is typed, and the last row creates a note.
   */
  onCreateNote?: () => void
  createActions?: SpotlightCreateAction[]
  /** Commands of plugins, listed under the files when their name matches what is typed. */
  commands?: SpotlightCommand[]
  /** Offered for a query that is an address, while the built-in browser is on. */
  onOpenAddress?: (address: string) => void
}

/** Names matched in the tree, shown first and without waiting for the index. */
const NAME_MATCH_LIMIT = 50
/** Items listed before anything is typed when the window was opened to open a file. */
const BROWSE_LIMIT = 100

function highlight(text: string, query: string): React.ReactNode {
  if (!query) return text
  const range = caseInsensitiveRange(text, query)
  if (!range) return text
  const [start, end] = range
  return (
    <>
      {text.slice(0, start)}
      <mark className="bg-transparent font-semibold text-accent">{text.slice(start, end)}</mark>
      {text.slice(end)}
    </>
  )
}

/** Follows an element's height so the window can grow and shrink smoothly with its content. */
function useContentHeight(ref: React.RefObject<HTMLElement | null>) {
  const [height, setHeight] = React.useState(0)
  React.useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    setHeight(element.offsetHeight)
    const observer = new ResizeObserver(() => setHeight(element.offsetHeight))
    observer.observe(element)
    return () => observer.disconnect()
  }, [ref])
  return height
}

/** Spotlight-style search: one bar, with everything that matches growing under it. */
export function SidebarSearch({
  items,
  onSelect,
  onOpenInNewTab,
  searchNotes,
  vault,
  scopes = [],
  folderScopes = [],
  vaultName,
  onCreateNote,
  createActions = [],
  commands = [],
  onOpenAddress,
}: SidebarSearchProps) {
  const { t } = useTranslation()
  const searchEngine = useSettingsStore((state) => state.prefs.webSearchEngine)
  const browsing = Boolean(onCreateNote)
  const [query, setQuery] = React.useState("")
  const [kind, setKind] = React.useState<SearchKind>("all")
  const [scopeId, setScopeId] = React.useState<string | null>(null)
  const allScopes = React.useMemo(() => [...scopes, ...folderScopes], [scopes, folderScopes])
  const activeScope = allScopes.find((scope) => scope.id === scopeId) ?? null
  const [indexResults, setIndexResults] = React.useState<SearchResult[]>([])
  const [selectedIndex, setSelectedIndex] = React.useState(0)
  const listId = React.useId()
  const [searching, setSearching] = React.useState(false)
  const inputRef = React.useRef<HTMLInputElement>(null)
  const debounceRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  const requestRef = React.useRef(0)
  const listRef = React.useRef<HTMLDivElement>(null)
  const panelRef = React.useRef<HTMLDivElement>(null)
  const panelHeight = useContentHeight(panelRef)
  // Enter pressed before anything matched the current query opens the top result once the
  // index answers.
  const openFirstWhenReadyRef = React.useRef(false)
  const onSelectRef = React.useRef(onSelect)
  onSelectRef.current = onSelect

  const typed = query.trim()
  const tagSearch = kind === "tag" || typed.startsWith("#")
  // What goes to the index: the tag filter searches tags even without a typed "#".
  const indexQuery = kind === "tag" && typed && !typed.startsWith("#") ? `#${typed}` : typed
  const nameQuery = typed.startsWith("#") ? "" : typed

  const allEntries = React.useMemo(() => flattenTree(items), [items])
  const entriesById = React.useMemo(
    () => new Map(allEntries.map((entry) => [entry.item.id, entry])),
    [allEntries],
  )
  const entries = React.useMemo(
    () =>
      activeScope
        ? allEntries.filter((entry) => isInSearchScope(activeScope, entry.item))
        : allEntries,
    [allEntries, activeScope],
  )

  // Kinds that have something to find; "all" and tags are always offered.
  const kinds = React.useMemo(() => {
    const present = new Set(entries.map((entry) => entry.item.type))
    return KINDS.filter((k) => k === "all" || k === "tag" || present.has(k))
  }, [entries])

  const hasNameQuery = Boolean(nameQuery)
  const wantedItems = React.useMemo(() => {
    const result: TreeItem[] = []
    for (let i = 0; i < entries.length; i++) {
      const item = entries[i].item
      const keep =
        kind === "all"
          ? // Before anything is typed folders would crowd out what is opened.
            hasNameQuery || item.type !== "folder"
          : item.type === kind
      if (keep) result.push(item)
    }
    return result
  }, [entries, kind, hasNameQuery])

  const nameResults = React.useMemo<SearchResult[]>(() => {
    if (tagSearch || (!nameQuery && !browsing)) return []
    return rankQuickOpenFiles(
      wantedItems,
      nameQuery,
      vault,
      nameQuery ? NAME_MATCH_LIMIT : BROWSE_LIMIT,
    ).map((item) => ({ item, path: entriesById.get(item.id)?.path ?? "", matchType: "item" }))
  }, [wantedItems, entriesById, nameQuery, tagSearch, browsing, vault])

  // Index matches add what the names missed: titles matched word by word, then text and tags.
  // The index holds notes only, so it is skipped for the other kinds.
  const indexWanted = kind === "all" || kind === "file" || kind === "tag"
  const { nameGroup, textGroup } = React.useMemo(() => {
    const shown = new Set(nameResults.map((result) => result.item.id))
    const extra = indexWanted ? indexResults.filter((result) => !shown.has(result.item.id)) : []
    return {
      nameGroup: [...nameResults, ...extra.filter((result) => result.matchType === "name")],
      textGroup: extra.filter((result) => result.matchType !== "name"),
    }
  }, [nameResults, indexResults, indexWanted])
  const results = React.useMemo(() => [...nameGroup, ...textGroup], [nameGroup, textGroup])
  // An address is offered after the files it names and above what only mentions it.
  const address = onOpenAddress && kind === "all" ? searchedAddress(typed) : null
  const addressCommand: SpotlightCommand | null = address
    ? {
        key: "open-address",
        title: t("webTab.openInBrowser"),
        pluginName: address,
        icon: Globe,
        shortcut: null,
        run: () => onOpenAddress?.(address),
      }
    : null
  const addressIndex = addressCommand ? nameGroup.length : -1
  const extraRows = addressCommand ? 1 : 0
  const shownCommands =
    kind === "all" && !activeScope && nameQuery
      ? commands.filter(({ title }) => caseInsensitiveRange(title, nameQuery))
      : []
  const listCount = results.length + extraRows + shownCommands.length
  // Any other query can be searched on the web; its row is pinned under the list.
  const searchCommand: SpotlightCommand | null =
    onOpenAddress && !address && kind === "all" && nameQuery
      ? {
          key: "search-web",
          title: t("webTab.searchInBrowser"),
          pluginName: typed,
          icon: Globe,
          shortcut: null,
          run: () => onOpenAddress(webSearchAddress(searchEngine, typed)),
        }
      : null
  const searchIndex = searchCommand ? listCount : -1
  const rowCount = listCount + (searchCommand ? 1 : 0)
  const createIndex = browsing ? rowCount : -1
  const lastIndex = browsing ? rowCount : rowCount - 1

  React.useEffect(() => {
    setSelectedIndex(0)
  }, [typed, kind, scopeId])

  React.useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current)
    const request = ++requestRef.current
    openFirstWhenReadyRef.current = false
    if (!indexWanted || !indexQuery || indexQuery === "#" || !searchNotes) {
      setIndexResults([])
      setSearching(false)
      return
    }

    const byId = entriesById
    // The previous matches stay on screen until these arrive, so the window does not
    // collapse and grow again on every keystroke.
    setSearching(true)
    debounceRef.current = setTimeout(async () => {
      try {
        const matches = await searchNotes(indexQuery)
        if (request !== requestRef.current) return
        const next = matches
          .filter((match) => !activeScope || isInSearchScope(activeScope, match.note))
          .map((match): SearchResult => {
            const entry = byId.get(match.note.id)
            return {
              item: entry?.item ?? {
                id: match.note.id,
                path: match.note.path,
                name: match.note.title,
                type: "file" as const,
              },
              path: entry?.path ?? "",
              matchType: match.matchType,
              snippet: match.snippet,
            }
          })
        setIndexResults(next)
        if (openFirstWhenReadyRef.current && next[0]) onSelectRef.current(next[0].item.id)
      } finally {
        if (request === requestRef.current) {
          setSearching(false)
          openFirstWhenReadyRef.current = false
        }
      }
    }, 200)

    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current)
    }
  }, [indexQuery, indexWanted, entriesById, searchNotes, activeScope])

  function focusInput() {
    inputRef.current?.focus()
  }

  function activate(index: number) {
    if (index === createIndex) onCreateNote?.()
    else if (index === addressIndex) addressCommand?.run()
    else if (index === searchIndex) searchCommand?.run()
    else {
      const at = addressCommand && index > addressIndex ? index - 1 : index
      if (results[at]) onSelect(results[at].item.id)
      else shownCommands[at - results.length]?.run()
    }
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === "ArrowDown") {
      e.preventDefault()
      setSelectedIndex((i) => Math.min(i + 1, lastIndex))
    } else if (e.key === "ArrowUp") {
      e.preventDefault()
      setSelectedIndex((i) => Math.max(i - 1, 0))
    } else if (isEnterKey(e)) {
      e.preventDefault()
      if (listCount === 0 && searching) openFirstWhenReadyRef.current = true
      else activate(selectedIndex)
    } else if (e.key === "Tab") {
      // Tab steps through the kinds instead of leaving the field.
      e.preventDefault()
      const at = kinds.indexOf(kind)
      const next = (at + (e.shiftKey ? -1 : 1) + kinds.length) % kinds.length
      setKind(kinds[next] ?? "all")
    } else if (e.key === "Escape" && query) {
      // The first Escape clears the query; the next one closes the window (see SearchModal).
      setQuery("")
    } else if (e.key === "Backspace" && !query && (kind !== "all" || activeScope)) {
      // An empty field gives back the filters one at a time.
      e.preventDefault()
      if (kind !== "all") setKind("all")
      else setScopeId(null)
    }
  }

  // Scroll selected item into view
  React.useEffect(() => {
    const el = listRef.current?.querySelector(
      `[data-result="${selectedIndex}"]`,
    ) as HTMLElement | null
    el?.scrollIntoView({ block: "nearest" })
  }, [selectedIndex])

  function renderResult(result: SearchResult, i: number) {
    return (
      <button
        key={result.item.id}
        type="button"
        id={`${listId}-result-${i}`}
        role="option"
        aria-selected={i === selectedIndex}
        data-result={i}
        onClick={() => onSelect(result.item.id)}
        onMouseDown={(event) => {
          if (event.button === 1 && onOpenInNewTab) event.preventDefault()
        }}
        onAuxClick={(event) => {
          if (event.button !== 1 || !onOpenInNewTab) return
          event.preventDefault()
          event.stopPropagation()
          onOpenInNewTab(result.item.id)
        }}
        onMouseEnter={() => setSelectedIndex(i)}
        className={
          /* The complete search result is the option hit area, including its snippet. */ cn(
            "flex w-full flex-col items-start gap-0.5 rounded-md px-2.5 py-1.5 text-left",
            i === selectedIndex ? "bg-surface-hover" : "hover:bg-surface-hover/60",
          )
        }
      >
        <div className="flex w-full min-w-0 items-center gap-2">
          {result.matchType === "tag" ? (
            <Hash className="size-4 shrink-0 text-accent" />
          ) : (
            <TreeItemIcon item={result.item} className="text-fg-muted" />
          )}
          <span className="min-w-0 truncate text-ui text-fg">
            {result.matchType === "tag" ? result.item.name : highlight(result.item.name, nameQuery)}
          </span>
          {result.path && (
            // The folder gives way before the name does.
            <span className="min-w-12 shrink-4 truncate text-2xs text-fg-muted">{result.path}</span>
          )}
        </div>
        {result.snippet && (
          <p className="line-clamp-2 w-full pl-6 text-2xs leading-snug text-accent/70 wrap-anywhere">
            {result.matchType === "tag" ? result.snippet : highlight(result.snippet, nameQuery)}
          </p>
        )}
      </button>
    )
  }

  function renderCommand(command: SpotlightCommand, i: number) {
    const Icon = command.icon ?? SquareTerminal
    return (
      <Button
        variant={null}
        size={null}
        key={command.key}
        type="button"
        id={`${listId}-result-${i}`}
        role="option"
        aria-selected={i === selectedIndex}
        data-result={i}
        onClick={command.run}
        onMouseEnter={() => setSelectedIndex(i)}
        className={cn(
          "h-auto w-full min-w-0 justify-start gap-2 rounded-md px-2.5 py-1.5 text-left font-normal",
          i === selectedIndex ? "bg-surface-hover" : "hover:bg-surface-hover/60",
        )}
      >
        <span aria-hidden className="size-4 shrink-0">
          <Icon className="size-4 text-fg-muted" />
        </span>
        <span className="min-w-0 truncate text-ui text-fg">
          {highlight(command.title, nameQuery)}
        </span>
        <span className="min-w-12 shrink-4 truncate text-2xs text-fg-muted">
          {command.pluginName}
        </span>
        {command.shortcut && (
          <Kbd className="ml-auto shrink-0">{formatShortcut(command.shortcut)}</Kbd>
        )}
      </Button>
    )
  }

  const scopeLabelClass = "text-2xs font-medium uppercase tracking-wider text-fg-muted"

  function renderScopeItem(scope: SearchScope) {
    return (
      <DropdownMenuItem key={scope.id} onSelect={() => setScopeId(scope.id)} className="text-ui">
        <Check
          className={cn(
            "size-3.5 shrink-0",
            scope.id === activeScope?.id ? "opacity-100" : "opacity-0",
          )}
        />
        <Folder className="size-3.5 shrink-0 text-fg-muted" />
        <span className="flex min-w-0 flex-col">
          <span className="truncate">{scope.name}</span>
          <span className="truncate text-2xs text-fg-muted">
            {[scope.path, t("search.entriesCount", { count: scope.itemCount })]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </span>
      </DropdownMenuItem>
    )
  }

  const groupHeadingClass =
    "px-2.5 pt-2 pb-1 text-2xs font-medium uppercase tracking-wider text-fg-muted"
  const showList = Boolean(typed) || browsing

  return (
    // min-w-0: a long name must be cut short, never widen the window and push the rest out.
    <div className="flex min-w-0 flex-col">
      {/* Search bar */}
      <div className="flex h-14 shrink-0 items-center gap-3 px-4">
        <Search className="size-5 shrink-0 text-fg-muted" />
        {/* Focused on mount so keys typed right after opening are not lost. */}
        <input
          ref={inputRef}
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={handleKeyDown}
          role="combobox"
          aria-label={t("search.title")}
          aria-expanded={showList}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={
            showList && rowCount > 0 ? `${listId}-result-${selectedIndex}` : undefined
          }
          placeholder={
            activeScope
              ? t("search.scopedPlaceholder", { name: activeScope.name })
              : t("search.placeholder")
          }
          className="min-w-0 flex-1 bg-transparent text-lg leading-[inherit] text-fg placeholder:text-fg-muted outline-hidden"
        />
        {query && (
          <IconButton
            size="icon-xs"
            label={t("search.clear")}
            onClick={() => {
              setQuery("")
              focusInput()
            }}
            className="size-4 hover:bg-transparent active:bg-transparent"
          >
            <X className="size-4" />
          </IconButton>
        )}
      </div>

      {/* Filters: what to look for, and where. */}
      <div className="flex h-9 shrink-0 items-center gap-1 border-t border-line px-3">
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto scrollbar-none">
          {kinds.map((k) => (
            <Button
              variant="toolbar"
              size={null}
              key={k}
              type="button"
              tabIndex={-1}
              aria-pressed={k === kind}
              onClick={() => {
                setKind(k)
                focusInput()
              }}
              className={cn(
                "px-2 py-0.5 text-xs/[inherit] font-normal",
                k === kind ? "bg-surface-hover text-fg" : "hover:bg-surface-hover/60",
              )}
            >
              {t(`search.kinds.${k}`)}
            </Button>
          ))}
        </div>
        {allScopes.length > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="toolbar"
                size={null}
                type="button"
                tabIndex={-1}
                className={cn(
                  "max-w-[40%] gap-1 px-2 py-0.5 text-xs/[inherit] font-normal",
                  activeScope ? "bg-surface-hover text-fg" : "hover:bg-surface-hover/60",
                )}
              >
                <Folder className="size-3.5 shrink-0" />
                <span className="truncate">{activeScope?.name ?? t("search.everywhere")}</span>
                <ChevronDown className="size-3 shrink-0" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              className="max-h-[min(60vh,420px)] w-72 overflow-y-auto"
              onCloseAutoFocus={(event) => {
                event.preventDefault()
                focusInput()
              }}
            >
              <DropdownMenuItem onSelect={() => setScopeId(null)} className="text-ui">
                <Check className={cn("size-3.5", activeScope ? "opacity-0" : "opacity-100")} />
                <span className="truncate">
                  {vaultName
                    ? t("search.everywhereIn", { name: vaultName })
                    : t("search.everywhere")}
                </span>
              </DropdownMenuItem>
              {scopes.length > 0 && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuLabel className={scopeLabelClass}>
                    {t("search.scopesNearby")}
                  </DropdownMenuLabel>
                  {scopes.map(renderScopeItem)}
                </>
              )}
              {folderScopes.length > 0 && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuLabel className={scopeLabelClass}>
                    {t("search.scopesTopLevel")}
                  </DropdownMenuLabel>
                  {folderScopes.map(renderScopeItem)}
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>

      {/* The rest grows and shrinks with what it holds instead of jumping. */}
      <motion.div
        initial={false}
        animate={{ height: panelHeight }}
        transition={motionTransition(spotlightResizeTransition)}
        className="overflow-hidden"
      >
        <div ref={panelRef}>
          {showList && (
            <div className="border-t border-line">
              <div
                ref={listRef}
                id={listId}
                role="listbox"
                aria-label={t("search.title")}
                className="max-h-[min(56vh,520px)] overflow-y-auto"
              >
                {typed === "#" || (kind === "tag" && !typed) ? (
                  <div className="flex items-center gap-2 px-4 py-3 text-xs/[inherit] text-fg-muted">
                    <Hash className="size-3.5 shrink-0" />
                    <span>
                      {t("search.keepTyping")} · {t("search.examplePrefix")}{" "}
                      <span className="text-accent">#{t("search.exampleTag")}</span>
                    </span>
                  </div>
                ) : listCount === 0 ? (
                  <div className="flex items-center gap-3 px-4 py-3 text-xs/[inherit] text-fg-muted">
                    <span className="min-w-0 truncate">
                      {searching
                        ? t("search.searchingContent")
                        : typed
                          ? t("search.notFound")
                          : t("search.noFiles")}
                    </span>
                    {!searching && (activeScope || kind !== "all") && (
                      <Button
                        variant="secondary"
                        size={null}
                        type="button"
                        onClick={() => {
                          setScopeId(null)
                          setKind("all")
                          focusInput()
                        }}
                        className="ml-auto h-auto min-w-0 shrink rounded bg-surface-hover px-2 py-0.5 text-left text-xs/[inherit] font-normal whitespace-normal text-fg hover:bg-surface-hover/70"
                      >
                        {t("search.searchEverywhere")}
                      </Button>
                    )}
                  </div>
                ) : (
                  <div className="flex flex-col gap-px p-1.5">
                    {typed && nameGroup.length > 0 && (
                      <div className={groupHeadingClass}>{t("search.namesHeading")}</div>
                    )}
                    {nameGroup.map((result, i) => renderResult(result, i))}
                    {addressCommand && renderCommand(addressCommand, addressIndex)}
                    {textGroup.length > 0 && (
                      <div className={groupHeadingClass}>
                        {tagSearch ? t("search.tagsHeading") : t("search.textHeading")}
                      </div>
                    )}
                    {textGroup.map((result, i) =>
                      renderResult(result, nameGroup.length + extraRows + i),
                    )}
                    {shownCommands.length > 0 && (
                      <div className={groupHeadingClass}>{t("search.commandsHeading")}</div>
                    )}
                    {shownCommands.map((command, i) =>
                      renderCommand(command, results.length + extraRows + i),
                    )}
                  </div>
                )}
              </div>

              {searchCommand && (
                <div className="border-t border-line p-1.5">
                  {renderCommand(searchCommand, searchIndex)}
                </div>
              )}

              {browsing && (
                // Pinned under the list: it does not scroll away with the files.
                <div className="flex items-center gap-1 border-t border-line p-1.5">
                  <Button
                    variant="row"
                    size={null}
                    type="button"
                    onClick={() => onCreateNote?.()}
                    onMouseEnter={() => setSelectedIndex(createIndex)}
                    className={cn(
                      "w-auto flex-1 gap-2.5 px-2.5 py-1.5 text-ui text-fg",
                      selectedIndex === createIndex
                        ? "bg-surface-hover"
                        : "hover:bg-surface-hover/60",
                    )}
                  >
                    <span className="flex size-6 shrink-0 items-center justify-center rounded bg-surface-hover">
                      <Plus className="size-3.5 text-fg-muted" />
                    </span>
                    <span className="truncate">{t("search.createNote")}</span>
                  </Button>
                  {createActions.map(({ id, label, icon: Icon, run }) => (
                    <IconButton size="icon-sm" key={id} label={label} tabIndex={-1} onClick={run}>
                      <Icon className="size-4" />
                    </IconButton>
                  ))}
                </div>
              )}

              <div className="flex items-center gap-3 border-t border-line px-4 py-1.5 text-2xs text-fg-muted">
                <span>
                  <Kbd className="border-0 bg-transparent p-0 font-sans text-2xs leading-[inherit]">
                    ↑↓
                  </Kbd>{" "}
                  {t("search.hintNavigate")}
                </span>
                <span>
                  <Kbd className="border-0 bg-transparent p-0 font-sans text-2xs leading-[inherit]">
                    ↵
                  </Kbd>{" "}
                  {t("search.hintOpen")}
                </span>
                <span>
                  <Kbd className="border-0 bg-transparent p-0 font-sans text-2xs leading-[inherit]">
                    ⇥
                  </Kbd>{" "}
                  {t("search.hintKind")}
                </span>
                <span className="ml-auto">
                  <Kbd className="border-0 bg-transparent p-0 font-sans text-2xs leading-[inherit]">
                    {t("search.keyEscape")}
                  </Kbd>{" "}
                  {t("search.hintClose")}
                </span>
              </div>
            </div>
          )}
        </div>
      </motion.div>
    </div>
  )
}
