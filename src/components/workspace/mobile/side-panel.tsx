import * as React from "react"
import { useTranslation } from "react-i18next"
import { ChevronsUpDown, Network, Settings, Settings2, X } from "lucide-react"
import { AnimatePresence, motion, useReducedMotion, useTransform } from "motion/react"
import * as Primitive from "@radix-ui/react-dialog"
import { dialogOverlayClassName } from "@/components/ui/dialog-styles"
import type { usePanelSwipe } from "./panel-swipe"
import { Dialog, DialogPortal, DialogTitle } from "@/components/ui/dialog"
import {
  ContextMenu,
  ContextMenuTrigger,
  ContextMenuContent,
  ContextMenuItem,
} from "@/components/ui/context-menu"
import { mobileTransition } from "@/lib/motion-config"
import { MobileVaultPicker } from "./mobile-vault-picker"
import { SectionToolsContext } from "./section-tools"
import { MobileSearchScreen } from "./mobile-search-screen"
import { searchNotes } from "@/lib/storage"
import { useMobileShellStore } from "./use-mobile-shell-store"
import { Button } from "@/components/ui/button"
import { PanelHost } from "../panel-host"
import type { Side } from "../panel-registry"
import { buttonLabel } from "../panel-definitions"
import { sectionsFor, type MobilePanels } from "./mobile-panels"

export function SidePanel({
  panels,
  side,
  swipe,
  graphEnabled,
}: {
  panels: MobilePanels
  side: Side
  swipe: ReturnType<typeof usePanelSwipe>
  graphEnabled: boolean
}) {
  const { close, progress, handlers } = swipe
  const x = useTransform(progress, [0, 1], [side === "left" ? "-100%" : "100%", "0%"])
  const { t } = useTranslation()
  const [choosing, setChoosing] = React.useState(false)
  const [searching, setSearching] = React.useState(false)
  // A section's own controls (search, sorting, tabs) are put away until asked for.
  const [toolsFor, setToolsFor] = React.useState<string | null>(null)
  const reduced = useReducedMotion()
  const [optionsSlot, setOptionsSlot] = React.useState<HTMLDivElement | null>(null)
  const sections = sectionsFor(panels, side)
  const current = sections.find((def) => def.id === panels.activeBySide[side]) ?? sections[0]
  const graph =
    graphEnabled &&
    (side === "left" ? panels.leftButtons : panels.rightButtons).some(
      (b) => b.defId === "network" && !b.hidden,
    )
  const canMove = panels.rightPanelEnabled && sections.length > 1
  const props = panels.panelRenderProps
  function navigate<A extends unknown[]>(action: (...args: A) => void) {
    return (...args: A) => {
      close()
      action(...args)
    }
  }
  if (!current) return null
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      <DialogPortal>
        <Primitive.Overlay asChild>
          <motion.div
            className={dialogOverlayClassName}
            style={{ opacity: progress }}
            {...handlers}
          />
        </Primitive.Overlay>
        <Primitive.Content
          asChild
          aria-describedby={undefined}
          onEscapeKeyDown={(event) => {
            // The topmost layer of the drawer closes first; the view menu closes itself.
            if (document.querySelector("[data-mobile-panel-layer]")) event.preventDefault()
            else if (searching) {
              event.preventDefault()
              setSearching(false)
            } else if (choosing) {
              event.preventDefault()
              setChoosing(false)
            }
          }}
          onOpenAutoFocus={(event) => event.preventDefault()}
        >
          <motion.div
            data-mobile-panel={side}
            {...handlers}
            style={{ x }}
            className={`amby-mobile-panel fixed inset-y-0 z-dialog flex flex-col overflow-hidden bg-panel-bg shadow-3 ${side === "left" ? "left-0 rounded-r-xl border-r" : "right-0 rounded-l-xl border-l"}`}
          >
            <DialogTitle className="sr-only">{buttonLabel(current, t)}</DialogTitle>
            {side === "left" && (
              <div className="amby-mobile-panel-head">
                <MobileVaultPicker close={close} />
                <Button
                  variant="ghost"
                  size="icon"
                  className="amby-mobile-touch-btn amby-mobile-round-btn"
                  data-mobile-action="panel-settings"
                  aria-label={t("common.settings")}
                  onClick={navigate(() => useMobileShellStore.getState().openSettings("root"))}
                >
                  <Settings className="size-5" />
                </Button>
              </div>
            )}
            <div
              inert={choosing}
              className="min-h-0 flex-1"
              data-current-section={current.id}
              data-tools={toolsFor === current.id ? "" : undefined}
            >
              <SectionToolsContext.Provider
                value={{ open: toolsFor === current.id, close: () => setToolsFor(null) }}
              >
                <PanelHost
                  side={side}
                  activeId={current.id}
                  flush
                  props={{
                    ...props,
                    workspaceSwitcher: null,
                    mobileOptionsSlot: optionsSlot,
                    onMobileSearch: () => setSearching(true),
                    onSelect: navigate(props.onSelect),
                    onOpenInNewTab: props.onOpenInNewTab && navigate(props.onOpenInNewTab),
                    onOpenTab: props.onOpenTab && navigate(props.onOpenTab),
                    onSelectLink: props.onSelectLink && navigate(props.onSelectLink),
                    onOpenDatabase: props.onOpenDatabase && navigate(props.onOpenDatabase),
                    onNewFile: props.onNewFile && navigate(props.onNewFile),
                    onOpenSettings: props.onOpenSettings && navigate(props.onOpenSettings),
                    onOpenSplitRight: undefined,
                    onOpenSplitDown: undefined,
                    onOpenInExplorer: undefined,
                    onOpenInNewWindow: undefined,
                    // Canvases, sketches, databases and note layers are made on the computer.
                    onNewCanvas: undefined,
                    onNewSketch: undefined,
                    onNewDatabase: undefined,
                    onAttachCanvas: undefined,
                    onAttachSketch: undefined,
                    onAttachLayer: undefined,
                  }}
                />
              </SectionToolsContext.Provider>
            </div>
            <AnimatePresence>
              {choosing && (
                <motion.div
                  key="section-chooser"
                  className="amby-mobile-section-chooser-overlay"
                  onClick={(e) => {
                    if (e.target === e.currentTarget) setChoosing(false)
                  }}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={mobileTransition("fast", reduced)}
                >
                  <motion.div
                    data-section-list=""
                    className="amby-mobile-section-list"
                    initial={reduced ? false : { y: 8, opacity: 0 }}
                    animate={{ y: 0, opacity: 1 }}
                    exit={reduced ? undefined : { y: 8, opacity: 0 }}
                    transition={mobileTransition("std", reduced)}
                  >
                    {sections
                      .filter((def) => def.id !== current.id)
                      .map((def) => (
                        <ContextMenu key={def.id}>
                          <ContextMenuTrigger asChild disabled={!canMove}>
                            <Button
                              variant="row"
                              className="amby-mobile-sheet-row w-full select-none"
                              data-section={def.id}
                              onClick={() => {
                                panels.setActiveBySide((prev) => ({ ...prev, [side]: def.id }))
                                setChoosing(false)
                              }}
                            >
                              <def.icon />
                              <span className="min-w-0 truncate">{buttonLabel(def, t)}</span>
                            </Button>
                          </ContextMenuTrigger>
                          <ContextMenuContent aria-label={buttonLabel(def, t)}>
                            <ContextMenuItem
                              data-move-section={def.id}
                              onSelect={() =>
                                panels.moveButtonToSide(def.id, side === "left" ? "right" : "left")
                              }
                            >
                              {t(
                                side === "left" ? "activityBar.moveRight" : "activityBar.moveLeft",
                              )}
                            </ContextMenuItem>
                            <ContextMenuItem>{t("common.cancel")}</ContextMenuItem>
                          </ContextMenuContent>
                        </ContextMenu>
                      ))}
                    {graph && (
                      <Button
                        variant="row"
                        className="amby-mobile-sheet-row w-full"
                        onClick={navigate(panels.openGraphTab)}
                      >
                        <Network />
                        {t("workspace.graphTab")}
                      </Button>
                    )}
                  </motion.div>
                </motion.div>
              )}
            </AnimatePresence>
            <div className="amby-mobile-panel-foot" data-choosing={choosing ? "" : undefined}>
              <Button
                variant="ghost"
                className="amby-mobile-panel-switch-btn text-lg"
                data-panel-switch=""
                aria-expanded={choosing}
                onClick={() => setChoosing(!choosing)}
              >
                <current.icon className="size-5" />
                <span className="min-w-0 truncate">{buttonLabel(current, t)}</span>
                {choosing ? (
                  <X className="ml-auto size-5" />
                ) : (
                  <ChevronsUpDown className="ml-auto size-4" />
                )}
              </Button>
              {current.id === "files" ? (
                <div ref={setOptionsSlot} className="contents" data-dimmed={choosing} />
              ) : (
                <Button
                  variant="custom"
                  type="button"
                  className="amby-mobile-panel-round"
                  data-mobile-action="section-tools"
                  aria-label={t("filesPanel.viewOptions")}
                  aria-pressed={toolsFor === current.id}
                  onClick={() => setToolsFor(toolsFor === current.id ? null : current.id)}
                >
                  <Settings2 aria-hidden="true" />
                </Button>
              )}
            </div>
            {searching && (
              <MobileSearchScreen
                variant="panel"
                items={props.treeItems}
                vault={props.vault}
                searchNotes={searchNotes}
                onSelect={navigate((id: string) => {
                  setSearching(false)
                  props.onSelect(id)
                })}
                onClose={() => setSearching(false)}
              />
            )}
          </motion.div>
        </Primitive.Content>
      </DialogPortal>
    </Dialog>
  )
}
