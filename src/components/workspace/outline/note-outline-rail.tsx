import * as React from "react"
import { motion } from "motion/react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import {
  floatingSurfaceAnimate,
  floatingSurfaceInitial,
  motionTransitions,
} from "@/lib/motion-config"
import { cn } from "@/lib/utils"
import { outlineDepths } from "./markdown-headings"
import { OutlineList } from "./note-outline"
import { outlineSourceIn } from "./outline-registry"
import { useOutlineHeadings } from "./use-outline-headings"

/** A heading this close to the top of the note, or above it, is the one being read. */
const READING_LINE = 96
const CLOSE_MS = 150
/** More dashes than this do not fit; a long note shows every second heading, or every third. */
const MAX_DASHES = 40
const DASH_WIDTHS = ["w-4", "w-3", "w-2"]

/**
 * The outline of the note at its right edge: a dash for every heading, longer for a higher level,
 * the current one lit. Under the pointer, or from the keyboard, it opens into the list of headings.
 */
export function NoteOutlineRail({
  noteId,
  scrollRef,
}: {
  noteId: string
  scrollRef: React.RefObject<HTMLElement | null>
}) {
  const { t } = useTranslation()
  const rootRef = React.useRef<HTMLDivElement>(null)
  const [open, setOpen] = React.useState(false)
  const [current, setCurrent] = React.useState(0)
  const focusList = React.useRef(false)
  const pointerInside = React.useRef(false)
  const closeTimer = React.useRef<number | undefined>(undefined)
  /** The heading just chosen stays the current one until the note is scrolled by hand. */
  const chosenAt = React.useRef(-Infinity)

  const find = React.useCallback(() => {
    const scroller = scrollRef.current
    // Another note has another editor in the same place.
    return noteId && scroller ? outlineSourceIn(scroller) : null
  }, [noteId, scrollRef])
  const headings = useOutlineHeadings(find)
  const shown = headings.length > 1

  React.useEffect(() => {
    const scroller = scrollRef.current
    if (!scroller || !shown) return
    let frame = 0
    const read = () => {
      frame = 0
      if (performance.now() - chosenAt.current < 300) return
      const line = scroller.getBoundingClientRect().top + READING_LINE
      const tops = find()?.tops() ?? []
      let at = 0
      tops.forEach((top, index) => {
        if (top !== null && top <= line) at = index
      })
      setCurrent(at)
    }
    const schedule = () => {
      frame ||= requestAnimationFrame(read)
    }
    // A wheel gesture can immediately follow a jump, even inside the grace
    // period for scroll events caused by the jump itself.
    const manualScroll = () => {
      if (chosenAt.current === -Infinity) return
      chosenAt.current = -Infinity
      schedule()
    }
    schedule()
    scroller.addEventListener("wheel", manualScroll, { passive: true })
    scroller.addEventListener("scroll", schedule, { passive: true })
    return () => {
      cancelAnimationFrame(frame)
      scroller.removeEventListener("wheel", manualScroll)
      scroller.removeEventListener("scroll", schedule)
    }
  }, [find, headings, scrollRef, shown])

  React.useEffect(() => () => window.clearTimeout(closeTimer.current), [])
  React.useEffect(() => {
    if (!open || !focusList.current) return
    focusList.current = false
    const items = rootRef.current?.querySelectorAll<HTMLElement>("nav button")
    items?.[current]?.focus()
  }, [open, current])

  if (!shown) return null
  const depths = outlineDepths(headings)
  const step = Math.ceil(headings.length / MAX_DASHES)
  const show = () => {
    window.clearTimeout(closeTimer.current)
    setOpen(true)
  }

  return (
    <div
      ref={rootRef}
      data-note-outline
      className="absolute top-8 right-7 z-10 flex max-h-[70%] flex-col"
      onPointerEnter={(event) => {
        if (event.pointerType !== "mouse") return
        pointerInside.current = true
        show()
      }}
      onPointerLeave={(event) => {
        if (event.pointerType !== "mouse") return
        pointerInside.current = false
        window.clearTimeout(closeTimer.current)
        closeTimer.current = window.setTimeout(() => setOpen(false), CLOSE_MS)
      }}
      onBlur={(event) => {
        if (
          !pointerInside.current &&
          event.relatedTarget &&
          !event.currentTarget.contains(event.relatedTarget)
        )
          setOpen(false)
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !open) return
        event.preventDefault()
        event.stopPropagation()
        rootRef.current?.querySelector<HTMLElement>(":scope > button")?.focus()
        setOpen(false)
      }}
      onWheel={(event) => {
        // Over the dashes the note scrolls as it does beside them.
        if (!open) scrollRef.current?.scrollBy({ top: event.deltaY })
      }}
    >
      <Button
        type="button"
        variant={null}
        size={null}
        aria-label={t("infoPanel.outline")}
        aria-expanded={open}
        className={cn(
          "min-h-0 flex-col items-end gap-0 overflow-hidden rounded p-1 focus-visible:ring-2 focus-visible:ring-focus",
          open && "opacity-0",
        )}
        onClick={() => {
          focusList.current = true
          show()
        }}
      >
        {headings.map((_, index) => {
          if (index % step !== 0) return null
          const lit = current >= index && current < index + step
          return (
            <span key={index} className="flex h-3 min-h-1 shrink items-center">
              <span
                data-outline-dash
                data-current={lit || undefined}
                className={cn(
                  "h-0.5 rounded-full",
                  DASH_WIDTHS[Math.min(depths[index]!, DASH_WIDTHS.length - 1)],
                  lit ? "bg-fg" : "bg-fg-muted/40",
                )}
              />
            </span>
          )
        })}
      </Button>
      {open && (
        // From the first dash down, over the note.
        <div className="absolute top-0 right-0">
          <motion.div
            initial={floatingSurfaceInitial}
            animate={floatingSurfaceAnimate}
            transition={motionTransitions.enter}
            className="max-h-[60vh] w-64 overflow-y-auto overscroll-contain rounded-lg border border-line bg-surface-overlay p-1.5 shadow-3"
          >
            <OutlineList
              headings={headings}
              current={current}
              onChoose={(index) => {
                chosenAt.current = performance.now()
                setCurrent(index)
                find()?.reveal(index)
              }}
            />
          </motion.div>
        </div>
      )}
    </div>
  )
}
