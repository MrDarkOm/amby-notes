import type * as React from "react"

/** The empty state of a section in the phone's drawers: an icon in a circle, what is missing, how to add it. */
export function PanelEmpty({
  icon: Icon,
  title,
  hint,
}: {
  icon: React.ElementType
  title: string
  hint: string
}) {
  return (
    <div className="amby-mobile-empty" data-empty-state="">
      <span className="amby-mobile-empty-icon" aria-hidden="true">
        <Icon />
      </span>
      <p className="amby-mobile-empty-title">{title}</p>
      <p className="amby-mobile-empty-hint">{hint}</p>
    </div>
  )
}
