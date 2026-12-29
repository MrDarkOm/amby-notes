import * as React from "react"

import { ContextMenuTrigger } from "@/components/ui/context-menu"
import { DropdownMenu, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"

/**
 * The menu of a dock button. A dropdown opens on press by default, but a press on a dock button may
 * be the start of a drag, so this one opens on the click that ends an ordinary press. The keyboard
 * opens it as usual. The trigger also keeps the right-click menu of the button around it.
 */
export function DockClickMenu({
  button,
  children,
}: {
  button: React.ReactElement
  children: React.ReactNode
}) {
  const [open, setOpen] = React.useState(false)
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <ContextMenuTrigger asChild>
        <DropdownMenuTrigger
          asChild
          // A prevented press is not taken by the dropdown.
          onPointerDown={(event) => event.preventDefault()}
          onClick={(event) => {
            // The click after a drag is cancelled by the button itself.
            if (!event.defaultPrevented) setOpen(true)
          }}
        >
          {button}
        </DropdownMenuTrigger>
      </ContextMenuTrigger>
      {children}
    </DropdownMenu>
  )
}
