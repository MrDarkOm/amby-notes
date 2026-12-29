import * as React from "react"
import { createPortal } from "react-dom"
import { useTranslation } from "react-i18next"
import { motion, useReducedMotion } from "motion/react"
import {
  ArrowDownUp,
  ArrowLeft,
  Check,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  ListFilter,
  LocateFixed,
  Search,
  Settings2,
  Star,
  X,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { mobileTransition } from "@/lib/motion-config"

export interface TreeMenuChoice {
  id: string
  label: string
  /** What the root card shows beside "Sort" or "Filter". */
  short?: string
  icon?: React.ElementType
}

export interface PanelTreeMenuProps {
  sort: { choices: TreeMenuChoice[]; value: string; onChange: (id: string) => void }
  filter: { choices: TreeMenuChoice[]; value: string; onChange: (id: string) => void }
  autoReveal: { on: boolean; toggle: () => void }
  folders: { allOpen: boolean; toggle: () => void }
  /** Absent when favorites are switched off. */
  favorites?: { only: boolean; toggle: () => void }
  onSearch?: () => void
}

type Level = "root" | "sort" | "filter"

function Switch({ on }: { on: boolean }) {
  return (
    <span className="amby-mobile-switch" data-on={on ? "" : undefined} aria-hidden="true">
      <span />
    </span>
  )
}

/**
 * The view options of the phone's files drawer: a round button in the drawer's foot that opens a
 * card over the tree, with Sort and Filter as a second level and file search under it.
 */
export function PanelTreeMenu({
  sort,
  filter,
  autoReveal,
  folders,
  favorites,
  onSearch,
}: PanelTreeMenuProps) {
  const { t } = useTranslation()
  const reducedMotion = useReducedMotion()
  const [open, setOpen] = React.useState(false)
  const [level, setLevel] = React.useState<Level>("root")
  const trigger = React.useRef<HTMLButtonElement>(null)
  const drawer = open ? trigger.current?.closest("[data-mobile-panel]") : null
  const back = React.useCallback(() => {
    if (level === "root") setOpen(false)
    else setLevel("root")
  }, [level])

  React.useEffect(() => {
    if (!open) return
    // The drawer leaves Escape to this layer (see `side-panel.tsx`).
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") back()
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [open, back])

  const changed = filter.value !== "all" || sort.value !== "name:asc"
  const label = (choices: TreeMenuChoice[], value: string) => {
    const choice = choices.find((entry) => entry.id === value)
    return choice?.short ?? choice?.label ?? ""
  }

  const link = (id: "sort" | "filter", Icon: React.ElementType, text: string, value: string) => (
    <Button
      type="button"
      variant="custom"
      className="amby-mobile-menu-row"
      data-tree-menu={id}
      onClick={() => setLevel(id)}
    >
      <Icon aria-hidden="true" />
      <span className="amby-mobile-menu-row-label">{text}</span>
      <span className="amby-mobile-menu-row-value">
        {value}
        <ChevronRight aria-hidden="true" />
      </span>
    </Button>
  )

  const toggle = (
    id: string,
    Icon: React.ElementType,
    text: string,
    on: boolean | undefined,
    run: () => void,
  ) => (
    <Button
      type="button"
      variant="custom"
      role={on === undefined ? undefined : "switch"}
      aria-checked={on}
      className="amby-mobile-menu-row"
      data-tree-menu={id}
      onClick={run}
    >
      <Icon aria-hidden="true" />
      <span className="amby-mobile-menu-row-label">{text}</span>
      {on === undefined ? null : <Switch on={on} />}
    </Button>
  )

  const choices = (title: string, group: PanelTreeMenuProps["sort"]) => (
    <>
      <p className="amby-mobile-menu-title">{title}</p>
      {group.choices.map((choice) => (
        <Button
          key={choice.id}
          type="button"
          variant="custom"
          className="amby-mobile-menu-row"
          data-tree-choice={choice.id}
          aria-pressed={group.value === choice.id}
          onClick={() => group.onChange(choice.id)}
        >
          {choice.icon ? <choice.icon aria-hidden="true" /> : null}
          <span className="amby-mobile-menu-row-label">{choice.label}</span>
          {group.value === choice.id ? <Check className="text-accent" aria-hidden="true" /> : null}
        </Button>
      ))}
    </>
  )

  return (
    <>
      <Button
        ref={trigger}
        type="button"
        variant="custom"
        className="amby-mobile-panel-round relative"
        aria-label={t("filesPanel.viewOptions")}
        aria-expanded={open}
        onClick={() => {
          setLevel("root")
          setOpen(true)
        }}
      >
        <Settings2 aria-hidden="true" />
        {changed && (
          <span
            aria-hidden="true"
            className="absolute top-2 right-2 size-1.5 rounded-full bg-accent"
          />
        )}
      </Button>
      {drawer
        ? createPortal(
            <motion.div
              className="amby-mobile-panel-layer"
              data-mobile-panel-layer=""
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={mobileTransition("fast", reducedMotion)}
              onClick={(event) => {
                if (event.target === event.currentTarget) setOpen(false)
              }}
            >
              <motion.div
                role="group"
                aria-label={t("filesPanel.viewOptions")}
                className="amby-mobile-panel-card"
                initial={reducedMotion ? false : { y: 12 }}
                animate={{ y: 0 }}
                transition={mobileTransition("std", reducedMotion)}
              >
                {level === "sort" ? (
                  choices(t("mobile.tree.sort"), sort)
                ) : level === "filter" ? (
                  choices(t("mobile.tree.filter"), filter)
                ) : (
                  <>
                    {link(
                      "sort",
                      ArrowDownUp,
                      t("mobile.tree.sort"),
                      label(sort.choices, sort.value),
                    )}
                    {link(
                      "filter",
                      ListFilter,
                      t("mobile.tree.filter"),
                      label(filter.choices, filter.value),
                    )}
                    {toggle(
                      "auto-reveal",
                      LocateFixed,
                      t("mobile.tree.autoReveal"),
                      autoReveal.on,
                      autoReveal.toggle,
                    )}
                    {toggle(
                      "folders",
                      folders.allOpen ? ChevronsDownUp : ChevronsUpDown,
                      folders.allOpen ? t("filesPanel.collapseAll") : t("filesPanel.expandAll"),
                      undefined,
                      folders.toggle,
                    )}
                    {favorites &&
                      toggle(
                        "favorites",
                        Star,
                        t("mobile.tree.favoritesOnly"),
                        favorites.only,
                        favorites.toggle,
                      )}
                  </>
                )}
              </motion.div>
              <div className="amby-mobile-panel-layer-foot">
                <Button
                  type="button"
                  variant="custom"
                  className="amby-mobile-panel-switch-btn"
                  data-mobile-action="panel-search"
                  onClick={() => {
                    setOpen(false)
                    onSearch?.()
                  }}
                >
                  <Search aria-hidden="true" />
                  <span className="min-w-0 truncate">{t("mobile.tree.search")}</span>
                </Button>
                <Button
                  type="button"
                  variant="custom"
                  className="amby-mobile-panel-round"
                  data-mobile-action="panel-menu-back"
                  aria-label={t("common.close")}
                  onClick={back}
                >
                  {level === "root" ? <X aria-hidden="true" /> : <ArrowLeft aria-hidden="true" />}
                </Button>
              </div>
            </motion.div>,
            drawer,
          )
        : null}
    </>
  )
}
