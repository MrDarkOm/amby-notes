import * as React from "react"
import { useTranslation } from "react-i18next"
import { Pin, Search, X } from "lucide-react"
import { DropdownMenuItem } from "@/components/ui/dropdown-menu"
import { IconButton } from "@/components/ui/icon-button"
import { cn } from "@/lib/utils"
import { isComposingKeyEvent, isEnterKey } from "@/lib/keyboard"
import type { HeaderTab } from "@/lib/modules/host/editor-types"
import { hasTabIcon } from "./has-tab-icon"
import { TabIcon } from "./tab-icon"

/** Every word of the query is somewhere in the title. */
function matchesTitle(title: string, query: string) {
  const text = title.toLocaleLowerCase()
  return query
    .toLocaleLowerCase()
    .split(/\s+/u)
    .every((word) => text.includes(word))
}

/** The searchable list of open tabs inside the tabs menu. */
export function TabsMenuList({
  tabs,
  activeTabKey,
  onTabChange,
  onTabClose,
}: {
  tabs: HeaderTab[]
  activeTabKey: string
  onTabChange: (key: string) => void
  onTabClose?: (key: string) => void
}) {
  const { t } = useTranslation()
  const [query, setQuery] = React.useState("")
  const rootRef = React.useRef<HTMLDivElement>(null)
  const inputRef = React.useRef<HTMLInputElement>(null)
  const isSearching = query.trim() !== ""
  const found = isSearching ? tabs.filter((tab) => matchesTitle(tab.title, query.trim())) : tabs

  const rows = () =>
    Array.from(rootRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])

  // The tab in use is in view when the menu opens.
  React.useLayoutEffect(() => {
    rootRef.current?.querySelector("[data-active]")?.scrollIntoView?.({ block: "nearest" })
  }, [])

  // The search has the focus once the menu has taken it. The pointer moves the focus to the rows;
  // text typed there still belongs to the search: the key goes on to the field focused here.
  React.useEffect(() => {
    const menu = rootRef.current?.closest<HTMLElement>('[role="menu"]')
    if (!menu) return
    const frame = requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }))
    const onKeyDown = (event: KeyboardEvent) => {
      const input = inputRef.current
      if (!input || event.target === input || event.ctrlKey || event.metaKey || event.altKey) return
      const isText = event.key === "Backspace" || (event.key.length === 1 && event.key !== " ")
      if (!isText) return
      event.stopPropagation()
      input.focus()
    }
    menu.addEventListener("keydown", onKeyDown, true)
    return () => {
      cancelAnimationFrame(frame)
      menu.removeEventListener("keydown", onKeyDown, true)
    }
  }, [])

  return (
    <div ref={rootRef}>
      <div className="mb-1 flex items-center gap-2 rounded-sm border border-line bg-editor-bg px-2">
        <Search aria-hidden="true" className="size-3.5 shrink-0 text-fg-muted" />
        <input
          ref={inputRef}
          type="text"
          value={query}
          aria-label={t("tabs.searchTabs")}
          placeholder={t("tabs.searchTabs")}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            // Escape and Tab stay with the menu; the rest must not reach its own type-ahead.
            if (event.key === "Escape" && !isComposingKeyEvent(event)) return
            if (event.key === "Tab") return
            event.stopPropagation()
            if (isComposingKeyEvent(event)) return
            if (event.key === "ArrowDown") {
              event.preventDefault()
              rows()[0]?.focus()
            } else if (event.key === "ArrowUp") {
              // The commands are below the list: up from the search goes to the last of them.
              event.preventDefault()
              const menu = event.currentTarget.closest('[role="menu"]')
              const items = menu?.querySelectorAll<HTMLElement>(
                '[role="menuitem"]:not([data-disabled])',
              )
              items?.[items.length - 1]?.focus()
            } else if (isEnterKey(event)) {
              event.preventDefault()
              if (isSearching) rows()[0]?.click()
            }
          }}
          className="h-7 min-w-0 flex-1 bg-transparent text-ui text-fg outline-none placeholder:text-fg-muted"
        />
      </div>
      {/* In a low window the list gives way first, so the commands below it stay in view. */}
      <div className="max-h-[clamp(6rem,calc(var(--radix-dropdown-menu-content-available-height)-19rem),18rem)] overflow-y-auto">
        {found.map((tab) => (
          <DropdownMenuItem
            key={tab.key}
            aria-label={tab.title}
            data-active={activeTabKey === tab.key || undefined}
            className={cn(
              "group/tab flex items-center gap-2 py-1 text-ui focus:bg-surface-hover focus:text-fg",
              activeTabKey === tab.key && "bg-surface-hover text-fg",
            )}
            onSelect={() => onTabChange(tab.key)}
          >
            {hasTabIcon(tab) && (
              <span className="flex size-4 shrink-0 items-center justify-center" aria-hidden="true">
                <TabIcon tab={tab} />
              </span>
            )}
            <span className="min-w-0 flex-1 truncate">{tab.title}</span>
            {tab.pinned && <Pin aria-hidden="true" className="size-3 shrink-0 text-fg-muted" />}
            {onTabClose && !tab.pinned && (
              <IconButton
                label={t("tabs.closeTab")}
                tabIndex={-1}
                className="size-6 opacity-0 group-hover/tab:opacity-100 group-focus/tab:opacity-100"
                // The row would take the press as its own and close the menu.
                onPointerUp={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation()
                  onTabClose(tab.key)
                }}
              >
                <X className="size-3.5" />
              </IconButton>
            )}
          </DropdownMenuItem>
        ))}
      </div>
      {isSearching && (
        <p role="status" className="px-2 py-1.5 text-xs text-fg-muted">
          {found.length === 0
            ? t("tabs.noSuchTab")
            : t("tabs.foundTabs", { found: found.length, total: tabs.length })}
        </p>
      )}
    </div>
  )
}
