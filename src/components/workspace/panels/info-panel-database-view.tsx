import { IconButton } from "@/components/ui/icon-button"
import {
  type DatabaseDiagnostic,
  type DatabaseSummary,
  createDatabaseProperty,
  listDatabases,
  type CustomProperty,
  type DatabasePropertySummary,
} from "@/lib/storage"
import type { DatabasePanelProperties } from "../panel-registry"
import { Skeleton } from "@/components/ui/primitives"
import * as React from "react"
import { isMobileShell } from "@/lib/platform"
import { ChevronDown, Eye, Plus } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Reorder } from "motion/react"
import { ScrollArea } from "@/components/ui/scroll-area"
import { PropertyEditor } from "./property-editor"
import { databasePropertyIconKey } from "../database/property-icon"
import { useRecoveryHold } from "../database/recovery-hold"
import { useDatabasePropertyActions } from "../database/use-database-property-actions"
import { NoticeLine } from "../notices/notice-line"
import { Button } from "@/components/ui/button"
import { PanelHeader } from "./panel-header"
import { usePanelHiddenProperties, usePanelMenuWidth } from "./use-panel-hidden-properties"
import { PropertyTypeIcon } from "../database/property-type-icon"
import { IconValue } from "../icon-value"

const DatabaseSchemaRow = React.lazy(() =>
  import("./info-database-rows").then((m) => ({ default: m.DatabaseSchemaRow })),
)

interface InfoPanelDatabaseViewProps {
  databaseProperties: DatabasePanelProperties
  databases: DatabaseSummary[]
  databaseSchemaBusy: boolean
  setEditingDatabaseProperty: React.Dispatch<React.SetStateAction<CustomProperty | null>>
  setDatabasePropertyEditorOpen: React.Dispatch<React.SetStateAction<boolean>>
  databaseSchemaOrder: {
    order: string[]
    draggingId: string | null
    reorder: (next: string[]) => void
    startDrag: (propertyId: string) => void
    endDrag: () => void
    moveWithKeyboard: (propertyId: string, direction: -1 | 1) => void
  }
  orderedDatabaseSchemaProperties: DatabasePropertySummary[]
  propertyOrderBusy: boolean
  renameSchemaProperty: (property: DatabasePropertySummary, name: string) => Promise<void>
  deleteSchemaProperty: (property: DatabasePropertySummary) => Promise<void>
  iconOverrides: Record<string, string>
  setIcon: (id: string, icon: string) => void
  metadata: React.JSX.Element | null
  editingDatabaseProperty: CustomProperty | null
  databasePropertyEditorOpen: boolean
  vaultGeneration: number | null
  setDatabaseSchemaBusy: React.Dispatch<React.SetStateAction<boolean>>
  setDatabaseCatalog: (databases: DatabaseSummary[], diagnostics?: DatabaseDiagnostic[]) => void
  invalidateDatabaseHosts: () => void
}

export function InfoPanelDatabaseView({
  databaseProperties,
  databases,
  databaseSchemaBusy,
  setEditingDatabaseProperty,
  setDatabasePropertyEditorOpen,
  databaseSchemaOrder,
  orderedDatabaseSchemaProperties,
  propertyOrderBusy,
  renameSchemaProperty,
  deleteSchemaProperty,
  iconOverrides,
  setIcon,
  metadata,
  editingDatabaseProperty,
  databasePropertyEditorOpen,
  vaultGeneration,
  setDatabaseSchemaBusy,
  setDatabaseCatalog,
  invalidateDatabaseHosts,
}: InfoPanelDatabaseViewProps) {
  const { t } = useTranslation()
  // Databases are read-only on the phone.
  const phone = isMobileShell()
  const recoveryHold = useRecoveryHold(databaseProperties.id)
  const schemaLocked = Boolean(databaseProperties.locked) || phone || recoveryHold !== null
  const panelRef = React.useRef<HTMLDivElement>(null)
  const menuWidth = usePanelMenuWidth(panelRef)
  const [schemaError, setSchemaError] = React.useState<string | null>(null)
  const [insertBeforePropertyId, setInsertBeforePropertyId] = React.useState<string | undefined>(
    undefined,
  )
  const { hiddenIds, hideProperty, showProperty } = usePanelHiddenProperties(databaseProperties.id)
  const databaseSummary = React.useMemo<DatabaseSummary>(() => {
    const fromCatalog = databases.find(
      (candidate) => candidate.databaseId === databaseProperties.id,
    )
    if (fromCatalog) {
      return {
        ...fromCatalog,
        manifestRevision: databaseProperties.manifestRevision,
        properties: databaseProperties.properties,
      }
    }
    return {
      databaseId: databaseProperties.id,
      title: databaseProperties.title,
      icon: null,
      attachedNoteId: null,
      manifestRevision: databaseProperties.manifestRevision,
      locked: Boolean(databaseProperties.locked),
      properties: databaseProperties.properties,
      views: [],
      templates: [],
      diagnostics: [],
    }
  }, [databaseProperties, databases])
  const refreshCatalog = React.useCallback(async () => {
    const catalog = await listDatabases()
    setDatabaseCatalog(catalog)
  }, [setDatabaseCatalog])
  const { persistPropertyType, renderPropertySettings } = useDatabasePropertyActions({
    databaseId: databaseProperties.id,
    title: databaseProperties.title,
    vaultGeneration,
    database: databaseSummary,
    databases,
    mutationBusy: databaseSchemaBusy,
    setMutationBusy: setDatabaseSchemaBusy,
    setMutationError: setSchemaError,
    onCatalogChanged: refreshCatalog,
    retry: async () => {
      invalidateDatabaseHosts()
    },
    isDatabaseLocked: schemaLocked,
  })

  const visibleSchemaProperties = orderedDatabaseSchemaProperties.filter(
    (property) => !hiddenIds.has(property.propertyId),
  )
  const hiddenSchemaProperties = orderedDatabaseSchemaProperties.filter((property) =>
    hiddenIds.has(property.propertyId),
  )
  const visibleOrder = visibleSchemaProperties.map((property) => property.propertyId)

  const handleReorderVisible = React.useCallback(
    (nextVisibleIds: string[]) => {
      const hiddenTail = hiddenSchemaProperties.map((property) => property.propertyId)
      databaseSchemaOrder.reorder([...nextVisibleIds, ...hiddenTail])
    },
    [databaseSchemaOrder, hiddenSchemaProperties],
  )

  const openInsertEditor = React.useCallback(
    (beforePropertyId?: string) => {
      setInsertBeforePropertyId(beforePropertyId)
      setEditingDatabaseProperty(null)
      setDatabasePropertyEditorOpen(true)
    },
    [setDatabasePropertyEditorOpen, setEditingDatabaseProperty],
  )

  return (
    <div ref={panelRef} className="flex h-full min-h-0 flex-col">
      <PanelHeader
        title={t("panels.info")}
        count={visibleSchemaProperties.length}
        actions={
          phone ? undefined : (
            <Button
              variant="ghost"
              size="icon-sm"
              title={t("infoPanel.addProperty")}
              aria-label={t("infoPanel.addProperty")}
              disabled={schemaLocked || databaseSchemaBusy}
              onClick={() => openInsertEditor(undefined)}
            >
              <Plus className="size-4" />
            </Button>
          )
        }
      />
      <ScrollArea className="flex-1">
        <div className="space-y-5 px-4 pb-4">
          {schemaError && <NoticeLine text={schemaError} />}
          <section>
            {visibleSchemaProperties.length > 0 ? (
              <React.Suspense
                fallback={
                  <div className="space-y-0.5">
                    {visibleSchemaProperties.map((property) => (
                      <Skeleton className="h-8" key={property.propertyId} />
                    ))}
                  </div>
                }
              >
                <Reorder.Group
                  as="div"
                  axis="y"
                  values={visibleOrder}
                  onReorder={handleReorderVisible}
                  role="list"
                  className="space-y-0.5"
                >
                  {visibleSchemaProperties.map((property, propertyIndex) => {
                    const fullIndex = orderedDatabaseSchemaProperties.findIndex(
                      (candidate) => candidate.propertyId === property.propertyId,
                    )
                    const nextProperty =
                      fullIndex >= 0 ? orderedDatabaseSchemaProperties[fullIndex + 1] : undefined
                    return (
                      <DatabaseSchemaRow
                        key={property.propertyId}
                        property={property}
                        disabled={schemaLocked || databaseSchemaBusy || propertyOrderBusy}
                        menuWidth={menuWidth}
                        onRename={(name) => renameSchemaProperty(property, name)}
                        onChangeType={(nextType) =>
                          persistPropertyType(property.propertyId, nextType)
                        }
                        settingsEditor={renderPropertySettings(property)}
                        onHide={() => hideProperty(property.propertyId)}
                        onInsertAbove={() => openInsertEditor(property.propertyId)}
                        onInsertBelow={() => openInsertEditor(nextProperty?.propertyId)}
                        onDelete={() => deleteSchemaProperty(property)}
                        iconValue={
                          iconOverrides[
                            databasePropertyIconKey(databaseProperties.id, property.propertyId)
                          ]
                        }
                        onIconChange={(icon) =>
                          setIcon(
                            databasePropertyIconKey(databaseProperties.id, property.propertyId),
                            icon,
                          )
                        }
                        dragging={databaseSchemaOrder.draggingId === property.propertyId}
                        onDragStart={() => databaseSchemaOrder.startDrag(property.propertyId)}
                        onDragEnd={databaseSchemaOrder.endDrag}
                        onKeyDown={(event) => {
                          if (event.key === "ArrowUp" && propertyIndex > 0) {
                            event.preventDefault()
                            databaseSchemaOrder.moveWithKeyboard(property.propertyId, -1)
                          }
                          if (
                            event.key === "ArrowDown" &&
                            propertyIndex < visibleSchemaProperties.length - 1
                          ) {
                            event.preventDefault()
                            databaseSchemaOrder.moveWithKeyboard(property.propertyId, 1)
                          }
                        }}
                      />
                    )
                  })}
                </Reorder.Group>
              </React.Suspense>
            ) : (
              <div className="px-1 py-3 text-xs text-fg-muted">{t("infoPanel.noCustom")}</div>
            )}
          </section>
          {!schemaLocked && (
            <Button
              variant="toolbar"
              size={null}
              type="button"
              className="h-auto min-w-0 shrink justify-start gap-2 rounded px-1.5 py-1 text-left text-xs font-normal whitespace-normal hover:bg-transparent active:bg-transparent disabled:cursor-not-allowed disabled:pointer-events-auto"
              title={t("infoPanel.addProperty")}
              disabled={databaseSchemaBusy}
              onClick={() => openInsertEditor(undefined)}
            >
              <Plus className="size-3.5 shrink-0" />
              {t("infoPanel.addProperty")}
            </Button>
          )}
          {hiddenSchemaProperties.length > 0 && (
            <details className="group/hidden border-t border-line/50 pt-2">
              <summary className="flex cursor-pointer list-none items-center justify-between px-1 py-1 text-2xs font-medium text-fg-muted hover:text-fg [&::-webkit-details-marker]:hidden">
                <span>
                  {t("infoPanel.hiddenProperties")} ({hiddenSchemaProperties.length})
                </span>
                <ChevronDown className="size-3.5 -rotate-90 group-open/hidden:rotate-0" />
              </summary>
              <div className="mt-1 space-y-0.5">
                {hiddenSchemaProperties.map((property) => {
                  const iconValue =
                    iconOverrides[
                      databasePropertyIconKey(databaseProperties.id, property.propertyId)
                    ]
                  return (
                    <div
                      key={property.propertyId}
                      className="flex min-h-7 items-center gap-2 rounded-md px-1.5 py-0.5 text-xs text-fg-muted hover:bg-surface-hover/50"
                    >
                      <IconValue
                        value={iconValue && iconValue !== "◆" ? iconValue : undefined}
                        fallback={<PropertyTypeIcon type={property.propertyType} />}
                        className="size-3.5 shrink-0"
                      />
                      <span className="min-w-0 flex-1 truncate">{property.name}</span>
                      <IconButton
                        size="icon-xs"
                        label={t("infoPanel.showProperty")}
                        onClick={() => showProperty(property.propertyId)}
                        className="rounded"
                      >
                        <Eye className="size-3.5" />
                      </IconButton>
                    </div>
                  )
                })}
              </div>
            </details>
          )}
        </div>
      </ScrollArea>
      {metadata}
      <PropertyEditor
        property={editingDatabaseProperty}
        open={databasePropertyEditorOpen}
        onOpenChange={(open) => {
          setDatabasePropertyEditorOpen(open)
          if (!open) {
            setEditingDatabaseProperty(null)
            setInsertBeforePropertyId(undefined)
          }
        }}
        onSave={async (property) => {
          if (!databaseProperties || vaultGeneration === null || schemaLocked) return
          setDatabaseSchemaBusy(true)
          try {
            const created = await createDatabaseProperty({
              expectedGeneration: vaultGeneration,
              databaseId: databaseProperties.id,
              expectedManifestRevision: databaseProperties.manifestRevision,
              name: property.name.trim(),
              propertyType: property.propertyType,
              beforePropertyId: insertBeforePropertyId,
            })
            if (property.icon) {
              setIcon(
                databasePropertyIconKey(databaseProperties.id, created.propertyId),
                property.icon,
              )
            }
            const catalog = await listDatabases()
            setDatabaseCatalog(catalog)
            invalidateDatabaseHosts()
          } finally {
            setDatabaseSchemaBusy(false)
          }
        }}
        onDelete={async () => {}}
      />
    </div>
  )
}
