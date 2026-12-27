import { ContextMenuItem, ContextMenuSeparator } from "@/components/ui/context-menu"
import type { PluginNoteMenuContext } from "@/lib/modules/host/plugin-menus"
import { usePluginNoteMenu } from "./plugin-menus"

/** Rendered inside an open menu, so plugins are asked at that moment and not for every row. */
export function PluginNoteMenuItems(context: PluginNoteMenuContext) {
  const items = usePluginNoteMenu(context)
  if (items.length === 0) return null
  return (
    <>
      <ContextMenuSeparator />
      {items.map(({ key, title, icon: Icon, run }) => (
        <ContextMenuItem
          key={key}
          className="flex items-center gap-2 text-ui focus:bg-surface-hover focus:text-fg"
          onSelect={run}
        >
          <span aria-hidden className="size-3.5 shrink-0">
            <Icon className="size-3.5 text-fg-muted" />
          </span>
          {title}
        </ContextMenuItem>
      ))}
    </>
  )
}
