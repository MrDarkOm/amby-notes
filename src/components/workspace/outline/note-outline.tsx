import * as React from "react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { PanelSectionHeading } from "../panels/panel-section"
import { treeRowInsetStyle } from "../tree/tree-metrics"
import { outlineDepths } from "./markdown-headings"
import { findOutlineSource, subscribeOutline, type OutlineHeading } from "./outline-registry"

/** Typing is not read letter by letter. */
const REFRESH_MS = 200

function sameHeadings(a: OutlineHeading[], b: OutlineHeading[]): boolean {
  return (
    a.length === b.length &&
    a.every((item, index) => item.level === b[index]!.level && item.text === b[index]!.text)
  )
}

/** The headings of the note as a nested list; an entry goes to that very heading. */
export function NoteOutline({ noteId }: { noteId: string }) {
  const { t } = useTranslation()
  const [open, setOpen] = React.useState(true)
  const [headings, setHeadings] = React.useState<OutlineHeading[]>([])

  React.useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null
    const read = () => {
      timer = null
      const next = findOutlineSource(noteId)?.headings() ?? []
      setHeadings((previous) => (sameHeadings(previous, next) ? previous : next))
    }
    const schedule = () => {
      timer ??= setTimeout(read, REFRESH_MS)
    }
    setHeadings([])
    schedule()
    const unsubscribe = subscribeOutline(schedule)
    return () => {
      unsubscribe()
      if (timer) clearTimeout(timer)
    }
  }, [noteId])

  if (headings.length === 0) return null
  const depths = outlineDepths(headings)

  const onKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return
    const items = Array.from(event.currentTarget.querySelectorAll("button"))
    const next =
      items.indexOf(event.target as HTMLButtonElement) + (event.key === "ArrowDown" ? 1 : -1)
    event.preventDefault()
    items[next]?.focus()
  }

  return (
    <section data-note-outline className="-mx-4">
      <PanelSectionHeading
        title={t("infoPanel.outline")}
        open={open}
        onToggle={() => setOpen((value) => !value)}
      />
      {open && (
        <nav className="px-1.5" aria-label={t("infoPanel.outline")} onKeyDown={onKeyDown}>
          {headings.map((heading, index) => (
            <Button
              key={index}
              type="button"
              variant="toolbar"
              size={null}
              title={heading.text}
              data-depth={depths[index]}
              className="h-auto w-full justify-start rounded py-1 pr-2 text-left text-xs font-normal"
              style={treeRowInsetStyle(depths[index])}
              onClick={() => findOutlineSource(noteId)?.reveal(index)}
            >
              <span className="truncate">{heading.text || "#"}</span>
            </Button>
          ))}
        </nav>
      )}
    </section>
  )
}
