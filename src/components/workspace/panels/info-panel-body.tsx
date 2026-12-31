import { IconButton } from "@/components/ui/icon-button"
import { MobilePropertiesMenu } from "../mobile/properties-menu"
import { SectionToolsContext } from "../mobile/section-tools"
import {
  type DatabaseSummary,
  createDatabaseProperty,
  getDatabaseNoteContext,
  type CustomProperty,
  type DatabaseNoteContext,
  type DatabasePropertySummary,
} from "@/lib/storage"
import type { DocumentProperties } from "../panel-registry"
import { NoticeLine } from "../notices/notice-line"
import { RecoveryHoldNotice } from "../database/recovery-hold-notice"
import type { RecoveryHold } from "../database/recovery-hold"
import type { FrontmatterProperty } from "@/lib/storage/types"
import { type PropertyMutation, cellKey } from "../database/use-property-mutation"
import { PropertyRow } from "./info-note-property-rows"
import { Skeleton } from "@/components/ui/primitives"
import { FrontmatterPropertyRow } from "./info-frontmatter-rows"
import * as React from "react"
import { isMobileShell } from "@/lib/platform"
import { ChevronDown, Eye, Plus } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Reorder } from "motion/react"
import { ScrollArea } from "@/components/ui/scroll-area"
import { PropertyEditor } from "./property-editor"
import { databasePropertyIconKey } from "../database/property-icon"
import { useDatabasePropertyActions } from "../database/use-database-property-actions"
import { PropertyTypeIcon } from "../database/property-type-icon"
import { IconValue } from "../icon-value"
import { usePanelHiddenProperties, usePanelMenuWidth } from "./use-panel-hidden-properties"
import { Button } from "@/components/ui/button"
import { PanelHeader } from "./panel-header"
import { errorType, logger } from "@/lib/logger"
import { PropertyDormantList } from "./property-dormant-list"
import { NoteOutline } from "../outline/note-outline"

const DatabasePropertyRow = React.lazy(() =>
  import("./info-database-rows").then((m) => ({ default: m.DatabasePropertyRow })),
)

interface InfoPanelBodyProps {
  properties: DocumentProperties
  openPropertyEditor: () => void
  nonDatabaseFrontmatterProperties: FrontmatterProperty[]
  nonDuplicateCustomProperties: CustomProperty[]
  noteDatabaseContext: DatabaseNoteContext | null
  /** Why the database of this page takes no changes, or `null`. */
  recoveryHold: RecoveryHold | null
  propertyError: string | null | undefined
  hasNoteProperties: boolean
  orderedNoteDatabaseProperties: DatabasePropertySummary[]
  noteDatabaseOrder: {
    order: string[]
    draggingId: string | null
    reorder: (next: string[]) => void
    startDrag: (propertyId: string) => void
    endDrag: () => void
    moveWithKeyboard: (propertyId: string, direction: -1 | 1) => void
  }
  propertyMutation: PropertyMutation
  databases: DatabaseSummary[]
  onSelect: (id: string) => void
  createDatabaseRelationRow: (targetDatabaseId: string, title: string) => Promise<string | void>
  commitDatabaseProperty: (property: DatabasePropertySummary, valueJson?: string) => Promise<void>
  renameNoteDatabaseProperty: (property: DatabasePropertySummary, name: string) => Promise<void>
  deleteNoteDatabaseProperty: (property: DatabasePropertySummary) => Promise<void>
  iconOverrides: Record<string, string>
  setIcon: (id: string, icon: string) => void
  propertyOrderBusy: boolean
  customProperties: CustomProperty[]
  onUpsertCustomProperty: ((property: CustomProperty) => Promise<CustomProperty>) | undefined
  onDeleteCustomProperty: ((propertyId: string) => Promise<void>) | undefined
  customOrder: {
    order: string[]
    draggingId: string | null
    reorder: (next: string[]) => void
    startDrag: (propertyId: string) => void
    endDrag: () => void
    moveWithKeyboard: (propertyId: string, direction: -1 | 1) => void
  }
  setEditingProperty: React.Dispatch<React.SetStateAction<CustomProperty | null>>
  setPropertyEditorOpen: React.Dispatch<React.SetStateAction<boolean>>
  customPropertyOrderBusy: boolean
  onReorderCustomProperties: ((propertyIds: string[]) => Promise<void>) | undefined
  onCreateProperty?: (property: CustomProperty) => Promise<void>
  onSetPropertyIcon?: (name: string, icon: string) => Promise<void>
  onSetPropertySettings?: (name: string, settings: string) => Promise<void>
  onRenameProperty?: (name: string, newName: string) => Promise<void>
  onChangePropertyType?: (name: string, propertyType: string) => Promise<void>
  onSetPropertyValue?: (name: string, value: string) => Promise<void>
  onSetPropertyList?: (name: string, items: string[]) => Promise<void>
  metadata: React.JSX.Element | null
  editingProperty: CustomProperty | null
  propertyEditorOpen: boolean
  currentDatabaseName: string | undefined
  setNoteDatabaseContext: (next: React.SetStateAction<DatabaseNoteContext | null>) => void
  refreshDatabaseCatalog: () => Promise<void>
  invalidateDatabaseHosts: () => void
}

function listFromJson(value: string): string[] | null {
  if (!value.startsWith("[")) return null
  try {
    const parsed: unknown = JSON.parse(value)
    return Array.isArray(parsed) && parsed.every((item) => typeof item === "string") ? parsed : null
  } catch {
    return null
  }
}

export function InfoPanelBody({
  properties,
  openPropertyEditor,
  nonDatabaseFrontmatterProperties,
  nonDuplicateCustomProperties,
  noteDatabaseContext,
  recoveryHold,
  propertyError,
  hasNoteProperties,
  orderedNoteDatabaseProperties,
  noteDatabaseOrder,
  propertyMutation,
  databases,
  onSelect,
  createDatabaseRelationRow,
  commitDatabaseProperty,
  renameNoteDatabaseProperty,
  deleteNoteDatabaseProperty,
  iconOverrides,
  setIcon,
  propertyOrderBusy,
  customProperties,
  onUpsertCustomProperty,
  onDeleteCustomProperty,
  customOrder,
  setEditingProperty,
  setPropertyEditorOpen,
  customPropertyOrderBusy,
  onReorderCustomProperties,
  onCreateProperty,
  onSetPropertyIcon,
  onSetPropertySettings,
  onRenameProperty,
  onChangePropertyType,
  onSetPropertyValue,
  onSetPropertyList,
  metadata,
  editingProperty,
  propertyEditorOpen,
  currentDatabaseName,
  setNoteDatabaseContext,
  refreshDatabaseCatalog,
  invalidateDatabaseHosts,
}: InfoPanelBodyProps) {
  const { t } = useTranslation()
  const panelRef = React.useRef<HTMLDivElement>(null)
  const menuWidth = usePanelMenuWidth(panelRef)
  const [noteDbSchemaBusy, setNoteDbSchemaBusy] = React.useState(false)
  const [noteDbSchemaError, setNoteDbSchemaError] = React.useState<string | null>(null)
  const [insertBeforePropertyId, setInsertBeforePropertyId] = React.useState<string | undefined>(
    undefined,
  )
  const { hiddenIds, hideProperty, showProperty } = usePanelHiddenProperties(
    noteDatabaseContext?.databaseId ?? null,
  )
  // On the phone the values of a record can be edited, the columns of its database cannot.
  const schemaLocked = isMobileShell() || Boolean(noteDatabaseContext?.locked ?? true)
  const noteDatabaseSummary = React.useMemo<DatabaseSummary | undefined>(() => {
    if (!noteDatabaseContext) return undefined
    const fromCatalog = databases.find(
      (candidate) => candidate.databaseId === noteDatabaseContext.databaseId,
    )
    if (fromCatalog) {
      return {
        ...fromCatalog,
        manifestRevision: noteDatabaseContext.manifestRevision,
        properties: noteDatabaseContext.properties,
      }
    }
    return {
      databaseId: noteDatabaseContext.databaseId,
      title: currentDatabaseName ?? noteDatabaseContext.databaseId,
      icon: null,
      attachedNoteId: null,
      manifestRevision: noteDatabaseContext.manifestRevision,
      locked: noteDatabaseContext.locked,
      properties: noteDatabaseContext.properties,
      views: [],
      templates: [],
      diagnostics: [],
    }
  }, [currentDatabaseName, databases, noteDatabaseContext])
  const refreshNoteDatabaseContext = React.useCallback(async () => {
    if (!noteDatabaseContext) return
    // Best-effort refresh after schema edits; keep the current panel snapshot if the note moved or closed.
    const refreshed = await getDatabaseNoteContext(noteDatabaseContext.row.noteId).catch(
      (error) => {
        logger.warn("database.refresh.failed", { errorType: errorType(error) })
        return null
      },
    )
    if (refreshed) setNoteDatabaseContext(refreshed)
    invalidateDatabaseHosts()
  }, [invalidateDatabaseHosts, noteDatabaseContext, setNoteDatabaseContext])
  const { persistPropertyType, renderPropertySettings } = useDatabasePropertyActions({
    databaseId: noteDatabaseContext?.databaseId ?? "",
    title: currentDatabaseName ?? noteDatabaseContext?.databaseId ?? "",
    vaultGeneration: noteDatabaseContext?.vaultGeneration ?? null,
    database: noteDatabaseSummary,
    databases,
    mutationBusy: noteDbSchemaBusy,
    setMutationBusy: setNoteDbSchemaBusy,
    setMutationError: setNoteDbSchemaError,
    onCatalogChanged: refreshDatabaseCatalog,
    retry: refreshNoteDatabaseContext,
    isDatabaseLocked: schemaLocked,
  })
  const visibleNoteDatabaseProperties = orderedNoteDatabaseProperties.filter(
    (property) => !hiddenIds.has(property.propertyId),
  )
  const hiddenNoteDatabaseProperties = orderedNoteDatabaseProperties.filter((property) =>
    hiddenIds.has(property.propertyId),
  )
  const visibleNoteDatabaseOrder = visibleNoteDatabaseProperties.map(
    (property) => property.propertyId,
  )
  const handleReorderVisibleNoteDatabase = React.useCallback(
    (nextVisibleIds: string[]) => {
      const hiddenTail = hiddenNoteDatabaseProperties.map((property) => property.propertyId)
      noteDatabaseOrder.reorder([...nextVisibleIds, ...hiddenTail])
    },
    [hiddenNoteDatabaseProperties, noteDatabaseOrder],
  )
  const openInsertDatabasePropertyEditor = React.useCallback(
    (beforePropertyId?: string) => {
      setInsertBeforePropertyId(beforePropertyId)
      openPropertyEditor()
    },
    [openPropertyEditor],
  )
  // Every key of the header, also one the panel does not show as a property (`id`).
  const headerKeys = React.useMemo(
    () => (properties.frontmatter.properties ?? []).map((property) => property.key),
    [properties.frontmatter.properties],
  )
  // Where the properties are changed by name (З60), the editor sends only the fields the person
  // changed in the form, each as its own narrow command; the form is compared with the property as
  // it was when the editor opened, never with what a row drew earlier.
  async function saveEdited(draft: CustomProperty) {
    if (!onRenameProperty || !onChangePropertyType || !onSetPropertyIcon) {
      await onUpsertCustomProperty?.(draft)
      return
    }
    const original = editingProperty
    if (!original) {
      await onCreateProperty?.(draft)
      return
    }
    const name = draft.name.trim()
    let at = original.name
    if (name && name !== original.name) {
      await onRenameProperty(original.name, name)
      at = name
    }
    if (draft.propertyType !== original.propertyType)
      await onChangePropertyType(at, draft.propertyType)
    if (draft.icon !== original.icon) await onSetPropertyIcon(at, draft.icon)
    if (draft.settings !== original.settings) await onSetPropertySettings?.(at, draft.settings)
    if (draft.value !== original.value) {
      // A multi-select value is a JSON list of items; it is written as the list (З62).
      const items = draft.propertyType === "list" ? listFromJson(draft.value) : null
      if (items && onSetPropertyList) await onSetPropertyList(at, items)
      else await onSetPropertyValue?.(at, draft.value)
    }
  }
  const phone = isMobileShell()
  const tools = React.useContext(SectionToolsContext)
  const [metadataShown, setMetadataShown] = React.useState(false)

  return (
    <div ref={panelRef} className="flex h-full min-h-0 flex-col">
      <PanelHeader
        title={t("infoPanel.properties")}
        count={
          nonDatabaseFrontmatterProperties.length +
          nonDuplicateCustomProperties.length +
          visibleNoteDatabaseProperties.length
        }
        actions={
          !properties.frontmatter.parseError ? (
            <Button
              variant="ghost"
              size="icon-sm"
              title={t("infoPanel.addProperty")}
              aria-label={t("infoPanel.addProperty")}
              onClick={() => openInsertDatabasePropertyEditor(undefined)}
            >
              <Plus className="size-4" />
            </Button>
          ) : undefined
        }
      />
      <ScrollArea className="flex-1">
        <div className="space-y-5 px-4 pb-4">
          {recoveryHold && <RecoveryHoldNotice hold={recoveryHold} />}
          {(propertyError || noteDbSchemaError) && (
            <NoticeLine text={propertyError || noteDbSchemaError || ""} />
          )}
          {isMobileShell() && <NoteOutline noteId={properties.id} />}
          <PropertyDormantList noteId={properties.id} />
          {hasNoteProperties ? (
            <section>
              <div className="space-y-0.5">
                {noteDatabaseContext && visibleNoteDatabaseProperties.length > 0 && (
                  <React.Suspense
                    fallback={visibleNoteDatabaseProperties.map((property) => (
                      <Skeleton className="h-8" key={property.propertyId} />
                    ))}
                  >
                    <Reorder.Group
                      as="div"
                      axis="y"
                      values={visibleNoteDatabaseOrder}
                      onReorder={handleReorderVisibleNoteDatabase}
                      role="list"
                      className="space-y-0.5"
                    >
                      {visibleNoteDatabaseProperties.map((property, propertyIndex) => {
                        const fullIndex = orderedNoteDatabaseProperties.findIndex(
                          (candidate) => candidate.propertyId === property.propertyId,
                        )
                        const nextProperty =
                          fullIndex >= 0 ? orderedNoteDatabaseProperties[fullIndex + 1] : undefined
                        return (
                          <DatabasePropertyRow
                            key={property.propertyId}
                            property={property}
                            context={noteDatabaseContext}
                            pending={propertyMutation.pendingCells.size > 0}
                            error={
                              propertyMutation.cellErrors[
                                cellKey(noteDatabaseContext.row.noteId, property.propertyId)
                              ]
                            }
                            databases={databases}
                            menuWidth={menuWidth}
                            onOpenNote={onSelect}
                            onCreateRelationRow={createDatabaseRelationRow}
                            onCommit={(valueJson) => commitDatabaseProperty(property, valueJson)}
                            onRename={(name) => renameNoteDatabaseProperty(property, name)}
                            onChangeType={(nextType) =>
                              persistPropertyType(property.propertyId, nextType)
                            }
                            settingsEditor={renderPropertySettings(property)}
                            onHide={() => hideProperty(property.propertyId)}
                            onInsertAbove={() =>
                              openInsertDatabasePropertyEditor(property.propertyId)
                            }
                            onInsertBelow={() =>
                              openInsertDatabasePropertyEditor(nextProperty?.propertyId)
                            }
                            onDelete={() => deleteNoteDatabaseProperty(property)}
                            iconValue={
                              iconOverrides[
                                databasePropertyIconKey(
                                  noteDatabaseContext.databaseId,
                                  property.propertyId,
                                )
                              ]
                            }
                            onIconChange={(icon) =>
                              setIcon(
                                databasePropertyIconKey(
                                  noteDatabaseContext.databaseId,
                                  property.propertyId,
                                ),
                                icon,
                              )
                            }
                            dragging={noteDatabaseOrder.draggingId === property.propertyId}
                            disabled={schemaLocked || propertyOrderBusy || noteDbSchemaBusy}
                            onDragStart={() => noteDatabaseOrder.startDrag(property.propertyId)}
                            onDragEnd={noteDatabaseOrder.endDrag}
                            onKeyDown={(event) => {
                              if (event.key === "ArrowUp" && propertyIndex > 0) {
                                event.preventDefault()
                                noteDatabaseOrder.moveWithKeyboard(property.propertyId, -1)
                              }
                              if (
                                event.key === "ArrowDown" &&
                                propertyIndex < visibleNoteDatabaseProperties.length - 1
                              ) {
                                event.preventDefault()
                                noteDatabaseOrder.moveWithKeyboard(property.propertyId, 1)
                              }
                            }}
                          />
                        )
                      })}
                    </Reorder.Group>
                  </React.Suspense>
                )}
                {nonDatabaseFrontmatterProperties.length > 0 && (
                  <div role="list" className="space-y-0.5">
                    {nonDatabaseFrontmatterProperties.map((property) => {
                      const matchedCustom = customProperties.find(
                        (cp) =>
                          cp.name.trim().toLowerCase() === property.key.trim().toLowerCase() ||
                          cp.id === property.key,
                      )
                      const propertyType =
                        matchedCustom?.propertyType ||
                        (property.valueKind === "checkbox"
                          ? "checkbox"
                          : property.valueKind === "number"
                            ? "number"
                            : property.valueKind === "date"
                              ? "date"
                              : property.valueKind === "list"
                                ? "list"
                                : "text")
                      const icon = matchedCustom?.icon

                      return (
                        <FrontmatterPropertyRow
                          key={property.key}
                          property={property}
                          iconValue={icon}
                          propertyType={propertyType}
                          settings={matchedCustom?.settings || ""}
                          onIconChange={async (nextIcon) => {
                            if (onSetPropertyIcon) {
                              await onSetPropertyIcon(
                                matchedCustom?.name ?? property.key,
                                nextIcon ?? "",
                              )
                              return
                            }
                            await onUpsertCustomProperty?.({
                              id: matchedCustom?.id || property.key,
                              name: property.key,
                              icon: nextIcon ?? "",
                              propertyType,
                              value: matchedCustom?.value || property.value,
                              settings: matchedCustom?.settings || "",
                            })
                          }}
                          onRename={async (newName) => {
                            if (!newName.trim() || newName.trim() === property.key) return
                            if (onRenameProperty) {
                              await onRenameProperty(
                                matchedCustom?.name ?? property.key,
                                newName.trim(),
                              )
                              return
                            }
                            await onUpsertCustomProperty?.({
                              id: matchedCustom?.id || property.key,
                              name: newName.trim(),
                              icon: icon ?? "",
                              propertyType,
                              value: matchedCustom?.value || property.value,
                              settings: matchedCustom?.settings || "",
                            })
                          }}
                          onChangeType={async (nextType) => {
                            if (nextType === propertyType) return
                            if (onChangePropertyType) {
                              await onChangePropertyType(
                                matchedCustom?.name ?? property.key,
                                nextType,
                              )
                              return
                            }
                            await onUpsertCustomProperty?.({
                              id: matchedCustom?.id || property.key,
                              name: property.key,
                              icon: icon ?? "",
                              propertyType: nextType,
                              value: matchedCustom?.value || property.value,
                              settings: matchedCustom?.settings || "",
                            })
                          }}
                          onChangeSettings={async (nextSettings) => {
                            if (nextSettings === (matchedCustom?.settings || "")) return
                            if (onSetPropertySettings) {
                              await onSetPropertySettings(
                                matchedCustom?.name ?? property.key,
                                nextSettings,
                              )
                              return
                            }
                            await onUpsertCustomProperty?.({
                              id: matchedCustom?.id || property.key,
                              name: property.key,
                              icon: icon ?? "",
                              propertyType,
                              value: matchedCustom?.value || property.value,
                              settings: nextSettings,
                            })
                          }}
                          onSaveList={
                            onSetPropertyList
                              ? (items) =>
                                  onSetPropertyList(matchedCustom?.name ?? property.key, items)
                              : undefined
                          }
                          onSave={async (nextVal) => {
                            if (onSetPropertyValue) {
                              await onSetPropertyValue(matchedCustom?.name ?? property.key, nextVal)
                              return
                            }
                            await onUpsertCustomProperty?.({
                              id: matchedCustom?.id || property.key,
                              name: property.key,
                              icon: icon ?? "",
                              propertyType,
                              value: nextVal,
                              settings: matchedCustom?.settings || "",
                            })
                          }}
                          onDelete={async () => {
                            await onDeleteCustomProperty?.(matchedCustom?.id || property.key)
                          }}
                          disabled={Boolean(properties.frontmatter.parseError)}
                        />
                      )
                    })}
                  </div>
                )}
                {nonDuplicateCustomProperties.length > 0 && (
                  <Reorder.Group
                    as="div"
                    axis="y"
                    values={customOrder.order}
                    onReorder={customOrder.reorder}
                    role="list"
                    className="space-y-0.5"
                  >
                    {nonDuplicateCustomProperties.map((property, propertyIndex) => (
                      <PropertyRow
                        key={property.id}
                        property={property}
                        onEdit={() => {
                          setEditingProperty(property)
                          setPropertyEditorOpen(true)
                        }}
                        onValueSave={async (updated) => {
                          if (onSetPropertyValue) {
                            await onSetPropertyValue(updated.name, updated.value)
                            return
                          }
                          await onUpsertCustomProperty?.(updated)
                        }}
                        dragging={customOrder.draggingId === property.id}
                        disabled={customPropertyOrderBusy || !onReorderCustomProperties}
                        onDragStart={() => customOrder.startDrag(property.id)}
                        onDragEnd={customOrder.endDrag}
                        onKeyDown={(event) => {
                          if (event.key === "ArrowUp" && propertyIndex > 0) {
                            event.preventDefault()
                            customOrder.moveWithKeyboard(property.id, -1)
                          }
                          if (
                            event.key === "ArrowDown" &&
                            propertyIndex < nonDuplicateCustomProperties.length - 1
                          ) {
                            event.preventDefault()
                            customOrder.moveWithKeyboard(property.id, 1)
                          }
                        }}
                      />
                    ))}
                  </Reorder.Group>
                )}
              </div>
            </section>
          ) : null}
          {!properties.frontmatter.parseError && (
            <Button
              variant="toolbar"
              size={null}
              type="button"
              className="h-auto min-w-0 shrink justify-start gap-2 rounded px-1.5 py-1 text-left text-xs font-normal whitespace-normal hover:bg-transparent active:bg-transparent disabled:cursor-not-allowed disabled:pointer-events-auto"
              data-add-property=""
              title={t("infoPanel.addProperty")}
              onClick={() => openInsertDatabasePropertyEditor(undefined)}
            >
              <Plus className="size-3.5 shrink-0" />
              {t("infoPanel.addProperty")}
            </Button>
          )}
          {noteDatabaseContext && hiddenNoteDatabaseProperties.length > 0 && (
            <details className="group/hidden border-t border-line/50 pt-2">
              <summary className="flex cursor-pointer list-none items-center justify-between px-1 py-1 text-2xs font-medium text-fg-muted hover:text-fg [&::-webkit-details-marker]:hidden">
                <span>
                  {t("infoPanel.hiddenProperties")} ({hiddenNoteDatabaseProperties.length})
                </span>
                <ChevronDown className="size-3.5 -rotate-90 group-open/hidden:rotate-0" />
              </summary>
              <div className="mt-1 space-y-0.5">
                {hiddenNoteDatabaseProperties.map((property) => {
                  const iconValue =
                    iconOverrides[
                      databasePropertyIconKey(noteDatabaseContext.databaseId, property.propertyId)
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
      {(!phone || metadataShown) && metadata}
      {phone && tools.open && (
        <MobilePropertiesMenu
          hidden={hiddenNoteDatabaseProperties.map((p) => ({ id: p.propertyId, name: p.name }))}
          metadataShown={metadataShown}
          onToggleMetadata={() => setMetadataShown((shown) => !shown)}
          onShow={(id) => showProperty(id)}
          onAdd={
            properties.frontmatter.parseError
              ? undefined
              : () => openInsertDatabasePropertyEditor(undefined)
          }
          onClose={tools.close}
        />
      )}
      <PropertyEditor
        property={editingProperty}
        open={propertyEditorOpen}
        takenNames={headerKeys}
        onOpenChange={(open) => {
          setPropertyEditorOpen(open)
          if (!open) setInsertBeforePropertyId(undefined)
        }}
        databaseContext={
          noteDatabaseContext && !schemaLocked
            ? {
                databaseId: noteDatabaseContext.databaseId,
                name: currentDatabaseName || noteDatabaseContext.databaseId,
              }
            : null
        }
        onSave={async (property, options) => {
          if (options?.addToDatabase && noteDatabaseContext && !schemaLocked) {
            const existsInDb = noteDatabaseContext.properties.some(
              (p) => p.name.trim().toLowerCase() === property.name.trim().toLowerCase(),
            )
            if (!existsInDb) {
              try {
                const created = await createDatabaseProperty({
                  expectedGeneration: noteDatabaseContext.vaultGeneration,
                  databaseId: noteDatabaseContext.databaseId,
                  expectedManifestRevision: noteDatabaseContext.manifestRevision,
                  name: property.name.trim(),
                  propertyType: property.propertyType,
                  beforePropertyId: insertBeforePropertyId,
                })
                if (property.icon) {
                  setIcon(
                    databasePropertyIconKey(noteDatabaseContext.databaseId, created.propertyId),
                    property.icon,
                  )
                }
                const refreshed = await getDatabaseNoteContext(noteDatabaseContext.row.noteId)
                setNoteDatabaseContext(refreshed)
                // The change is saved; if the catalog of databases is not refreshed, the side list
                // stays old until the next refresh.
                void refreshDatabaseCatalog().catch(() => {})
                invalidateDatabaseHosts()
              } catch (err) {
                invalidateDatabaseHosts()
                throw err
              }
            }
          }
          await saveEdited(property)
        }}
        onDelete={async (propertyId) => {
          await onDeleteCustomProperty?.(propertyId)
        }}
      />
    </div>
  )
}
