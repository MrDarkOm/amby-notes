import * as React from "react"
import { useTranslation } from "react-i18next"
import { motion, useIsPresent } from "motion/react"
import { Columns2, FileText, Pin, PinOff, Rows2, X } from "lucide-react"
import { MotionIconButton } from "@/components/ui/icon-button"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu"
import { cn } from "@/lib/utils"
import { isComposingKeyEvent, isEnterKey } from "@/lib/keyboard"
import { motionTransition, motionTransitions } from "@/lib/motion-config"
import type { HeaderTab } from "@/lib/modules/host/editor-types"
import { beginTabPointerDown } from "../pane-dnd"
import { hasTabIcon } from "./has-tab-icon"
import { TabIcon } from "./tab-icon"

export interface TabItemProps {
  tab: HeaderTab
  paneId?: string
  isSelected: boolean
  /** The one tab of the strip that is in the Tab order; defaults to the selected one. */
  isTabStop?: boolean
  isPaneFocused?: boolean
  isUnsaved?: boolean
  showDivider?: boolean
  totalTabsInPane?: number
  onTabChange: (key: string) => void
  onTabClose: (key: string) => void
  onCloseOtherTabs?: (key: string) => void
  onCloseAllTabs?: () => void
  onSplitRight?: (key: string) => void
  onSplitDown?: (key: string) => void
  onClosePane?: () => void
  onTogglePinned?: (key: string) => void
}

export function TabItem({
  tab,
  paneId = "pane-root",
  isSelected,
  isTabStop = isSelected,
  isPaneFocused = true,
  isUnsaved,
  showDivider,
  totalTabsInPane = 1,
  onTabChange,
  onTabClose,
  onCloseOtherTabs,
  onCloseAllTabs,
  onSplitRight,
  onSplitDown,
  onClosePane,
  onTogglePinned,
}: TabItemProps) {
  const { t } = useTranslation()
  const [isHovered, setIsHovered] = React.useState(false)
  // False while a closed tab is still folding away with the props it had.
  const isPresent = useIsPresent()

  return (
    <motion.div
      key={tab.key}
      data-tab-item-key={tab.key}
      data-active-tab={isSelected || undefined}
      data-closing={!isPresent || undefined}
      initial={{ opacity: 0, scale: 0.96 }}
      animate={{ opacity: 1, scale: 1 }}
      // A closing tab folds its width away in the normal flow, so its neighbours slide over at
      // once and stay in the flow; nothing is lifted out with absolute positioning.
      exit={{
        opacity: 0,
        width: 0,
        minWidth: 0,
        paddingLeft: 0,
        paddingRight: 0,
        marginRight: -4,
        transition: motionTransitions.default,
      }}
      transition={motionTransitions.fast}
      role="tab"
      aria-selected={isSelected}
      // Only an icon is drawn on a pinned tab.
      aria-label={tab.pinned ? tab.title : undefined}
      data-pinned-tab={tab.pinned || undefined}
      tabIndex={isTabStop ? 0 : -1}
      onKeyDown={(e) => {
        // Keys pressed inside the tab (the close button) belong to that control.
        if (e.target !== e.currentTarget || e.defaultPrevented) return
        if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
        if (isEnterKey(e) || e.key === " ") {
          if (e.key === " " && isComposingKeyEvent(e)) return
          e.preventDefault()
          onTabChange(tab.key)
        } else if (e.key === "Delete" || e.key === "Backspace") {
          e.preventDefault()
          // A pinned tab closes only by its menu, never by a stray key or click.
          if (tab.pinned) return
          // Keep the keyboard place: focus the neighbour before this tab goes away.
          const items = Array.from(
            e.currentTarget
              .closest('[data-pane-tab-bar], [role="tablist"]')
              ?.querySelectorAll<HTMLElement>('[role="tab"]') ?? [],
          )
          const index = items.indexOf(e.currentTarget)
          items[index + 1 < items.length ? index + 1 : index - 1]?.focus()
          onTabClose(tab.key)
        }
      }}
      onClick={() => onTabChange(tab.key)}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      onPointerDown={(e) => {
        if (e.button === 0 && !(e.target as HTMLElement).closest("button")) {
          beginTabPointerDown({
            tabKey: tab.key,
            title: tab.title,
            sourcePaneId: paneId,
            startX: e.clientX,
            startY: e.clientY,
          })
        }
      }}
      onMouseDown={(e) => {
        if (e.button === 1) {
          e.preventDefault()
          if (!tab.pinned) onTabClose(tab.key)
        }
      }}
      title={tab.title}
      className={cn(
        "amby-tab-item group relative flex cursor-pointer items-center self-center rounded-lg border text-sm select-none",
        tab.pinned ? "w-9 shrink-0 justify-center" : "w-48 shrink justify-between px-2.5",
        // The smallest width still tells notes without an icon apart by the start of their title;
        // the unsaved mark needs its own room.
        !tab.pinned && (isUnsaved ? "min-w-29" : "min-w-26"),
        isSelected
          ? "h-10 self-end text-fg border-0"
          : "h-8 text-fg-muted border-transparent hover:bg-surface-hover/40 hover:text-fg",
      )}
    >
      {isSelected && (
        // One surface per tab bar, shared through `layoutId`, so it slides to the newly selected
        // tab like the dock's section plate.
        <motion.div
          layoutId={`active-tab-surface-${paneId}`}
          transition={motionTransition(motionTransitions.slow)}
          className={cn(
            "amby-active-tab-surface absolute inset-0 border",
            isPaneFocused ? "border-line/80" : "border-line/50",
          )}
        />
      )}
      {showDivider && !isHovered && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute right-[-2.5px] inset-y-0 my-auto h-3.5 w-px bg-line/60 rounded-full"
        />
      )}
      <ContextMenu>
        <ContextMenuTrigger asChild>
          {tab.pinned ? (
            <div className="relative z-10 flex h-full flex-1 items-center justify-center">
              {hasTabIcon(tab) ? <TabIcon tab={tab} /> : <FileText className="size-4" />}
              {isUnsaved && (
                <span className="absolute top-1 right-1 size-1.5 rounded-full bg-fg-muted" />
              )}
            </div>
          ) : (
            <div className="relative z-10 flex min-w-0 flex-1 items-center justify-between gap-1">
              <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden pr-1">
                {isUnsaved && <span className="size-1.5 shrink-0 rounded-full bg-fg-muted" />}
                {hasTabIcon(tab) && (
                  <span
                    className="flex size-4 shrink-0 items-center justify-center"
                    aria-hidden="true"
                  >
                    <TabIcon tab={tab} />
                  </span>
                )}
                <span className="min-w-0 flex-1 truncate">{tab.title}</span>
              </div>
              <MotionIconButton
                label={t("tabs.closeTab")}
                tabIndex={-1}
                onClick={(e) => {
                  e.stopPropagation()
                  onTabClose(tab.key)
                }}
                className="relative z-10 size-6"
                whileTap={{ scale: 0.9 }}
                animate={{
                  opacity: isSelected ? 1 : isHovered ? 1 : 0,
                  scale: isSelected ? 1 : isHovered ? 1 : 0.8,
                }}
                transition={motionTransitions.fast}
                style={{
                  pointerEvents: isSelected || isHovered ? "auto" : "none",
                }}
              >
                <X className="size-3.5" />
              </MotionIconButton>
            </div>
          )}
        </ContextMenuTrigger>
        <ContextMenuContent className="w-52 border-line bg-surface-overlay text-fg">
          {onSplitRight && (
            <ContextMenuItem onSelect={() => onSplitRight(tab.key)}>
              <Columns2 className="size-3.5 text-fg-muted" />
              {t("tabs.splitRight")}
            </ContextMenuItem>
          )}
          {onSplitDown && (
            <ContextMenuItem onSelect={() => onSplitDown(tab.key)}>
              <Rows2 className="size-3.5 text-fg-muted" />
              {t("tabs.splitDown")}
            </ContextMenuItem>
          )}
          {(onSplitRight || onSplitDown) && <ContextMenuSeparator />}
          {onTogglePinned && (
            <ContextMenuItem onSelect={() => onTogglePinned(tab.key)}>
              {tab.pinned ? (
                <PinOff className="size-3.5 text-fg-muted" />
              ) : (
                <Pin className="size-3.5 text-fg-muted" />
              )}
              {t(tab.pinned ? "tabs.unpinTab" : "tabs.pinTab")}
            </ContextMenuItem>
          )}
          <ContextMenuItem onSelect={() => onTabClose(tab.key)}>
            <X className="size-3.5 text-fg-muted" />
            {t("tabs.closeTab")}
          </ContextMenuItem>
          {onCloseOtherTabs && totalTabsInPane > 1 && (
            <ContextMenuItem onSelect={() => onCloseOtherTabs(tab.key)}>
              <X className="size-3.5 text-fg-muted" />
              {t("tabs.closeOthers")}
            </ContextMenuItem>
          )}
          {onClosePane && (
            <ContextMenuItem onSelect={onClosePane}>
              <X className="size-3.5 text-fg-muted" />
              {t("tabs.closePane")}
            </ContextMenuItem>
          )}
          {onCloseAllTabs && (
            <ContextMenuItem onSelect={onCloseAllTabs}>
              <X className="size-3.5 text-fg-muted" />
              {t("tabs.closeAll")}
            </ContextMenuItem>
          )}
        </ContextMenuContent>
      </ContextMenu>
    </motion.div>
  )
}
