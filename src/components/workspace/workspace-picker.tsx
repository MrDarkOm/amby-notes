"use client"

import { Button } from "@/components/ui/button"
import { IS_SITE_DEMO } from "@/lib/site-demo"
import * as React from "react"
import { useTranslation } from "react-i18next"
import { Check, FolderOpen, Settings2 } from "lucide-react"
import { cn } from "@/lib/utils"
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from "@/components/ui/popover"

export interface VaultRecord {
  id: string
  name: string
  path: string
  /** Kept in recent history, but excluded from the attached workspace switcher. */
  detached?: boolean
}

interface WorkspacePickerProps {
  children: React.ReactNode
  vaults: VaultRecord[]
  currentPath: string | null
  onSelect: (path: string) => void
  /** Opens the native dialog to pick or create a vault. */
  onAdd: () => void
  /** Opens the vault manager modal. */
  onManage: () => void
}

const ACTION =
  "h-auto min-w-0 shrink rounded px-2 py-1.5 text-left text-ui whitespace-normal text-fg-muted hover:text-fg focus-visible:bg-surface-hover"

export function WorkspacePicker({
  children,
  vaults,
  currentPath,
  onSelect,
  onAdd,
  onManage,
}: WorkspacePickerProps) {
  const { t } = useTranslation()
  const [open, setOpen] = React.useState(false)
  // Opens at the pointer, as the context menus do; from the keyboard, beside the button.
  const anchor = React.useRef<{ getBoundingClientRect: () => DOMRect } | null>(null)
  const placeMenu = (event: React.MouseEvent<HTMLElement>) => {
    if (open) return
    const { clientX, clientY, detail, currentTarget } = event
    anchor.current =
      detail === 0
        ? currentTarget
        : { getBoundingClientRect: () => new DOMRect(clientX, clientY, 0, 0) }
  }
  if (IS_SITE_DEMO) {
    return React.cloneElement(
      children as React.ReactElement<React.ButtonHTMLAttributes<HTMLButtonElement>>,
      { disabled: true, "aria-disabled": true },
    )
  }
  const attachedVaults = vaults.filter((vault) => !vault.detached)

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverAnchor virtualRef={anchor as React.RefObject<HTMLElement>} />
      <PopoverTrigger asChild data-help-target="workspace" onClick={placeMenu}>
        {children}
      </PopoverTrigger>
      <PopoverContent
        side="right"
        align="start"
        sideOffset={2}
        collisionPadding={8}
        className="w-56 border-line bg-surface-overlay p-1 shadow-4"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex max-h-56 flex-col overflow-y-auto">
          {attachedVaults.length === 0 && (
            <p className="px-2 py-1.5 text-xs/[inherit] text-fg-muted">
              {t("vaultPicker.noVaults")}
            </p>
          )}
          {attachedVaults.map((vault) => (
            <Button
              variant="row"
              size={null}
              key={vault.id}
              type="button"
              title={vault.path}
              onClick={() => {
                onSelect(vault.path)
                setOpen(false)
              }}
              className={cn(
                "rounded px-2 py-1.5 focus-visible:bg-surface-hover",
                vault.path === currentPath && "bg-surface-hover/60",
              )}
            >
              <span className="flex size-3.5 shrink-0 items-center justify-center">
                {vault.path === currentPath && <Check className="size-3 text-fg" />}
              </span>
              <span className="min-w-0 flex-1 truncate text-ui text-fg">{vault.name}</span>
            </Button>
          ))}
        </div>

        <div className="mt-1 border-t border-line pt-1">
          <Button
            variant="row"
            size={null}
            type="button"
            onClick={() => {
              onAdd()
              setOpen(false)
            }}
            className={ACTION}
          >
            <FolderOpen className="size-3.5" />
            {t("vaultPicker.choose")}
          </Button>
          <Button
            variant="row"
            size={null}
            type="button"
            onClick={() => {
              onManage()
              setOpen(false)
            }}
            className={ACTION}
          >
            <Settings2 className="size-3.5" />
            {t("vaultPicker.manage")}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}
