import * as React from "react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { PanelSectionHeading } from "../panels/panel-section"
import { treeRowInsetStyle } from "../tree/tree-metrics"
import { outlineDepths } from "./markdown-headings"
import { findOutlineSource, type OutlineHeading } from "./outline-registry"
import { useOutlineHeadings } from "./use-outline-headings"

/** The headings as a nested list; the arrow keys walk it. */
export function OutlineList({
  headings,
  current,
  onChoose,
  className,
}: {
  headings: OutlineHeading[]
  /** The heading the reader is at. */
  current?: number
  onChoose: (index: number) => void
  className?: string
}) {
  const { t } = useTranslation()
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
    <nav className={className} aria-label={t("infoPanel.outline")} onKeyDown={onKeyDown}>
      {headings.map((heading, index) => (
        <Button
          key={index}
          type="button"
          variant="toolbar"
          size={null}
          title={heading.text}
          data-depth={depths[index]}
          aria-current={index === current ? "location" : undefined}
          className={cn(
            "h-auto w-full justify-start rounded py-1 pr-2 text-left text-xs font-normal",
            index === current && "text-accent hover:text-accent",
          )}
          style={treeRowInsetStyle(depths[index])}
          onClick={() => onChoose(index)}
        >
          <span className="truncate">{heading.text || "#"}</span>
        </Button>
      ))}
    </nav>
  )
}

/** The outline as a section of the information sheet on a phone, which has no room beside the note. */
export function NoteOutline({ noteId }: { noteId: string }) {
  const { t } = useTranslation()
  const [open, setOpen] = React.useState(true)
  const headings = useOutlineHeadings(React.useCallback(() => findOutlineSource(noteId), [noteId]))
  if (headings.length === 0) return null
  return (
    <section data-note-outline className="-mx-4">
      <PanelSectionHeading
        title={t("infoPanel.outline")}
        open={open}
        onToggle={() => setOpen((value) => !value)}
      />
      {open && (
        <OutlineList
          className="px-1.5"
          headings={headings}
          onChoose={(index) => findOutlineSource(noteId)?.reveal(index)}
        />
      )}
    </section>
  )
}
