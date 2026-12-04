import * as React from "react"
import { ArrowRight, Plus } from "lucide-react"
import {
  AmbySelect,
  type AmbySelectAction,
  type AmbySelectOption,
} from "@/components/ui/amby-select"
import { treeIndent } from "./tree-indent"

/** One drop-down of the bar: what it chooses among, and the choice made. */
export interface ScopeSegment {
  /** The name of the drop-down for assistive tools. */
  ariaLabel: string
  icon: React.ReactNode
  name: string
  /** A quiet note after the name. */
  meta?: string | null
  value: string
  options: AmbySelectOption[]
  onValueChange: (value: string) => void
  /** The last item of the list, which acts instead of choosing ("New story"). */
  action?: AmbySelectAction
  /** The small button after it, shown while the bar is hovered: opens the page of the choice. */
  open?: { label: string; onOpen: () => void }
}

interface ScopeBarProps {
  /** The universe the lists are shown in; none leaves only the story. */
  universe?: ScopeSegment | null
  /** The story; `null` shows `prompt` in its place (a scope with no story). */
  story: ScopeSegment | null
  prompt?: { name: string; onClick: () => void }
  /** A row under the choice ("Continue: …"). */
  footer?: React.ReactNode
}

function OpenButton({ open }: { open: NonNullable<ScopeSegment["open"]> }) {
  return (
    <button
      type="button"
      title={open.label}
      aria-label={open.label}
      onClick={open.onOpen}
      className="flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground opacity-0 outline-none hover:bg-accent hover:text-foreground focus-visible:opacity-100 focus-visible:ring-1 focus-visible:ring-ring group-hover:opacity-100"
    >
      <ArrowRight className="size-3.5" />
    </button>
  )
}

function Segment({ segment, story = false }: { segment: ScopeSegment; story?: boolean }) {
  return (
    <div
      className="amby-tree-row group flex min-w-0 items-center rounded pr-1 text-[13px] hover:bg-accent"
      style={{ paddingLeft: treeIndent(0) }}
    >
      <AmbySelect
        aria-label={segment.ariaLabel}
        value={segment.value}
        onValueChange={segment.onValueChange}
        options={segment.options}
        action={segment.action}
        variant="bare"
        size="sm"
        title={segment.name}
        className="h-auto min-w-0 flex-1 justify-start rounded px-0 py-1 text-[13px] hover:bg-transparent"
        renderValue={() => (
          <>
            <span className="mr-1.5 flex size-4 shrink-0 items-center justify-center text-muted-foreground [&_svg]:size-4">
              {segment.icon}
            </span>
            <span className={story ? "min-w-0 truncate font-medium" : "min-w-0 truncate"}>
              {segment.name}
            </span>
            {segment.meta ? (
              <span className="ml-1.5 min-w-0 truncate text-[11px] font-normal text-muted-foreground">
                {segment.meta}
              </span>
            ) : null}
          </>
        )}
      />
      {segment.open ? <OpenButton open={segment.open} /> : null}
    </div>
  )
}

/** Scope choices and the optional continue row, aligned with the file tree. */
export function ScopeBar({ universe, story, prompt, footer }: ScopeBarProps) {
  return (
    <div data-scope-bar="" className="min-w-0">
      {universe && <Segment segment={universe} />}
      {story ? (
        <Segment segment={story} story />
      ) : prompt ? (
        <button
          type="button"
          onClick={prompt.onClick}
          className="amby-tree-row flex w-full min-w-0 items-center gap-1.5 rounded py-1 pr-1 text-left text-[13px] text-muted-foreground outline-none hover:bg-accent focus-visible:ring-1 focus-visible:ring-ring"
          style={{ paddingLeft: treeIndent(0) }}
        >
          <Plus className="size-4 shrink-0" />
          <span className="min-w-0 truncate">{prompt.name}</span>
        </button>
      ) : null}
      {footer}
    </div>
  )
}
