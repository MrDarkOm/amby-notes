"use client"

import { IconButton, MotionIconButton } from "@/components/ui/icon-button"
import { IS_SITE_DEMO } from "@/lib/site-demo"
import * as React from "react"
import {
  ArrowDownUp,
  ArrowLeft,
  ArrowRight,
  Check,
  Download,
  Ellipsis,
  EyeOff,
  FolderSync,
  LayoutTemplate,
  PanelsTopLeft,
  Pin,
  Plus,
  RotateCcw,
  Save,
  Settings2,
  Undo2,
  Upload,
  Zap,
} from "lucide-react"
import { useTranslation } from "react-i18next"
import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import { MotionSpinner } from "@/lib/motion"

import { cn } from "@/lib/utils"
import { motionTransitions } from "@/lib/motion-config"
import {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "@/components/ui/context-menu"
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
import { type ActivityButton, type ButtonDef, type PanelId, type Side } from "./panel-registry"
import { buttonLabel, findButtonDef, buttonsForSide } from "./panel-definitions"
import { canHideButton } from "./activity-buttons"
import { DockClickMenu } from "./dock-click-menu"
import { sectionsThatFit, splitSections } from "./dock-overflow"
import { moduleHost, usePanelContributionsVersion } from "@/lib/modules/host"
import {
  settingsLabelKeyForActivityButton,
  settingsTargetForActivityButton,
  type SettingsNavigationTarget,
} from "./settings-navigation"
import type { useRefreshSync } from "./sync/use-refresh-sync"
import { syncErrorMessage } from "@/lib/sync/sync-errors"
import { syncInactiveText } from "./sync/sync-inactive"
import { SYNC_ACTION_ICONS } from "./sync/sync-action-icons"
import { SyncInactiveMenu } from "./sync/sync-inactive-menu"
import { useNoticesDockSummary } from "./sync/use-notices-dock-summary"
import { useNoticesStackStore } from "./notices/use-notices-stack-store"
import { noticeBadgeClass } from "./notices/notice-look"
import type { HelpContext } from "./help-modal"
import { useSettingsStore } from "./use-settings-store"

interface ActivityBarProps {
  refreshSync?: ReturnType<typeof useRefreshSync>
  side: Side
  buttons: ActivityButton[]
  activeView: PanelId | null
  isPanelOpen: boolean
  /** The panel floats over the note (narrow window): the rail stays above it. */
  raised?: boolean
  onActivate: (defId: string) => void
  /** Absent while the other dock is off: there is nowhere to move a button to. */
  onMoveToOtherSide?: (defId: string) => void
  onPointerDownButton: (defId: string) => (event: React.PointerEvent<HTMLElement>) => void
  draggingId: string | null
  presets?: { id: string; label: string; hint?: string }[]
  /** The running modules or dock differ from what the active preset stores. */
  presetModified?: boolean
  canSaveActivePreset?: boolean
  onSaveActivePreset?: () => void
  onSavePresetAs?: () => void
  onResetActivePreset?: () => void
  /** Opens the choice of a starting set to put the preset back to. */
  onResetPresetTo?: () => void
  activePresetId?: string
  onSwitchPreset?: (id: string) => void
  onImportPreset?: () => void
  onExportPreset?: () => void
  panelScope?: "global" | "workspace"
  onSetPanelScope?: (scope: "global" | "workspace") => void
  pinned?: boolean
  autoHideReveal?: boolean
  onPinnedChange?: (pinned: boolean) => void
  onAutoHideChange?: (hovering: boolean) => void
  /** Hides or shows a button on its dock; absent where the dock cannot be changed. */
  onSetButtonHidden?: (defId: string, hidden: boolean) => void
  onOpenSettings: (target: SettingsNavigationTarget) => void
  helpContext?: HelpContext
}

type ActivityZone = "view" | "action"

const px = (value: string) => Number.parseFloat(value) || 0

/**
 * How many section buttons fit above the action buttons, which are never hidden. Everything is
 * read from the rendered dock, so the density and the theme need no numbers here.
 */
function useSectionSlots(barRef: React.RefObject<HTMLDivElement | null>): number | null {
  const [slots, setSlots] = React.useState<number | null>(null)
  const measure = React.useCallback(() => {
    const bar = barRef.current
    const strip = bar?.querySelector<HTMLElement>("[data-activity-zone-items]")
    const actions = bar?.querySelector<HTMLElement>("div[data-activity-zone='action']")
    // The dragged button is out of the flow, so the first one with a height is measured.
    const item = Array.from(strip?.children ?? [])
      .map((child) => (child as HTMLElement).offsetHeight)
      .find((height) => height > 0)
    if (!bar || !strip || !actions || !item) return
    const barStyle = getComputedStyle(bar)
    const zoneStyle = getComputedStyle(strip.parentElement ?? strip)
    const stripStyle = getComputedStyle(strip)
    const actionStyle = getComputedStyle(actions)
    const heights = Array.from(actions.children).map((child) => (child as HTMLElement).offsetHeight)
    const actionsHeight =
      heights.reduce((sum, height) => sum + height, 0) +
      Math.max(0, heights.filter((height) => height > 0).length - 1) * px(actionStyle.rowGap) +
      px(actionStyle.paddingTop) +
      px(actionStyle.paddingBottom)
    setSlots(
      sectionsThatFit({
        available:
          bar.clientHeight -
          px(barStyle.paddingTop) -
          px(barStyle.paddingBottom) -
          px(zoneStyle.paddingTop) -
          px(zoneStyle.paddingBottom) -
          actionsHeight,
        item,
        gap: px(stripStyle.rowGap),
        padding: px(stripStyle.paddingTop) + px(stripStyle.paddingBottom),
      }),
    )
  }, [barRef])
  // Buttons, density and theme change with a render; the height of the window does not.
  React.useLayoutEffect(measure)
  React.useLayoutEffect(() => {
    if (!barRef.current) return
    const sizes = new ResizeObserver(measure)
    sizes.observe(barRef.current)
    return () => sizes.disconnect()
  }, [barRef, measure])
  return slots
}

/** Lets the tab fade out when it goes; under reduced motion it is removed at once. */
function TabPresence({ animated, children }: { animated: boolean; children: React.ReactNode }) {
  return animated ? <AnimatePresence initial={false}>{children}</AnimatePresence> : <>{children}</>
}

function findDef(defId: string): ButtonDef | undefined {
  return findButtonDef(defId)
}

export function ActivityBar({
  side,
  buttons,
  activeView,
  isPanelOpen,
  raised,
  onActivate,
  onMoveToOtherSide,
  onPointerDownButton,
  draggingId,
  presets,
  presetModified = false,
  canSaveActivePreset = false,
  onSaveActivePreset,
  onSavePresetAs,
  onResetActivePreset,
  onResetPresetTo,
  activePresetId,
  onSwitchPreset,
  onImportPreset,
  onExportPreset,
  panelScope,
  onSetPanelScope,
  pinned = true,
  autoHideReveal = false,
  onPinnedChange,
  onAutoHideChange,
  onSetButtonHidden,
  onOpenSettings,
  helpContext,
  refreshSync,
}: ActivityBarProps) {
  const { t } = useTranslation()
  const dockWidth = useSettingsStore((state) => (state.prefs.density === "compact" ? 32 : 48))
  const reducedMotion = useReducedMotion()
  const noticesSummary = useNoticesDockSummary()
  const stackOpen = useNoticesStackStore((state) => state.isOpen)
  const [isAutoHideHover, setIsAutoHideHover] = React.useState(false)
  const isExpanded = pinned || autoHideReveal || isAutoHideHover
  // Subscribe to panel registry changes (e.g. a plugin toggling whether its panel lives in the dock).
  usePanelContributionsVersion()
  const sideButtons = buttonsForSide(buttons, side).filter((button) =>
    moduleHost.panels.isDockVisible(button.defId),
  )
  // Every zone keeps its hidden buttons: its menu lists them so they can be shown again.
  const zoneButtons = (zone: ActivityZone) =>
    sideButtons.filter((button) => findDef(button.defId)?.kind === zone)
  const viewButtons = zoneButtons("view").filter((button) => !button.hidden)
  const barRef = React.useRef<HTMLDivElement>(null)
  const slots = useSectionSlots(barRef)
  const sections = splitSections(
    viewButtons.map((button) => button.defId),
    slots,
    activeView,
  )
  const actionButtons = zoneButtons("action").filter((button) => !button.hidden)

  function presetMenu() {
    const itemClass = "flex items-center gap-2 text-ui focus:bg-surface-hover focus:text-fg"
    const activePreset = (presets ?? []).find((preset) => preset.id === activePresetId)
    return (
      <DropdownMenuContent
        side={side === "left" ? "right" : "left"}
        align="end"
        className="w-60 border-line bg-surface-overlay text-fg"
      >
        <DropdownMenuLabel className="text-2xs uppercase tracking-wider text-fg-muted">
          {t("activityBar.presetSection")}
        </DropdownMenuLabel>
        {(presets ?? []).map((preset) => (
          <DropdownMenuItem
            key={preset.id}
            title={preset.hint}
            onSelect={() => onSwitchPreset?.(preset.id)}
            className={itemClass}
          >
            <Check
              className={cn(
                "size-3.5",
                preset.id === activePresetId ? "text-accent opacity-100" : "opacity-0",
              )}
            />
            <span className="min-w-0 flex-1 truncate">{preset.label}</span>
            {preset.id === activePresetId && presetModified && (
              <span
                role="img"
                aria-label={t("activityBar.presetModified")}
                title={t("activityBar.presetModified")}
                className="size-1.5 shrink-0 rounded-full bg-accent"
              />
            )}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator className="bg-line" />
        {presetModified && canSaveActivePreset && (
          <DropdownMenuItem onSelect={onSaveActivePreset} className={itemClass}>
            <Save className="size-3.5 text-fg-muted" />
            <span className="min-w-0 flex-1 truncate">
              {t("activityBar.presetSaveChanges", { name: activePreset?.label ?? "" })}
            </span>
          </DropdownMenuItem>
        )}
        {onSavePresetAs && (
          <DropdownMenuItem onSelect={onSavePresetAs} className={itemClass}>
            <Plus className="size-3.5 text-fg-muted" />
            {t("activityBar.presetSaveAs")}
          </DropdownMenuItem>
        )}
        {presetModified && onResetActivePreset && (
          <DropdownMenuItem onSelect={onResetActivePreset} className={itemClass}>
            <Undo2 className="size-3.5 text-fg-muted" />
            {t("activityBar.presetReset")}
          </DropdownMenuItem>
        )}
        {onResetPresetTo && (
          <DropdownMenuItem onSelect={onResetPresetTo} className={itemClass}>
            <RotateCcw className="size-3.5 text-fg-muted" />
            {t("activityBar.presetResetTo")}
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator className="bg-line" />
        <DropdownMenuItem
          onSelect={() => onOpenSettings({ section: "modules" })}
          className={itemClass}
        >
          <Settings2 className="size-3.5 text-fg-muted" />
          {t("activityBar.presetManage")}
        </DropdownMenuItem>
        {(onExportPreset || onImportPreset) && (
          <DropdownMenuSub>
            <DropdownMenuSubTrigger className={itemClass}>
              <ArrowDownUp className="size-3.5 text-fg-muted" />
              {t("activityBar.presetTransfer")}
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="border-line bg-surface-overlay text-fg">
              {onExportPreset && (
                <DropdownMenuItem onSelect={onExportPreset} className={itemClass}>
                  <Download className="size-3.5 text-fg-muted" />
                  {t("activityBar.exportCurrent")}
                </DropdownMenuItem>
              )}
              {onImportPreset && (
                <DropdownMenuItem onSelect={onImportPreset} className={itemClass}>
                  <Upload className="size-3.5 text-fg-muted" />
                  {t("activityBar.importPreset")}
                </DropdownMenuItem>
              )}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        )}
        {onSetPanelScope && (
          <DropdownMenuSub>
            <DropdownMenuSubTrigger className={itemClass} title={t("activityBar.layoutHint")}>
              <LayoutTemplate className="size-3.5 text-fg-muted" />
              {t("activityBar.layoutSection")}
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="border-line bg-surface-overlay text-fg">
              {(
                [
                  { id: "global", labelKey: "activityBar.layoutGlobal" },
                  { id: "workspace", labelKey: "activityBar.layoutWorkspace" },
                ] as const
              ).map((option) => (
                <DropdownMenuItem
                  key={option.id}
                  onSelect={() => onSetPanelScope(option.id)}
                  className={itemClass}
                >
                  <Check
                    className={cn(
                      "size-3.5",
                      option.id === panelScope ? "text-accent opacity-100" : "opacity-0",
                    )}
                  />
                  {t(option.labelKey)}
                </DropdownMenuItem>
              ))}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        )}
      </DropdownMenuContent>
    )
  }

  /** The switches of the buttons in a zone. Switching keeps the menu open for the next one. */
  function zoneToggleItems(zone: ActivityZone) {
    if (!onSetButtonHidden) return []
    return zoneButtons(zone).flatMap((button) => {
      const def = findDef(button.defId)
      // A button that cannot be hidden (Settings) is not listed at all.
      if (!def || !canHideButton(def.id)) return []
      const Icon = def.icon
      return [
        <ContextMenuCheckboxItem
          key={def.id}
          data-dock-toggle={def.id}
          indicatorPosition="right"
          checked={!button.hidden}
          onSelect={(event) => event.preventDefault()}
          onCheckedChange={(checked) => onSetButtonHidden(def.id, !checked)}
          className="gap-2 text-ui"
        >
          <Icon className="size-4 text-fg-muted" />
          {buttonLabel(def, t)}
        </ContextMenuCheckboxItem>,
      ]
    })
  }

  /**
   * The end of every dock menu: pinning the dock, plus both section-button and action-button
   * submenus (whenever that dock has toggleable buttons in each zone) so either group can be
   * configured from anywhere on the activity bar.
   */
  function dockMenuItems() {
    const zoneSubmenu = (zone: ActivityZone) => {
      if (!onSetButtonHidden) return null
      const items = zoneToggleItems(zone)
      if (items.length === 0) return null
      const Icon = zone === "view" ? PanelsTopLeft : Zap
      return (
        <ContextMenuSub>
          <ContextMenuSubTrigger data-dock-zone-buttons={zone} className="gap-2 text-ui">
            <Icon aria-hidden="true" className="size-4 text-fg-muted" />
            {t(zone === "view" ? "activityBar.zoneSections" : "activityBar.zoneActions")}
          </ContextMenuSubTrigger>
          <ContextMenuSubContent className="min-w-56 border-line bg-surface-overlay p-1 text-fg">
            {items}
          </ContextMenuSubContent>
        </ContextMenuSub>
      )
    }

    return (
      <>
        <ContextMenuCheckboxItem
          indicatorPosition="right"
          checked={pinned}
          onCheckedChange={onPinnedChange}
          className="gap-2 text-ui"
        >
          <Pin className="size-4 text-fg-muted" />
          {t(side === "left" ? "dock.pinLeft" : "dock.pinRight")}
        </ContextMenuCheckboxItem>
        {zoneSubmenu("view")}
        {zoneSubmenu("action")}
      </>
    )
  }

  /** A zone's own menu (a right click beside the buttons): the dock part of the button menus. */
  function zoneMenu() {
    return (
      <ContextMenuContent className="min-w-64 w-auto border-line bg-surface-overlay p-1 text-fg">
        {dockMenuItems()}
      </ContextMenuContent>
    )
  }

  /** The sections there is no room for. Action buttons never go here. */
  function moreSections(ids: string[]) {
    return (
      <div className="relative flex">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton
              variant={null}
              size="icon-sm"
              label={t("activityBar.moreSections")}
              data-tooltip-side={side === "left" ? "right" : "left"}
              // A button dropped below the last visible one goes before the first hidden one.
              data-activity-more={ids[0]}
              // Pressed by CSS: Motion turns Enter into a pointer press, which would close the menu.
              className="amby-activity-button relative flex size-(--amby-dock-button-size) items-center justify-center rounded-md border border-transparent text-fg-muted active:scale-88 hover:bg-surface-hover hover:text-fg data-[state=open]:bg-surface-hover data-[state=open]:text-fg"
            >
              <Ellipsis className="size-4" />
            </IconButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            side={side === "left" ? "right" : "left"}
            align="start"
            className="min-w-48 border-line bg-surface-overlay text-fg"
          >
            {ids.map((id) => {
              const def = findDef(id)
              if (!def) return null
              const Icon = def.icon
              return (
                <DropdownMenuItem
                  key={id}
                  data-more-section={id}
                  onSelect={() => onActivate(id)}
                  className="flex items-center gap-2 text-ui focus:bg-surface-hover focus:text-fg"
                >
                  <Icon className="size-4 text-fg-muted" />
                  {buttonLabel(def, t)}
                </DropdownMenuItem>
              )
            })}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    )
  }

  function renderButton(button: ActivityButton, zone: ActivityZone) {
    const def = findDef(button.defId)
    if (!def) return null
    // The bell is lit while the stack of the notification centre is open.
    const isActive =
      def.id === "notices" ? stackOpen : def.kind === "view" && isPanelOpen && activeView === def.id
    const isDragging = draggingId === def.id
    const sync = def.id === "refresh" ? refreshSync : undefined
    // While sync does not work the button opens a menu with the reason and the way to fix it.
    const syncInactive = sync?.inactive ?? null
    const Icon = def.icon
    const label = syncInactive
      ? syncInactiveText(syncInactive, t)
      : sync
        ? `${t("sync.refresh.action")} — ${t(`sync.refresh.${sync.state}`)}${sync.error ? `: ${syncErrorMessage(sync.error, t)}` : ""}`
        : def.id === "notices" && noticesSummary
          ? t("actions.noticesCount", { count: noticesSummary.count })
          : def.id === "help" && helpContext && helpContext !== "workspace"
            ? t("actions.helpWithContext", { context: t(`help.tabs.${helpContext}`) })
            : buttonLabel(def, t)
    const settingsTarget = settingsTargetForActivityButton(def.id)
    const settingsLabelKey = settingsLabelKeyForActivityButton(def.id)
    const element = (
      <MotionIconButton
        variant={null}
        size="icon-sm"
        label={label}
        draggable={false}
        disabled={sync?.busy || (IS_SITE_DEMO && def.id === "settings")}
        aria-busy={sync ? sync.busy || sync.state === "running" : undefined}
        data-tooltip-side={side === "left" ? "right" : "left"}
        data-sync-state={sync?.state}
        data-activity-button={def.id}
        data-activity-zone={zone}
        aria-expanded={def.id === "notices" ? stackOpen : undefined}
        aria-pressed={def.kind === "view" ? isActive : undefined}
        data-active={isActive || undefined}
        data-dragging={isDragging || undefined}
        onPointerDown={(event) => {
          // Keep activity-bar drag gestures from reaching the tree's document
          // pointer handler when the bar sits directly beside the file list.
          event.stopPropagation()
          onPointerDownButton(def.id)(event)
        }}
        onDragStart={(event) => event.preventDefault()}
        // A click on Settings leaves the focus in the note, so closing the window gives it back
        // there and typing goes on. From the keyboard the button has the focus and gets it back.
        onMouseDown={settingsTarget ? (event) => event.preventDefault() : undefined}
        onClick={(event) => {
          if (event.currentTarget.getAttribute("data-suppress-click") === "true") {
            event.preventDefault()
            event.stopPropagation()
            event.currentTarget.removeAttribute("data-suppress-click")
            return
          }
          if (def.id !== "presets" && !syncInactive) onActivate(def.id)
        }}
        className={cn(
          "amby-activity-button relative flex size-(--amby-dock-button-size) items-center justify-center rounded-md border text-fg-muted",
          "border-transparent",
          isActive
            ? def.kind === "view"
              ? "text-fg font-medium"
              : "bg-surface-hover text-fg font-medium"
            : "hover:bg-surface-hover hover:text-fg",
        )}
        whileTap={{ scale: 0.88, y: 1 }}
        transition={motionTransitions.fast}
      >
        {sync && (
          <span
            className="amby-sync-badge"
            data-sync-state={sync.state}
            role="status"
            aria-label={t(`sync.refresh.${sync.state}`)}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" className="size-4">
              <circle cx="12" cy="12" r="4.5" fill="currentColor" />
            </svg>
          </span>
        )}
        {sync && (sync.busy || sync.state === "running") && !reducedMotion ? (
          <MotionSpinner>
            <Icon className={cn("size-4", sync && "amby-sync-arrows")} />
          </MotionSpinner>
        ) : (
          <Icon
            className={cn(
              "size-4",
              sync && "amby-sync-arrows",
              isActive &&
                "fill-accent text-accent [fill-opacity:0.25] [&_path:not([d$=Z]):not([d$=z])]:fill-none",
            )}
          />
        )}

        {def.id === "notices" && noticesSummary && (
          <span
            data-testid="notices-dock-count"
            data-level={noticesSummary.level}
            aria-hidden="true"
            className={cn(
              "absolute -right-1 -top-1 min-w-4 rounded-full border px-1 text-3xs leading-[14px] font-semibold",
              noticeBadgeClass(noticesSummary.level),
            )}
          >
            {noticesSummary.count}
          </span>
        )}
      </MotionIconButton>
    )

    // The open section is a tab of its panel. One element per rail, shared between the buttons by
    // `layoutId`, so it slides when the section changes. A dragged button leaves it behind.
    const showTab = def.kind === "view" && isActive && !isDragging
    return (
      <div key={def.id} className="relative flex">
        <TabPresence animated={!reducedMotion}>
          {showTab && (
            <motion.div
              key="tab"
              layoutId={`dock-tab-${side}`}
              data-dock-tab={side}
              aria-hidden="true"
              className="amby-dock-tab"
              initial={reducedMotion ? false : { opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={reducedMotion ? { duration: 0 } : motionTransitions.slow}
            />
          )}
        </TabPresence>
        <ContextMenu>
          {def.id === "presets" ? (
            <DockClickMenu button={element}>{presetMenu()}</DockClickMenu>
          ) : sync && syncInactive ? (
            <SyncInactiveMenu
              sync={sync}
              reason={syncInactive}
              side={side === "left" ? "right" : "left"}
              onOpenSettings={() => onOpenSettings(settingsTarget)}
            >
              {element}
            </SyncInactiveMenu>
          ) : (
            <ContextMenuTrigger asChild>{element}</ContextMenuTrigger>
          )}
          <ContextMenuContent className="min-w-64 w-auto border-line bg-surface-overlay p-1 text-fg">
            {sync && (
              <>
                {syncInactive?.action && syncInactive.action !== "settings" && (
                  <ContextMenuItem
                    className="flex items-center gap-2 text-ui focus:bg-surface-hover focus:text-fg"
                    disabled={sync.busy || sync.fixBusy}
                    onSelect={() => {
                      const action = syncInactive.action
                      if (action && action !== "settings") void sync.fix(action)
                    }}
                  >
                    {React.createElement(SYNC_ACTION_ICONS[syncInactive.action], {
                      className: "size-4 text-fg-muted",
                    })}
                    {t(`sync.inactive.action.${syncInactive.id}`)}
                  </ContextMenuItem>
                )}
                {syncInactive?.action !== "refresh" && (
                  <ContextMenuItem
                    className="flex items-center gap-2 text-ui focus:bg-surface-hover focus:text-fg"
                    disabled={sync.busy}
                    onSelect={() => void sync.refresh()}
                  >
                    <FolderSync className="size-4 text-fg-muted" />
                    {t("sync.inactive.refreshFiles")}
                  </ContextMenuItem>
                )}
              </>
            )}
            <ContextMenuItem
              className="flex items-center gap-2 text-ui focus:bg-surface-hover focus:text-fg"
              disabled={IS_SITE_DEMO}
              onSelect={() => onOpenSettings(settingsTarget)}
            >
              <Settings2 className="size-4 text-fg-muted" />
              {t(settingsLabelKey)}
            </ContextMenuItem>
            {(onMoveToOtherSide || (onSetButtonHidden && canHideButton(def.id))) && (
              <ContextMenuSeparator />
            )}
            {onMoveToOtherSide && (
              <ContextMenuItem
                className="flex items-center gap-2 text-ui focus:bg-surface-hover focus:text-fg"
                onSelect={() => onMoveToOtherSide(def.id)}
              >
                {side === "left" ? (
                  <ArrowRight className="size-4 text-fg-muted" />
                ) : (
                  <ArrowLeft className="size-4 text-fg-muted" />
                )}
                {side === "left" ? t("activityBar.moveRight") : t("activityBar.moveLeft")}
              </ContextMenuItem>
            )}
            {onSetButtonHidden && canHideButton(def.id) && (
              <ContextMenuItem
                className="flex items-center gap-2 text-ui focus:bg-surface-hover focus:text-fg"
                onSelect={() => onSetButtonHidden(def.id, true)}
              >
                <EyeOff className="size-4 text-fg-muted" />
                {t("activityBar.hideButton")}
              </ContextMenuItem>
            )}
            <ContextMenuSeparator />
            {dockMenuItems()}
          </ContextMenuContent>
        </ContextMenu>
      </div>
    )
  }

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <motion.div
          data-dock-rail={side}
          data-raised={raised || undefined}
          className="relative z-10 shrink-0"
          initial={false}
          animate={{ width: isExpanded ? dockWidth : 4 }}
          transition={motionTransitions.panel}
          onMouseEnter={() => {
            setIsAutoHideHover(true)
            onAutoHideChange?.(true)
          }}
          onMouseLeave={() => {
            setIsAutoHideHover(false)
            onAutoHideChange?.(false)
          }}
        >
          <motion.div
            ref={barRef}
            data-activity-bar={side}
            data-glass-frame=""
            className={cn(
              "absolute inset-y-0 flex flex-col bg-surface",
              side === "left" ? "left-0" : "right-0",
            )}
            style={{ width: "var(--amby-dock-width)" }}
            initial={false}
            animate={{ x: isExpanded ? 0 : (side === "left" ? -1 : 1) * (dockWidth - 4) }}
            transition={motionTransitions.panel}
          >
            {/* The bar is split 2:1 from the top: the upper two thirds hold the section buttons,
                the lower third holds the action buttons; right-clicking anywhere opens the dock
                menu with both button groups available. */}
            <ContextMenu>
              <ContextMenuTrigger asChild>
                <div
                  data-activity-zone="view"
                  className="flex min-h-min flex-[2_1_0%] flex-col items-center"
                >
                  <div
                    data-activity-zone-items=""
                    data-dock-strip={viewButtons.length > 0 ? side : undefined}
                    data-dock-strip-joined={isPanelOpen || undefined}
                    className="amby-dock-strip flex flex-col items-center gap-1.5 py-2"
                  >
                    {sections.shown.map((id) => {
                      const button = viewButtons.find((candidate) => candidate.defId === id)
                      return button && renderButton(button, "view")
                    })}
                    {sections.more.length > 0 && moreSections(sections.more)}
                  </div>
                </div>
              </ContextMenuTrigger>
              {zoneMenu()}
            </ContextMenu>

            <ContextMenu>
              <ContextMenuTrigger asChild>
                <div
                  data-activity-zone="action"
                  className="flex min-h-min flex-[1_1_0%] flex-col items-center justify-end gap-1.5 pb-4"
                >
                  {actionButtons.map((button) => renderButton(button, "action"))}
                </div>
              </ContextMenuTrigger>
              {zoneMenu()}
            </ContextMenu>
          </motion.div>
        </motion.div>
      </ContextMenuTrigger>
      <ContextMenuContent className="min-w-64 w-auto border-line bg-surface-overlay p-1 text-fg">
        {dockMenuItems()}
      </ContextMenuContent>
    </ContextMenu>
  )
}
