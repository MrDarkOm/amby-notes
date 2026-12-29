import * as React from "react"
import { useTranslation } from "react-i18next"
import { motion, useIsPresent, useReducedMotion } from "motion/react"
import { ArrowLeft, Clock, FileText, Folder, Hash, LayoutGrid, Search, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { mobileTransition } from "@/lib/motion-config"
import type { SearchResult as IndexResult } from "@/lib/storage"
import { rankQuickOpenFiles } from "../quick-open-utils"
import { flattenTree } from "../sidebar-search-tree"
import type { TreeItem } from "../sidebar-tree"
import { TreeItemIcon } from "../tree/tree-icons"

type Kind = "all" | "file" | "folder" | "tag"
const KINDS: Kind[] = ["all", "file", "folder", "tag"]
const KIND_ICON = { all: LayoutGrid, file: FileText, folder: Folder, tag: Hash }
const RECENT_KEY = "amby.mobile.recentSearches"
const RECENT_LIMIT = 5
const NAME_LIMIT = 50
const DEBOUNCE_MS = 200

interface Row {
  item: TreeItem
  path: string
  snippet?: string
  matchType: "item" | "name" | "content" | "tag"
}

function readRecent(): string[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]")
    return Array.isArray(parsed)
      ? parsed.filter((q): q is string => typeof q === "string").slice(0, RECENT_LIMIT)
      : []
  } catch {
    return []
  }
}

function rememberQuery(query: string) {
  const typed = query.trim()
  if (!typed) return
  try {
    const next = [typed, ...readRecent().filter((q) => q !== typed)].slice(0, RECENT_LIMIT)
    localStorage.setItem(RECENT_KEY, JSON.stringify(next))
  } catch {
    // A full or blocked storage only loses the convenience list.
  }
}

export interface MobileSearchScreenProps {
  items: TreeItem[]
  vault?: string | null
  searchNotes?: (query: string) => Promise<IndexResult[]>
  onSelect: (id: string) => void
  onClose: () => void
  /** "panel" is the search inside the files drawer: it goes back to the tree. */
  variant?: "screen" | "panel"
}

/**
 * Phone search, anchored above the keyboard: the query pill at the bottom, the kind buttons over it
 * and the results in a card on top (names first, then text); the recent queries show while the
 * field is empty. Reuses the tree ranking and the note index of the desktop search; no keyboard hints.
 */
export function MobileSearchScreen({
  items,
  vault,
  searchNotes,
  onSelect,
  onClose,
  variant = "screen",
}: MobileSearchScreenProps) {
  const { t } = useTranslation()
  const reducedMotion = useReducedMotion()
  const [query, setQuery] = React.useState("")
  const [kind, setKind] = React.useState<Kind>("all")
  const [indexResults, setIndexResults] = React.useState<Row[]>([])
  const [recent] = React.useState(readRecent)
  const requestRef = React.useRef(0)
  const inputRef = React.useRef<HTMLInputElement>(null)

  const typed = query.trim()
  const tagSearch = kind === "tag" || typed.startsWith("#")
  const indexQuery = kind === "tag" && typed && !typed.startsWith("#") ? `#${typed}` : typed
  const nameQuery = typed.startsWith("#") ? "" : typed
  const indexWanted = kind === "all" || kind === "file" || kind === "tag"

  const entries = React.useMemo(() => flattenTree(items), [items])

  const nameRows = React.useMemo<Row[]>(() => {
    if (tagSearch || !nameQuery) return []
    const wanted = entries.filter((entry) => kind === "all" || entry.item.type === kind)
    const pathById = new Map(wanted.map((entry) => [entry.item.id, entry.path]))
    return rankQuickOpenFiles(
      wanted.map((entry) => entry.item),
      nameQuery,
      vault,
      NAME_LIMIT,
    ).map((item) => ({ item, path: pathById.get(item.id) ?? "", matchType: "item" as const }))
  }, [entries, kind, nameQuery, tagSearch, vault])

  React.useEffect(() => {
    const request = ++requestRef.current
    if (!indexWanted || !indexQuery || indexQuery === "#" || !searchNotes) {
      setIndexResults([])
      return
    }
    const byId = new Map(entries.map((entry) => [entry.item.id, entry]))
    const timer = setTimeout(() => {
      void searchNotes(indexQuery)
        .then((matches) => {
          if (request !== requestRef.current) return
          setIndexResults(
            matches.map((match): Row => {
              const entry = byId.get(match.note.id)
              return {
                item: entry?.item ?? {
                  id: match.note.id,
                  path: match.note.path,
                  name: match.note.title,
                  type: "file",
                },
                path: entry?.path ?? "",
                snippet: match.snippet,
                matchType: match.matchType,
              }
            }),
          )
        })
        .catch(() => {
          if (request === requestRef.current) setIndexResults([])
        })
    }, DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [entries, indexQuery, indexWanted, searchNotes])

  const { names, texts } = React.useMemo(() => {
    const shown = new Set(nameRows.map((row) => row.item.id))
    const extra = indexResults.filter((row) => !shown.has(row.item.id))
    return {
      names: [...nameRows, ...extra.filter((row) => row.matchType === "name")],
      texts: extra.filter((row) => row.matchType !== "name"),
    }
  }, [nameRows, indexResults])

  function open(row: Row) {
    rememberQuery(query)
    onSelect(row.item.id)
  }

  function renderRow(row: Row) {
    const meta =
      row.snippet ||
      (row.item.type === "folder" ? t("mobile.search.folder") : row.path || vaultName)
    return (
      <Button
        key={`${row.matchType}-${row.item.id}`}
        type="button"
        variant="custom"
        className="amby-mobile-search-row"
        onClick={() => open(row)}
      >
        {row.matchType === "tag" ? (
          <Hash className="shrink-0 text-fg-muted" />
        ) : (
          <TreeItemIcon item={row.item} className="shrink-0 text-fg-muted" />
        )}
        <span className="amby-mobile-search-row-main">
          <span className="amby-mobile-search-row-title">{row.item.name}</span>
          {meta && <span className="amby-mobile-search-row-meta">{meta}</span>}
        </span>
      </Button>
    )
  }

  const isPresent = useIsPresent()
  const rows = [...names, ...texts]
  const vaultName = vault?.split(/[\\/]/).filter(Boolean).pop()
  const panel = variant === "panel"
  return (
    <motion.div
      className="amby-mobile-search z-dialog"
      data-mobile-search=""
      data-variant={variant}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      style={isPresent ? undefined : { pointerEvents: "none" }}
      transition={mobileTransition("std", reducedMotion)}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      {(typed || recent.length > 0) && (
        <div className="amby-mobile-search-card">
          {!typed ? (
            recent.map((q) => (
              <Button
                key={q}
                type="button"
                variant="custom"
                className="amby-mobile-search-row"
                onClick={() => setQuery(q)}
              >
                <Clock className="shrink-0 text-fg-muted" />
                <span className="amby-mobile-search-row-title">{q}</span>
              </Button>
            ))
          ) : rows.length > 0 ? (
            rows.map(renderRow)
          ) : (
            <div className="amby-mobile-search-empty">
              <strong>{t("search.notFound")}</strong>
              <p>{t("mobile.search.notFoundHint")}</p>
            </div>
          )}
        </div>
      )}
      <div className="amby-mobile-search-filters">
        {KINDS.map((k) => {
          const Icon = KIND_ICON[k]
          return (
            <Button
              key={k}
              type="button"
              variant="custom"
              aria-pressed={k === kind}
              aria-label={t(`search.kinds.${k}`)}
              className="amby-mobile-search-chip"
              onClick={() => {
                setKind(k)
                inputRef.current?.focus()
              }}
            >
              <Icon />
            </Button>
          )
        })}
      </div>
      <div className="amby-mobile-search-bar">
        <div className="amby-mobile-search-pill">
          {panel ? (
            <Search className="shrink-0 text-fg-muted" aria-hidden="true" />
          ) : (
            <Button
              type="button"
              variant="custom"
              className="amby-mobile-search-lead"
              // One cross: it empties the field first, then leaves the search.
              aria-label={query ? t("search.clear") : t("common.close")}
              onClick={() => {
                if (!query) return onClose()
                setQuery("")
                inputRef.current?.focus()
              }}
            >
              <X />
            </Button>
          )}
          <input
            ref={inputRef}
            autoFocus
            type="search"
            role="searchbox"
            enterKeyHint="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            aria-label={t("search.title")}
            placeholder={t(panel ? "mobile.search.filesPlaceholder" : "mobile.search.placeholder")}
            className="amby-mobile-search-input"
          />
          {panel && query && (
            <Button
              type="button"
              variant="custom"
              className="amby-mobile-search-lead"
              aria-label={t("search.clear")}
              onClick={() => {
                setQuery("")
                inputRef.current?.focus()
              }}
            >
              <X />
            </Button>
          )}
        </div>
        {panel && (
          <Button
            type="button"
            variant="custom"
            className="amby-mobile-panel-round"
            aria-label={t("common.close")}
            onClick={onClose}
          >
            <ArrowLeft />
          </Button>
        )}
      </div>
    </motion.div>
  )
}
