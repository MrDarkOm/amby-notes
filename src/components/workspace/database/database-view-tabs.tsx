import { IconButton } from "@/components/ui/icon-button"
import { Button } from "@/components/ui/button"
import type { DatabaseSummary, DatabaseViewSummary } from "@/lib/storage"
import * as React from "react"

import {
  Check,
  ChevronDown,
  Copy,
  Eye,
  Pencil,
  Plus,
  SlidersHorizontal,
  Trash2,
} from "lucide-react"
import { useTranslation } from "react-i18next"
import { Reorder } from "motion/react"

import { cn } from "@/lib/utils"

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"

import { ViewIcon } from "./view-icon"

import { ViewTabItem, type ViewTabDrag } from "./view-tab-item"

interface DatabaseViewTabsProps {
  database: DatabaseSummary | undefined
  isCompactToolbar: boolean
  viewId: string | null
  viewDisplayModes: Record<string, "both" | "icon" | "text">
  databaseId: string
  activeViewMenuOpen: boolean
  setActiveViewMenuOpen: React.Dispatch<React.SetStateAction<boolean>>
  setSelectedViewId: (next: string | null) => void
  openViewSettings: (targetViewId: string, focusName: boolean) => void
  setViewDisplayMode: (targetViewId: string, mode: "both" | "icon" | "text") => void
  mutateView: (action: "duplicate" | "delete" | "default", targetViewId: string) => Promise<void>
  isDatabaseLocked: boolean
  vaultGeneration: number | null
  openCreateViewDialog: () => void
  tabViews: DatabaseViewSummary[]
  setViewOrder: React.Dispatch<React.SetStateAction<string[]>>
  persistViewOrder: () => Promise<void>
  /** Phone: views can be switched, not changed. */
  readOnly?: boolean
}

export function DatabaseViewTabs({
  database,
  isCompactToolbar,
  viewId,
  viewDisplayModes,
  databaseId,
  activeViewMenuOpen,
  setActiveViewMenuOpen,
  setSelectedViewId,
  openViewSettings,
  setViewDisplayMode,
  mutateView,
  isDatabaseLocked,
  vaultGeneration,
  openCreateViewDialog,
  tabViews,
  setViewOrder,
  persistViewOrder,
  readOnly = false,
}: DatabaseViewTabsProps) {
  const { t } = useTranslation()
  return database && database.views.length > 0 ? (
    isCompactToolbar ? (
      (() => {
        const activeView =
          database.views.find((view) => view.viewId === viewId) ?? database.views[0]
        const activeViewDisplayMode =
          viewDisplayModes[`${databaseId}:${activeView.viewId}`] ?? "both"
        const showIcon = activeViewDisplayMode !== "text"
        const showText = activeViewDisplayMode !== "icon"

        return (
          <div className="flex min-w-0 items-center gap-1">
            <DropdownMenu open={activeViewMenuOpen} onOpenChange={setActiveViewMenuOpen}>
              <DropdownMenuTrigger asChild>
                <DatabaseViewTabButton
                  className={cn(
                    "h-8 gap-1.5 rounded-full px-3 text-xs font-medium",
                    "bg-surface-hover text-fg hover:bg-surface-hover/80",
                    activeViewDisplayMode === "icon" && "px-2.5",
                  )}
                  iconOnly={!showText}
                  label={activeView.title}
                  onContextMenu={(event) => {
                    event.preventDefault()
                    setActiveViewMenuOpen(true)
                  }}
                >
                  {showIcon && (
                    <ViewIcon
                      databaseId={databaseId}
                      viewId={activeView.viewId}
                      layout={activeView.layout}
                      className="size-4 shrink-0"
                    />
                  )}
                  {showText && (
                    <span className="truncate max-w-[120px] sm:max-w-[180px]">
                      {activeView.title}
                    </span>
                  )}
                  <ChevronDown className="size-3.5 shrink-0 text-fg-muted" />
                </DatabaseViewTabButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="start"
                className="w-56"
                // Focus must not jump back to the tab: the settings panel takes it.
                onCloseAutoFocus={(event) => event.preventDefault()}
              >
                {(database.views.length > 1 || readOnly) && (
                  <>
                    <DropdownMenuLabel>{t("databaseWorkspace.views")}</DropdownMenuLabel>
                    {database.views.map((v) => {
                      const isCurrent = v.viewId === activeView.viewId
                      return (
                        <DropdownMenuItem
                          key={v.viewId}
                          onSelect={() => setSelectedViewId(v.viewId)}
                          className={cn(isCurrent && "font-medium")}
                        >
                          <ViewIcon
                            databaseId={databaseId}
                            viewId={v.viewId}
                            layout={v.layout}
                            className="size-4 shrink-0"
                          />
                          <span className="flex-1 truncate">{v.title}</span>
                          {isCurrent && <Check className="size-4 text-accent" />}
                        </DropdownMenuItem>
                      )
                    })}
                    <DropdownMenuSeparator />
                  </>
                )}
                {readOnly ? null : (
                  <>
                    <DropdownMenuItem onSelect={() => openViewSettings(activeView.viewId, true)}>
                      <Pencil className="size-4" />
                      {t("databaseWorkspace.renameView")}
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => openViewSettings(activeView.viewId, false)}>
                      <SlidersHorizontal className="size-4" />
                      {t("databaseWorkspace.editView")}
                    </DropdownMenuItem>
                    <DropdownMenuSub>
                      <DropdownMenuSubTrigger>
                        <Eye className="size-4" />
                        <span>{t("databaseWorkspace.viewDisplay")}</span>
                      </DropdownMenuSubTrigger>
                      <DropdownMenuSubContent className="w-48">
                        <DropdownMenuItem
                          onSelect={() => setViewDisplayMode(activeView.viewId, "both")}
                        >
                          <span className="flex-1">
                            {t("databaseWorkspace.viewDisplayIconAndText")}
                          </span>
                          {activeViewDisplayMode === "both" && (
                            <Check className="size-4 text-accent" />
                          )}
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onSelect={() => setViewDisplayMode(activeView.viewId, "icon")}
                        >
                          <span className="flex-1">
                            {t("databaseWorkspace.viewDisplayIconOnly")}
                          </span>
                          {activeViewDisplayMode === "icon" && (
                            <Check className="size-4 text-accent" />
                          )}
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onSelect={() => setViewDisplayMode(activeView.viewId, "text")}
                        >
                          <span className="flex-1">
                            {t("databaseWorkspace.viewDisplayTextOnly")}
                          </span>
                          {activeViewDisplayMode === "text" && (
                            <Check className="size-4 text-accent" />
                          )}
                        </DropdownMenuItem>
                      </DropdownMenuSubContent>
                    </DropdownMenuSub>
                    <DropdownMenuItem
                      onSelect={() => void mutateView("duplicate", activeView.viewId)}
                    >
                      <Copy className="size-4" />
                      {t("databaseWorkspace.duplicateView")}
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      className="text-danger focus:text-danger"
                      disabled={database.views.length <= 1}
                      onSelect={() => void mutateView("delete", activeView.viewId)}
                    >
                      <Trash2 className="size-4" />
                      {t("databaseWorkspace.deleteView")}
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      disabled={isDatabaseLocked || vaultGeneration === null}
                      onSelect={openCreateViewDialog}
                    >
                      <Plus className="size-4" />
                      {t("databaseWorkspace.addView")}
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        )
      })()
    ) : (
      <div className="group/views flex min-w-0 items-center gap-1">
        <Reorder.Group
          as="nav"
          axis="x"
          values={tabViews}
          onReorder={(next) => setViewOrder(next.map((view) => view.viewId))}
          aria-label={t("databaseWorkspace.views")}
          // No scrollbars: a dragged tab may overflow by a pixel, and the strip scrolls with the wheel.
          className="flex min-w-0 items-center gap-1 overflow-x-auto overflow-y-hidden scrollbar-none [&::-webkit-scrollbar]:hidden"
        >
          {tabViews.map((view) => {
            const isActive = view.viewId === viewId
            const viewDisplayMode = viewDisplayModes[`${databaseId}:${view.viewId}`] ?? "both"
            const showIcon = viewDisplayMode !== "text"
            const showText = viewDisplayMode !== "icon"

            const menuContent = (
              <DropdownMenuContent
                align="start"
                className="w-56"
                // Focus must not jump back to the tab: the settings panel takes it.
                onCloseAutoFocus={(event) => event.preventDefault()}
              >
                <DropdownMenuItem onSelect={() => openViewSettings(view.viewId, true)}>
                  <Pencil className="size-4" />
                  {t("databaseWorkspace.renameView")}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => openViewSettings(view.viewId, false)}>
                  <SlidersHorizontal className="size-4" />
                  {t("databaseWorkspace.editView")}
                </DropdownMenuItem>
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger>
                    <Eye className="size-4" />
                    <span>{t("databaseWorkspace.viewDisplay")}</span>
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent className="w-48">
                    <DropdownMenuItem onSelect={() => setViewDisplayMode(view.viewId, "both")}>
                      <span className="flex-1">
                        {t("databaseWorkspace.viewDisplayIconAndText")}
                      </span>
                      {viewDisplayMode === "both" && <Check className="size-4 text-accent" />}
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => setViewDisplayMode(view.viewId, "icon")}>
                      <span className="flex-1">{t("databaseWorkspace.viewDisplayIconOnly")}</span>
                      {viewDisplayMode === "icon" && <Check className="size-4 text-accent" />}
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => setViewDisplayMode(view.viewId, "text")}>
                      <span className="flex-1">{t("databaseWorkspace.viewDisplayTextOnly")}</span>
                      {viewDisplayMode === "text" && <Check className="size-4 text-accent" />}
                    </DropdownMenuItem>
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
                <DropdownMenuItem onSelect={() => void mutateView("duplicate", view.viewId)}>
                  <Copy className="size-4" />
                  {t("databaseWorkspace.duplicateView")}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  className="text-danger focus:text-danger"
                  disabled={database.views.length <= 1}
                  onSelect={() => void mutateView("delete", view.viewId)}
                >
                  <Trash2 className="size-4" />
                  {t("databaseWorkspace.deleteView")}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  disabled={isDatabaseLocked || vaultGeneration === null}
                  onSelect={openCreateViewDialog}
                >
                  <Plus className="size-4" />
                  {t("databaseWorkspace.addView")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            )

            const renderTab = (drag: ViewTabDrag) => {
              if (isActive) {
                return (
                  <DropdownMenu
                    open={!readOnly && activeViewMenuOpen}
                    onOpenChange={setActiveViewMenuOpen}
                  >
                    <DropdownMenuTrigger asChild>
                      <DatabaseViewTabButton
                        className={cn(
                          "h-8 gap-1.5 rounded-full px-3 text-xs font-medium",
                          "bg-surface-hover text-fg hover:bg-surface-hover/80",
                          viewDisplayMode === "icon" && "px-2.5",
                        )}
                        iconOnly={!showText}
                        label={view.title}
                        // A press that moves drags the tab; a plain click opens the menu.
                        onPointerDown={(event) => {
                          event.preventDefault()
                          drag.startWatch(event)
                        }}
                        onClick={() => {
                          if (!drag.consumeClick()) setActiveViewMenuOpen((open) => !open)
                        }}
                        onContextMenu={(event) => {
                          event.preventDefault()
                          setActiveViewMenuOpen(true)
                        }}
                      >
                        {showIcon && (
                          <ViewIcon
                            databaseId={databaseId}
                            viewId={view.viewId}
                            layout={view.layout}
                            className="size-4 shrink-0"
                          />
                        )}
                        {showText && <span>{view.title}</span>}
                      </DatabaseViewTabButton>
                    </DropdownMenuTrigger>
                    {menuContent}
                  </DropdownMenu>
                )
              }

              return (
                <DatabaseViewTabButton
                  key={view.viewId}
                  className={cn(
                    "h-8 gap-1.5 rounded-full px-3 text-xs font-normal",
                    "text-fg-muted hover:bg-surface-hover/50 hover:text-fg",
                    viewDisplayMode === "icon" && "px-2.5",
                  )}
                  iconOnly={!showText}
                  label={view.title}
                  onPointerDown={drag.startWatch}
                  onClick={() => {
                    if (!drag.consumeClick()) setSelectedViewId(view.viewId)
                  }}
                  onContextMenu={(event) => {
                    event.preventDefault()
                    setSelectedViewId(view.viewId)
                    setActiveViewMenuOpen(true)
                  }}
                >
                  {showIcon && (
                    <ViewIcon
                      databaseId={databaseId}
                      viewId={view.viewId}
                      layout={view.layout}
                      className="size-4 shrink-0"
                    />
                  )}
                  {showText && <span>{view.title}</span>}
                </DatabaseViewTabButton>
              )
            }
            return (
              <ViewTabItem
                key={view.viewId}
                value={view}
                disabled={isDatabaseLocked || vaultGeneration === null}
                onDropped={persistViewOrder}
              >
                {renderTab}
              </ViewTabItem>
            )
          })}
        </Reorder.Group>
        {readOnly ? null : (
          <IconButton
            size="icon-sm"
            label={t("databaseWorkspace.addView")}
            className="rounded-full opacity-0 group-hover/views:opacity-100 focus-visible:opacity-100 hover:bg-surface-hover/50"
            disabled={isDatabaseLocked || vaultGeneration === null}
            onClick={openCreateViewDialog}
          >
            <Plus className="size-4" />
          </IconButton>
        )}
      </div>
    )
  ) : (
    <div />
  )
}

type DatabaseViewTabButtonProps = Pick<
  React.ComponentProps<"button">,
  "children" | "className" | "onClick" | "onContextMenu" | "onPointerDown" | "ref"
> & {
  iconOnly: boolean
  label: string
}

function DatabaseViewTabButton({
  iconOnly,
  label,
  className,
  ...props
}: DatabaseViewTabButtonProps) {
  if (iconOnly) {
    return (
      <IconButton
        {...props}
        label={label}
        variant={null}
        size="icon-sm"
        className={cn(className, "w-auto")}
      />
    )
  }
  return (
    <Button
      {...props}
      type="button"
      variant={null}
      size={null}
      className={className}
      aria-label={label}
    />
  )
}
