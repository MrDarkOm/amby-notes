import * as React from "react"
import { useTranslation } from "react-i18next"
import { motion, useIsPresent, useReducedMotion } from "motion/react"
import { Clock, Hash, Search, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { mobileTransition } from "@/lib/motion-config"
import type { SearchResult as IndexResult } from "@/lib/storage"
import { rankQuickOpenFiles } from "../quick-open-utils"
import { flattenTree } from "../sidebar-search-tree"
import type { TreeItem } from "../sidebar-tree"
import { TreeItemIcon } from "../tree/tree-icons"

type Kind = "all" | "file" | "folder" | "tag"
const KINDS: Kind[] = ["all", "file", "folder", "tag"]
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
}

/**
 * Full-screen phone search from the approved prototype: the query field is pinned on top, results
 * follow in touch-sized rows (names first, then text), and the recent queries show while the field
 * is empty. Reuses the tree ranking and the note index of the desktop search; no keyboard hints.
 */
export function MobileSearchScreen({
  items,
  vault,
  searchNotes,
  onSelect,
  onClose,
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
    return (
      <Button
        key={`${row.matchType}-${row.item.id}`}
        type="button"
        variant="row"
        size={null}
        className="amby-mobile-search-row"
        onClick={() => open(row)}
      >
        {row.matchType === "tag" ? (
          <Hash className="size-4 shrink-0 text-accent" />
        ) : (
          <TreeItemIcon item={row.item} className="text-fg-muted" />
        )}
        <span className="amby-mobile-search-row-main">
          <span className="amby-mobile-search-row-title">{row.item.name}</span>
          {(row.snippet || row.path) && (
            <span className="amby-mobile-search-row-meta">{row.snippet || row.path}</span>
          )}
        </span>
      </Button>
    )
  }

  const isPresent = useIsPresent()
  const hasResults = names.length + texts.length > 0
  return (
    <motion.div
      className="amby-mobile-search z-sticky"
      data-mobile-search=""
      initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 6 }}
      animate={reducedMotion ? { opacity: 1 } : { opacity: 1, y: 0 }}
      exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 6 }}
      style={isPresent ? undefined : { pointerEvents: "none" }}
      transition={mobileTransition("std", reducedMotion)}
    >
      <div className="amby-mobile-search-bar">
        <Search className="size-5 shrink-0 text-fg-muted" aria-hidden="true" />
        <input
          ref={inputRef}
          autoFocus
          type="search"
          role="searchbox"
          enterKeyHint="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          aria-label={t("search.title")}
          placeholder={t("search.placeholder")}
          className="amby-mobile-search-input"
        />
        {query && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="amby-mobile-touch-btn"
            aria-label={t("search.clear")}
            onClick={() => {
              setQuery("")
              inputRef.current?.focus()
            }}
          >
            <X className="size-4" />
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="amby-mobile-touch-btn"
          aria-label={t("common.close")}
          onClick={onClose}
        >
          <X className="size-5" />
        </Button>
      </div>
      <div className="amby-mobile-search-filters" data-hscroll="">
        {KINDS.map((k) => (
          <Button
            key={k}
            type="button"
            variant="toolbar"
            size={null}
            aria-pressed={k === kind}
            className="amby-mobile-search-chip"
            onClick={() => setKind(k)}
          >
            {t(`search.kinds.${k}`)}
          </Button>
        ))}
      </div>
      <div className="amby-mobile-search-body">
        {!typed ? (
          recent.length > 0 && (
            <section>
              <p className="amby-mobile-search-heading">{t("mobile.search.recent")}</p>
              {recent.map((q) => (
                <Button
                  key={q}
                  type="button"
                  variant="row"
                  size={null}
                  className="amby-mobile-search-row"
                  onClick={() => setQuery(q)}
                >
                  <Clock className="size-4 shrink-0 text-fg-muted" />
                  <span className="amby-mobile-search-row-title">{q}</span>
                </Button>
              ))}
            </section>
          )
        ) : hasResults ? (
          <>
            {names.length > 0 && (
              <section>
                <p className="amby-mobile-search-heading">{t("search.namesHeading")}</p>
                {names.map(renderRow)}
              </section>
            )}
            {texts.length > 0 && (
              <section>
                <p className="amby-mobile-search-heading">{t("search.textHeading")}</p>
                {texts.map(renderRow)}
              </section>
            )}
          </>
        ) : (
          <div className="amby-mobile-search-empty">
            <Search className="size-6" aria-hidden="true" />
            <strong>{t("search.notFound")}</strong>
            <p>{t("mobile.search.notFoundHint")}</p>
          </div>
        )}
      </div>
    </motion.div>
  )
}
