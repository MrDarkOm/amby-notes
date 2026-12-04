import * as React from "react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { errorType, logger } from "@/lib/logger"
import { databaseKindsSupported, type DatabaseKind } from "@/lib/storage"
import { DatabaseKindList } from "../database-kind-list"
import { nameAfterKindChange } from "../database-kinds"
import { NewItemModal } from "../new-item-modal"
import { useNoteModulesStore } from "../note-modules/note-modules-store"
import { NoticeLine } from "../notices/notice-line"
import type { PanelRenderProps } from "../panel-registry"
import { usePanelSectionsStore } from "../panels/panel-sections-store"

/**
 * Global "Create" dialogs triggered from the window header button, independent of whether
 * the left sidebar or the files panel is open.
 */
export function GlobalCreateDialogs({ props }: { props: PanelRenderProps }) {
  const { t } = useTranslation()
  const {
    vault,
    onOpenVault,
    onNewFile,
    onNewFolder,
    onNewCanvas,
    onNewSketch,
    onNewDatabase,
    canCreateDatabaseLayer,
    databaseRuntimeEnabled,
    canvasEnabled = true,
    sketchEnabled = true,
    creativeEnabled = false,
  } = props

  const canCreateDatabase = Boolean(databaseRuntimeEnabled ?? canCreateDatabaseLayer)
  const templatesEnabled = useNoteModulesStore((state) => state.templatesEnabled)
  const showTemplateDialog = useNoteModulesStore((state) => state.show)
  const openDaily = useNoteModulesStore((state) => state.openDaily)
  const createRequest = usePanelSectionsStore((state) => state.createRequest)

  const [newItemModalOpen, setNewItemModalOpen] = React.useState(false)
  const [databaseDialogOpen, setDatabaseDialogOpen] = React.useState(false)
  const [databaseName, setDatabaseName] = React.useState("")
  const [databaseKind, setDatabaseKind] = React.useState<DatabaseKind>("empty")
  const [databaseNameError, setDatabaseNameError] = React.useState(false)
  const [databaseCreateFailed, setDatabaseCreateFailed] = React.useState(false)
  const kindsOffered = databaseKindsSupported()

  const handleOpenDatabaseDialog = React.useCallback(() => {
    if (!vault) {
      onOpenVault()
      return
    }
    setDatabaseName(t("defaults.untitled"))
    setDatabaseKind("empty")
    setDatabaseNameError(false)
    setDatabaseCreateFailed(false)
    setDatabaseDialogOpen(true)
  }, [onOpenVault, t, vault])

  React.useEffect(() => {
    if (!createRequest) return
    const kind = usePanelSectionsStore.getState().takeCreateRequest()
    if (!kind) return
    if (!vault) {
      onOpenVault()
      return
    }
    switch (kind) {
      case "dialog":
        setNewItemModalOpen(true)
        break
      case "note":
        onNewFile?.(null)
        break
      case "template":
        if (templatesEnabled) showTemplateDialog(null)
        break
      case "daily":
        openDaily?.()
        break
      case "folder":
        onNewFolder?.(null)
        break
      case "canvas":
        if (canvasEnabled) onNewCanvas?.(null)
        break
      case "sketch":
        if (sketchEnabled) onNewSketch?.(null)
        break
      case "database":
        if (canCreateDatabase) handleOpenDatabaseDialog()
        break
    }
  }, [
    canCreateDatabase,
    canvasEnabled,
    createRequest,
    handleOpenDatabaseDialog,
    onNewCanvas,
    onNewFile,
    onNewFolder,
    onNewSketch,
    onOpenVault,
    openDaily,
    showTemplateDialog,
    sketchEnabled,
    templatesEnabled,
    vault,
  ])

  async function handleCreateDatabase(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const name = databaseName.trim()
    if (!name) {
      setDatabaseNameError(true)
      return
    }
    setDatabaseCreateFailed(false)
    try {
      await onNewDatabase?.(null, name, databaseKind)
    } catch (error) {
      logger.warn("database.create_failed", { errorType: errorType(error) })
      setDatabaseCreateFailed(true)
      return
    }
    setDatabaseDialogOpen(false)
  }

  function handleDatabaseKindChange(kind: DatabaseKind) {
    setDatabaseName(nameAfterKindChange(databaseName, databaseKind, kind, t))
    setDatabaseKind(kind)
    setDatabaseCreateFailed(false)
  }

  return (
    <>
      <NewItemModal
        open={newItemModalOpen}
        onClose={() => setNewItemModalOpen(false)}
        onCreateNote={() => onNewFile?.(null)}
        onCreateFolder={() => onNewFolder?.(null)}
        onCreateCanvas={() => onNewCanvas?.(null)}
        onCreateSketch={() => onNewSketch?.(null)}
        onCreateDatabase={handleOpenDatabaseDialog}
        onCreateFromTemplate={templatesEnabled ? () => showTemplateDialog(null) : undefined}
        onCreateDaily={openDaily ?? undefined}
        canCreateDatabase={canCreateDatabase}
        canvasEnabled={canvasEnabled}
        sketchEnabled={sketchEnabled}
        creativeEnabled={creativeEnabled}
      />

      <Dialog open={databaseDialogOpen} onOpenChange={setDatabaseDialogOpen}>
        <DialogContent className="max-w-sm border-border bg-background text-foreground">
          <DialogHeader>
            <DialogTitle>{t("newItem.databaseTitle")}</DialogTitle>
            <DialogDescription>
              {t(
                kindsOffered
                  ? "newItem.databaseDescription"
                  : "newItem.databaseDescriptionNameOnly",
              )}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateDatabase} className="space-y-4">
            {kindsOffered && (
              <DatabaseKindList value={databaseKind} onChange={handleDatabaseKindChange} />
            )}
            <div className="space-y-2">
              <label htmlFor="global-new-database-name" className="text-sm font-medium">
                {t("newItem.databaseName")}
              </label>
              <Input
                id="global-new-database-name"
                autoFocus
                onFocus={(event) => event.currentTarget.select()}
                value={databaseName}
                onChange={(event) => {
                  setDatabaseName(event.target.value)
                  setDatabaseNameError(false)
                  setDatabaseCreateFailed(false)
                }}
                placeholder={t("newItem.databaseNamePlaceholder")}
                aria-invalid={databaseNameError}
              />
              {databaseNameError && (
                <p className="text-xs text-destructive">{t("newItem.databaseNameRequired")}</p>
              )}
              {databaseCreateFailed && (
                <NoticeLine role="alert" text={t("newItem.databaseCreateFailed")} />
              )}
            </div>
            <DialogFooter>
              <DialogClose asChild>
                <Button type="button" variant="outline">
                  {t("newItem.cancel")}
                </Button>
              </DialogClose>
              <Button type="submit">{t("newItem.createDatabase")}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  )
}
