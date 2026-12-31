import type { ReactNode } from "react"

/** A line across the foot of a side panel; it ends where the panel's contents end. */
function PanelFootLine() {
  return <div data-panel-foot-line="" className="mx-3 h-px bg-line" />
}

/**
 * The row that closes a side panel, under its line. Its button (`panelFootButtonClassName`) is
 * highlighted as the rows of the file tree are, only taller, and its label stands as far from the
 * bottom edge as the panel's title from the top one. `above` opens between the line and the row, so
 * the line rises with it.
 */
export function PanelFoot({ children, above }: { children: ReactNode; above?: ReactNode }) {
  return (
    <>
      <PanelFootLine />
      {above}
      <div className="px-1.5 pt-2 pb-2.5">{children}</div>
    </>
  )
}

export const panelFootButtonClassName =
  "h-9 w-full min-w-0 shrink justify-start rounded border-0 bg-transparent px-4.5 py-0 text-left text-sm font-medium whitespace-normal text-fg shadow-none hover:bg-surface-hover/60 active:scale-100 data-[state=open]:bg-surface-hover/60 dark:bg-transparent dark:hover:bg-surface-hover/60"
