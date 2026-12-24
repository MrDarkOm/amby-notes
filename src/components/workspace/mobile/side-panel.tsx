import * as React from "react"
import { useTranslation } from "react-i18next"
import { Check, ChevronsUpDown, Network } from "lucide-react"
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
  loadVault?: (path: string) => Promise<void>
}) {
  const { close, progress, handlers } = swipe
  const x = useTransform(progress, [0, 1], [side === "left" ? "-100%" : "100%", "0%"])
  const { t } = useTranslation()
  const [choosing, setChoosing] = React.useState(false)
  const reduced = useReducedMotion()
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
            if (choosing) {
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
            <div inert={choosing} className="min-h-0 flex-1" data-current-section={current.id}>
              <PanelHost
                side={side}
                activeId={current.id}
                flush
                props={{
                  ...props,
                  workspaceSwitcher: null,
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
                    className="amby-mobile-section-list origin-bottom overflow-y-auto bg-surface-raised p-1.5"
                    initial={reduced ? false : { y: 8, opacity: 0 }}
                    animate={{ y: 0, opacity: 1 }}
                    exit={reduced ? undefined : { y: 8, opacity: 0 }}
                    transition={mobileTransition("std", reduced)}
                  >
                    {sections.map((def) => (
                      <ContextMenu key={def.id}>
                        <ContextMenuTrigger asChild disabled={!canMove}>
                          <Button
                            variant="row"
                            className="amby-mobile-sheet-row w-full select-none"
                            data-section={def.id}
                            aria-pressed={current.id === def.id}
                            onClick={() => {
                              panels.setActiveBySide((prev) => ({ ...prev, [side]: def.id }))
                              setChoosing(false)
                            }}
                          >
                            <def.icon className="size-4" />
                            <span className="min-w-0 truncate">{buttonLabel(def, t)}</span>
                            {current.id === def.id && <Check className="ml-auto" />}
                          </Button>
                        </ContextMenuTrigger>
                        <ContextMenuContent aria-label={buttonLabel(def, t)}>
                          <ContextMenuItem
                            data-move-section={def.id}
                            onSelect={() =>
                              panels.moveButtonToSide(def.id, side === "left" ? "right" : "left")
                            }
                          >
                            {t(side === "left" ? "activityBar.moveRight" : "activityBar.moveLeft")}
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
            <div className="relative z-10 flex shrink-0 flex-col gap-2 px-3 pt-2 pb-4">
              {current.id === "files" && !choosing && <MobileVaultPicker close={close} />}
              <Button
                variant="ghost"
                className="amby-mobile-panel-switch-btn h-[56px] w-full justify-start gap-3 rounded-full border border-line bg-surface-raised px-4 text-lg font-semibold shadow-1"
                data-panel-switch=""
                aria-expanded={choosing}
                onClick={() => setChoosing(!choosing)}
              >
                <current.icon className="size-5" />
                <span className="min-w-0 truncate">{buttonLabel(current, t)}</span>
                <ChevronsUpDown className="ml-auto size-4" />
              </Button>
            </div>
          </motion.div>
        </Primitive.Content>
      </DialogPortal>
    </Dialog>
  )
}
