"use client"

import * as React from "react"
import { GripVertical } from "lucide-react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { useStackDrag } from "./panel-section-frame"
import { PanelSideContext, useFilesWorkspaceShown } from "./files-workspace-row"
import { StackRows } from "./panel-stack-rows"
import {
  DEFAULT_SECTION_ORDER,
  moveInList,
  usePanelSectionsStore,
  type PanelSectionId,
} from "./panel-sections-store"

const ROW_HEIGHT = 32

/**
 * The file panel's settings, shown in place of its tree while the gear in the header is pressed:
 * the order of the sections (by their grips, or the arrow keys on a grip), which of them are shown,
 * and the "Create" button at the panel's foot. Docked on the right, the panel also offers the
 * workspace there. Escape goes back to the tree.
 */
export function PanelSettingsView({
  available,
  titles,
  onClose,
}: {
  /** The sections this panel can show, whether shown or hidden now. */
  available: readonly PanelSectionId[]
  titles: Record<PanelSectionId, string>
  onClose: () => void
}) {
  const { t } = useTranslation()
  const order = usePanelSectionsStore((state) => state.order)
  const hidden = usePanelSectionsStore((state) => state.hidden)
  const createButton = usePanelSectionsStore((state) => state.createButton)
  const side = React.useContext(PanelSideContext)
  const workspaceShown = useFilesWorkspaceShown(side)
  const setWorkspace = usePanelSectionsStore((state) => state.setWorkspace)
  const setHidden = usePanelSectionsStore((state) => state.setHidden)
  const setCreateButton = usePanelSectionsStore((state) => state.setCreateButton)
  const setVisibleOrder = usePanelSectionsStore((state) => state.setVisibleOrder)
  const resetOrder = usePanelSectionsStore((state) => state.resetOrder)
  const listed = React.useMemo(
    () => order.filter((id) => available.includes(id)),
    [available, order],
  )
  const shownCount = listed.filter((id) => !hidden.includes(id)).length
  const reordered = order.some((id, index) => id !== DEFAULT_SECTION_ORDER[index])
  const listRef = React.useRef<HTMLDivElement>(null)
  const { drag, begin } = useStackDrag(setVisibleOrder)

  const moveByKey = (id: PanelSectionId, event: React.KeyboardEvent<HTMLElement>) => {
    const delta = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0
    if (delta === 0) return
    event.preventDefault()
    const next = moveInList(listed, id, delta)
    if (next) setVisibleOrder(next)
  }

  return (
    <div
      className="flex min-h-0 flex-1 flex-col overflow-y-auto px-2 pb-3"
      onKeyDown={(event) => {
        if (event.key === "Escape" && !drag) {
          event.preventDefault()
          onClose()
        }
      }}
    >
      <p className="px-2 pt-1 pb-1.5 text-2xs font-medium text-fg-muted">
        {t("filesPanel.sections")}
      </p>
      <div ref={listRef} className="relative" style={{ height: listed.length * ROW_HEIGHT }}>
        <StackRows
          order={listed}
          rowHeight={ROW_HEIGHT}
          drag={drag}
          renderRow={(id, dragged) => {
            const shown = !hidden.includes(id)
            return (
              <div
                className={`flex h-full items-center gap-1.5 rounded-md pr-2 pl-0.5 text-ui ${
                  dragged ? "bg-surface-hover shadow-1" : "hover:bg-surface-hover/50"
                }`}
              >
                <button
                  type="button"
                  aria-label={t("filesPanel.sectionMove", { name: titles[id] })}
                  title={t("filesPanel.sectionMoveHint")}
                  className={
                    /* This grip handles pointer and keyboard reordering of the section. */ `flex h-6 w-5 shrink-0 touch-none items-center justify-center rounded text-fg-muted hover:text-fg focus-visible:outline-hidden focus-visible:ring-1 focus-visible:ring-focus ${
                      dragged ? "cursor-grabbing" : "cursor-grab"
                    }`
                  }
                  onPointerDown={(event) => {
                    const row = event.currentTarget.closest<HTMLElement>("[data-stack-row]")
                    if (!row || !listRef.current) return
                    begin({ id, items: listed, event, container: listRef.current, row })
                  }}
                  onKeyDown={(event) => moveByKey(id, event)}
                >
                  <GripVertical className="size-3.5" />
                </button>
                <span className={`min-w-0 flex-1 truncate ${shown ? "" : "text-fg-muted"}`}>
                  {titles[id]}
                </span>
                <Switch
                  checked={shown}
                  // The last section shown stays: the panel is never left empty.
                  disabled={shown && shownCount <= 1}
                  aria-label={titles[id]}
                  onCheckedChange={(checked) => setHidden(id, !checked)}
                />
              </div>
            )
          }}
        />
      </div>
      <div className="my-2 h-px bg-line" />
      <label className="flex h-8 cursor-pointer items-center gap-2 rounded-md px-2 text-ui hover:bg-surface-hover/50">
        <span className="min-w-0 flex-1 truncate">{t("filesPanel.createButtonShown")}</span>
        <Switch checked={createButton} onCheckedChange={setCreateButton} />
      </label>
      {side === "right" && (
        <label className="flex h-8 cursor-pointer items-center gap-2 rounded-md px-2 text-ui hover:bg-surface-hover/50">
          <span className="min-w-0 flex-1 truncate">{t("filesPanel.workspaceShown")}</span>
          <Switch checked={workspaceShown} onCheckedChange={setWorkspace} />
        </label>
      )}
      {reordered && (
        <Button
          variant="ghost"
          size="sm"
          className="mt-2 justify-start text-ui text-fg-muted"
          onClick={resetOrder}
        >
          {t("filesPanel.resetSectionOrder")}
        </Button>
      )}
    </div>
  )
}
