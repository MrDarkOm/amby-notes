import { IconButton } from "@/components/ui/icon-button"
import { useMotionPropertyOrder } from "./use-motion-property-order"
import * as React from "react"
import { Check, ChevronDown, Copy, Info } from "lucide-react"
import { useTranslation } from "react-i18next"
import {
  deleteDatabaseProperty,
  getDatabaseNoteContext,
  listDatabases,
  renameDatabaseProperty,
  reorderDatabaseProperties,
  type CustomProperty,
  type DatabaseNoteContext,
  type DatabasePropertySummary,
} from "@/lib/storage"
import type { PanelRenderProps } from "../panel-registry"
import { useRecoveryHold } from "../database/recovery-hold"
import { createRelationTargetRow, usePropertyMutation } from "../database/use-property-mutation"
import { useHiddenDatabasePropertyIds } from "@/lib/modules/host"
import { useDatabaseStore } from "../database/database-store"
import { useViewStateStore } from "../use-view-state-store"
import { PanelHeader } from "./panel-header"
import { findTreeItem, formatModified } from "../workspace-tree-utils"
import { AnimatePresence, motion } from "motion/react"
import { motionTransitions } from "@/lib/motion-config"
import { cn } from "@/lib/utils"
import { useClipped } from "@/lib/use-clipped"
import { Button } from "@/components/ui/button"
import { PanelFoot, panelFootButtonClassName } from "./panel-foot"
import { InfoPanelBody } from "./info-panel-body"
import { InfoPanelDatabaseView } from "./info-panel-database-view"

/** The identifier on one line; in a narrow panel its end is cut and the tooltip has all of it. */
function MetadataId({ id }: { id: string }) {
  const [ref, clipped] = useClipped<HTMLElement>(id)
  return (
    <code
      ref={ref}
      data-amby-tooltip={clipped ? id : undefined}
      className="min-w-0 flex-1 truncate text-right font-mono text-3xs leading-relaxed text-fg"
    >
      {id}
    </code>
  )
}

function MetadataSection({
  id,
  type,
  created,
  modified,
}: {
  id: string
  type: string
  created?: string
  modified?: string
}) {
  const { t } = useTranslation()
  const [copied, setCopied] = React.useState(false)
  const [open, setOpen] = React.useState(false)
  const contentId = React.useId()

  async function copyId() {
    try {
      await navigator.clipboard.writeText(id)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1400)
    } catch {
      // Clipboard access can be unavailable in browser previews.
    }
  }

  return (
    <div className="shrink-0">
      {/* The details open above the row, which stays where it is. */}
      <PanelFoot
        above={
          <AnimatePresence initial={false}>
            {open && (
              <motion.div
                id={contentId}
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: "auto", opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={motionTransitions.enter}
                className="overflow-hidden"
              >
                <div className="max-h-[40vh] overflow-y-auto px-5 py-1 text-3xs">
                  {[
                    [t("infoPanel.type"), type],
                    [t("infoPanel.created"), created || "—"],
                    [t("infoPanel.modified"), modified || "—"],
                  ].map(([label, value]) => (
                    <div key={label} className="flex items-start justify-between gap-3 px-1 py-2">
                      <span className="text-fg-muted">{label}</span>
                      <span className="min-w-0 max-w-[65%] wrap-break-word text-right text-fg">
                        {value}
                      </span>
                    </div>
                  ))}
                  <div className="flex items-center gap-2 px-1 py-2">
                    <span className="text-fg-muted">{t("infoPanel.id")}</span>
                    <MetadataId id={id} />
                    <IconButton
                      size="icon-xs"
                      label={t(copied ? "infoPanel.copied" : "infoPanel.copyId")}
                      onClick={() => void copyId()}
                      className="size-4"
                    >
                      {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
                    </IconButton>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        }
      >
        {/* The same row as the pinned workspace at the foot of the left panel. */}
        <Button
          variant="ghost"
          size={null}
          type="button"
          aria-expanded={open}
          aria-controls={open ? contentId : undefined}
          onClick={() => setOpen((value) => !value)}
          className={panelFootButtonClassName}
        >
          <Info className="size-4 shrink-0 text-fg-muted" />
          <span className="min-w-0 flex-1 truncate">{t("infoPanel.metadata")}</span>
          <ChevronDown className={cn("size-4 shrink-0 text-fg-muted", !open && "rotate-180")} />
        </Button>
      </PanelFoot>
    </div>
  )
}

export function InfoPanel({
  treeItems,
  properties,
  propertyError,
  databaseProperties,
  onSelect,
  onUpsertCustomProperty,
  onDeleteCustomProperty,
  onReorderCustomProperties,
  onCreateProperty,
  onSetPropertyIcon,
  onSetPropertySettings,
  onRenameProperty,
  onChangePropertyType,
  onSetPropertyValue,
  onSetPropertyList,
}: PanelRenderProps) {
  const { t } = useTranslation()
  const [propertyEditorOpen, setPropertyEditorOpen] = React.useState(false)
  const [editingProperty, setEditingProperty] = React.useState<CustomProperty | null>(null)
  const [databasePropertyEditorOpen, setDatabasePropertyEditorOpen] = React.useState(false)
  const [editingDatabaseProperty, setEditingDatabaseProperty] =
    React.useState<CustomProperty | null>(null)
  const [noteContextState, setNoteContextState] = React.useState<{
    noteId: string | null
    generation: number | null
    context: DatabaseNoteContext | null
  } | null>(null)
  const [propertyOrderBusy, setPropertyOrderBusy] = React.useState(false)
  const [customPropertyOrderBusy, setCustomPropertyOrderBusy] = React.useState(false)
  const databases = useDatabaseStore((state) => state.databases)
  const databaseInvalidationSeq = useDatabaseStore((state) => state.invalidationSeq)
  const vaultGeneration = useDatabaseStore((state) => state.vaultGeneration)
  const contextNoteId = properties?.id ?? null
  const contextKind = properties?.kind
  const contextScope = React.useRef({ noteId: contextNoteId, generation: vaultGeneration })
  contextScope.current = { noteId: contextNoteId, generation: vaultGeneration }
  const loadedContext =
    noteContextState?.noteId === contextNoteId && noteContextState?.generation === vaultGeneration
      ? noteContextState.context
      : null
  // Held by an unfinished recovery: every guard of a locked database applies.
  const contextHold = useRecoveryHold(loadedContext?.databaseId)
  const noteDatabaseContext = React.useMemo(
    () => (loadedContext && contextHold ? { ...loadedContext, locked: true } : loadedContext),
    [contextHold, loadedContext],
  )
  const hiddenPropertyIds = useHiddenDatabasePropertyIds(noteDatabaseContext?.databaseId ?? null)
  const setNoteDatabaseContext = React.useCallback(
    (next: React.SetStateAction<DatabaseNoteContext | null>) => {
      setNoteContextState((previous) => {
        if (
          contextScope.current.noteId !== contextNoteId ||
          contextScope.current.generation !== vaultGeneration
        )
          return previous
        const context =
          previous?.noteId === contextNoteId && previous?.generation === vaultGeneration
            ? previous.context
            : null
        return {
          noteId: contextNoteId,
          generation: vaultGeneration,
          context: typeof next === "function" ? next(context) : next,
        }
      })
    },
    [contextNoteId, vaultGeneration],
  )
  React.useEffect(() => {
    setPropertyEditorOpen(false)
    setEditingProperty(null)
    setDatabasePropertyEditorOpen(false)
    setEditingDatabaseProperty(null)
  }, [contextNoteId, databaseProperties?.id, vaultGeneration])
  const setDatabaseCatalog = useDatabaseStore((state) => state.setCatalog)
  const invalidateDatabaseHosts = useDatabaseStore((state) => state.invalidateHosts)
  const refreshDatabaseCatalog = React.useCallback(async () => {
    const catalog = await listDatabases()
    if (useDatabaseStore.getState().vaultGeneration === vaultGeneration) setDatabaseCatalog(catalog)
  }, [setDatabaseCatalog, vaultGeneration])
  const iconOverrides = useViewStateStore((state) => state.iconOverrides)
  const setIcon = useViewStateStore((state) => state.setIcon)
  const [databaseSchemaBusy, setDatabaseSchemaBusy] = React.useState(false)
  const customProperties = React.useMemo(
    () =>
      !properties || properties.kind === "folder" || properties.frontmatter.parseError
        ? []
        : (properties.frontmatter.customProperties ?? []),
    [properties],
  )
  const frontmatterProperties = React.useMemo(
    () =>
      !properties || properties.kind === "folder" || properties.frontmatter.parseError
        ? []
        : (properties.frontmatter.properties ?? []).filter((property) => {
            const key = property.key.trim().toLowerCase()
            // `amby-` keys belong to the app (id, title, story link, pages flag), as in the Rust core;
            // a generic `id` is an identity too. None of them is a property.
            return !key.startsWith("amby-") && key !== "id"
          }),
    [properties],
  )
  const frontmatterKeySet = React.useMemo(
    () => new Set(frontmatterProperties.map((prop) => prop.key.trim().toLowerCase())),
    [frontmatterProperties],
  )
  const noteDatabasePropertyNamesSet = React.useMemo(() => {
    const set = new Set<string>()
    if (noteDatabaseContext) {
      for (const prop of noteDatabaseContext.properties) {
        set.add(prop.name.trim().toLowerCase())
        set.add(prop.propertyId.trim().toLowerCase())
        if (prop.yamlKey) set.add(prop.yamlKey.trim().toLowerCase())
      }
    }
    return set
  }, [noteDatabaseContext])
  const currentDatabaseName = React.useMemo(() => {
    if (!noteDatabaseContext) return undefined
    const found = databases.find((db) => db.databaseId === noteDatabaseContext.databaseId)
    return found?.title || noteDatabaseContext.databaseId
  }, [databases, noteDatabaseContext])
  const nonDatabaseFrontmatterProperties = React.useMemo(
    () =>
      frontmatterProperties.filter(
        (property) => !noteDatabasePropertyNamesSet.has(property.key.trim().toLowerCase()),
      ),
    [frontmatterProperties, noteDatabasePropertyNamesSet],
  )

  React.useEffect(() => {
    let cancelled = false
    if (!contextNoteId || contextKind === "folder") {
      setNoteDatabaseContext(null)
      return
    }
    void getDatabaseNoteContext(contextNoteId)
      .then((context) => {
        if (!cancelled) setNoteDatabaseContext(context)
      })
      .catch(() => {
        // Keep the last successful context during a transient reload failure.
      })
    return () => {
      cancelled = true
    }
  }, [databaseInvalidationSeq, contextNoteId, contextKind, vaultGeneration, setNoteDatabaseContext])

  // The same write path as the table: Relation goes through the Relation
  // command (inverse side and rollups stay consistent), writes to one row are
  // serialized, and the latest revision is reused.
  const propertyMutation = usePropertyMutation({
    databaseId: noteDatabaseContext?.databaseId ?? "",
    vaultGeneration: noteDatabaseContext?.vaultGeneration ?? null,
    // A write can change other rows (inverse Relations): reload every view and
    // this panel's own context, also after a failed write.
    onSettled: () => invalidateDatabaseHosts(),
  })
  const commitDatabaseProperty = React.useCallback(
    (property: DatabasePropertySummary, valueJson?: string) => {
      const context = noteDatabaseContext
      if (!context || context.locked) return Promise.resolve()
      return propertyMutation.commit(context.row, property, valueJson)
    },
    [noteDatabaseContext, propertyMutation],
  )
  const createDatabaseRelationRow = React.useCallback(
    async (targetDatabaseId: string, title: string): Promise<string | void> => {
      const context = noteDatabaseContext
      if (!context || !title.trim()) return
      const noteId = await createRelationTargetRow(context.vaultGeneration, targetDatabaseId, title)
      invalidateDatabaseHosts()
      return noteId
    },
    [invalidateDatabaseHosts, noteDatabaseContext],
  )

  const renameNoteDatabaseProperty = React.useCallback(
    async (property: DatabasePropertySummary, name: string) => {
      const context = noteDatabaseContext
      if (!context || context.locked) return
      setDatabaseSchemaBusy(true)
      try {
        await renameDatabaseProperty({
          expectedGeneration: context.vaultGeneration,
          databaseId: context.databaseId,
          propertyId: property.propertyId,
          expectedManifestRevision: context.manifestRevision,
          name,
        })
        const refreshed = await getDatabaseNoteContext(context.row.noteId)
        setNoteDatabaseContext(refreshed)
        // The change is saved; if the catalog of databases is not refreshed, the side list stays
        // old until the next refresh.
        void refreshDatabaseCatalog().catch(() => {})
        invalidateDatabaseHosts()
      } finally {
        setDatabaseSchemaBusy(false)
      }
    },
    [invalidateDatabaseHosts, noteDatabaseContext, refreshDatabaseCatalog, setNoteDatabaseContext],
  )

  const deleteNoteDatabaseProperty = React.useCallback(
    async (property: DatabasePropertySummary) => {
      const context = noteDatabaseContext
      if (!context || context.locked) return
      setDatabaseSchemaBusy(true)
      try {
        await deleteDatabaseProperty({
          expectedGeneration: context.vaultGeneration,
          databaseId: context.databaseId,
          propertyId: property.propertyId,
          expectedManifestRevision: context.manifestRevision,
        })
        const refreshed = await getDatabaseNoteContext(context.row.noteId)
        setNoteDatabaseContext(refreshed)
        // The change is saved; if the catalog of databases is not refreshed, the side list stays
        // old until the next refresh.
        void refreshDatabaseCatalog().catch(() => {})
        invalidateDatabaseHosts()
      } finally {
        setDatabaseSchemaBusy(false)
      }
    },
    [invalidateDatabaseHosts, noteDatabaseContext, refreshDatabaseCatalog, setNoteDatabaseContext],
  )

  const renameSchemaProperty = React.useCallback(
    async (property: DatabasePropertySummary, name: string) => {
      if (!databaseProperties || vaultGeneration === null || databaseProperties.locked) return
      setDatabaseSchemaBusy(true)
      try {
        await renameDatabaseProperty({
          expectedGeneration: vaultGeneration,
          databaseId: databaseProperties.id,
          propertyId: property.propertyId,
          expectedManifestRevision: databaseProperties.manifestRevision,
          name,
        })
        const catalog = await listDatabases()
        setDatabaseCatalog(catalog)
        invalidateDatabaseHosts()
      } finally {
        setDatabaseSchemaBusy(false)
      }
    },
    [databaseProperties, invalidateDatabaseHosts, setDatabaseCatalog, vaultGeneration],
  )
  const deleteSchemaProperty = React.useCallback(
    async (property: DatabasePropertySummary) => {
      if (!databaseProperties || vaultGeneration === null || databaseProperties.locked) return
      setDatabaseSchemaBusy(true)
      try {
        await deleteDatabaseProperty({
          expectedGeneration: vaultGeneration,
          databaseId: databaseProperties.id,
          propertyId: property.propertyId,
          expectedManifestRevision: databaseProperties.manifestRevision,
        })
        const catalog = await listDatabases()
        setDatabaseCatalog(catalog)
        invalidateDatabaseHosts()
      } finally {
        setDatabaseSchemaBusy(false)
      }
    },
    [databaseProperties, invalidateDatabaseHosts, setDatabaseCatalog, vaultGeneration],
  )
  const persistNoteDatabaseOrder = React.useCallback(
    async (visibleIds: string[]) => {
      const context = noteDatabaseContext
      if (!context || context.locked) return
      const propertyIds = [...visibleIds]
      context.properties.forEach((property, index) => {
        if (hiddenPropertyIds.has(property.propertyId)) {
          propertyIds.splice(Math.min(index, propertyIds.length), 0, property.propertyId)
        }
      })
      const propertyById = new Map(
        context.properties.map((property) => [property.propertyId, property]),
      )
      setPropertyOrderBusy(true)
      try {
        const result = await reorderDatabaseProperties({
          expectedGeneration: context.vaultGeneration,
          databaseId: context.databaseId,
          expectedManifestRevision: context.manifestRevision,
          propertyIds,
        })
        setNoteDatabaseContext((current) =>
          current?.databaseId === context.databaseId
            ? {
                ...current,
                manifestRevision: result.manifestRevision,
                properties: propertyIds.flatMap((id) => {
                  const property = propertyById.get(id)
                  return property ? [property] : []
                }),
              }
            : current,
        )
        // The change is saved; if the catalog of databases is not refreshed, the side list stays
        // old until the next refresh.
        void refreshDatabaseCatalog().catch(() => {})
        invalidateDatabaseHosts()
      } catch (error) {
        // Only a fresher view after the failed change; the original error is thrown right below.
        const refreshed = await getDatabaseNoteContext(context.row.noteId).catch(() => null)
        if (refreshed) setNoteDatabaseContext(refreshed)
        throw error
      } finally {
        setPropertyOrderBusy(false)
      }
    },
    [
      hiddenPropertyIds,
      invalidateDatabaseHosts,
      noteDatabaseContext,
      refreshDatabaseCatalog,
      setNoteDatabaseContext,
    ],
  )

  const persistDatabaseSchemaOrder = React.useCallback(
    async (propertyIds: string[]) => {
      if (!databaseProperties || vaultGeneration === null || databaseProperties.locked) return
      setPropertyOrderBusy(true)
      try {
        await reorderDatabaseProperties({
          expectedGeneration: vaultGeneration,
          databaseId: databaseProperties.id,
          expectedManifestRevision: databaseProperties.manifestRevision,
          propertyIds,
        })
        const catalog = await listDatabases()
        setDatabaseCatalog(catalog)
        invalidateDatabaseHosts()
      } finally {
        setPropertyOrderBusy(false)
      }
    },
    [databaseProperties, invalidateDatabaseHosts, setDatabaseCatalog, vaultGeneration],
  )

  const persistCustomPropertyOrder = React.useCallback(
    async (propertyIds: string[]) => {
      if (!onReorderCustomProperties) return
      setCustomPropertyOrderBusy(true)
      try {
        await onReorderCustomProperties(propertyIds)
      } finally {
        setCustomPropertyOrderBusy(false)
      }
    },
    [onReorderCustomProperties],
  )

  const noteDatabaseOrder = useMotionPropertyOrder(
    noteDatabaseContext?.properties
      .filter((property) => !hiddenPropertyIds.has(property.propertyId))
      .map((property) => property.propertyId) ?? [],
    persistNoteDatabaseOrder,
  )
  const databaseSchemaOrder = useMotionPropertyOrder(
    databaseProperties?.properties.map((property) => property.propertyId) ?? [],
    persistDatabaseSchemaOrder,
  )
  const visibleCustomProperties = React.useMemo(
    () =>
      customProperties.filter(
        (property) =>
          !frontmatterKeySet.has(property.name.trim().toLowerCase()) &&
          !noteDatabasePropertyNamesSet.has(property.name.trim().toLowerCase()) &&
          !noteDatabasePropertyNamesSet.has(property.id.trim().toLowerCase()),
      ),
    [customProperties, frontmatterKeySet, noteDatabasePropertyNamesSet],
  )
  const customOrder = useMotionPropertyOrder(
    visibleCustomProperties.map((property) => property.id),
    persistCustomPropertyOrder,
  )
  const orderedNoteDatabaseProperties = noteDatabaseOrder.order.flatMap((id) => {
    const property = noteDatabaseContext?.properties.find(
      (candidate) => candidate.propertyId === id,
    )
    return property ? [property] : []
  })
  const orderedDatabaseSchemaProperties = databaseSchemaOrder.order.flatMap((id) => {
    const property = databaseProperties?.properties.find((candidate) => candidate.propertyId === id)
    return property ? [property] : []
  })
  const nonDuplicateCustomProperties = customOrder.order.flatMap((id) => {
    const property = visibleCustomProperties.find((candidate) => candidate.id === id)
    return property ? [property] : []
  })
  const hasNoteProperties =
    nonDatabaseFrontmatterProperties.length +
      nonDuplicateCustomProperties.length +
      orderedNoteDatabaseProperties.length >
    0
  const metadataId = databaseProperties?.id ?? properties?.id
  const metadataKind = databaseProperties ? "database" : (properties?.kind ?? "document")
  const attachedNoteId = databaseProperties
    ? databases.find((database) => database.databaseId === databaseProperties.id)?.attachedNoteId
    : null
  const metadataItem = metadataId
    ? (findTreeItem(treeItems, metadataId) ??
      (attachedNoteId ? findTreeItem(treeItems, attachedNoteId) : null))
    : null
  const documentMetadata = !databaseProperties && properties?.kind !== "folder" ? properties : null
  const metadata = metadataId ? (
    <MetadataSection
      key={`${metadataKind}:${metadataId}`}
      id={metadataId}
      type={databaseProperties ? t("infoPanel.databaseType") : (properties?.type ?? "—")}
      created={
        documentMetadata?.created ||
        (metadataItem?.created ? formatModified(metadataItem.created) : undefined)
      }
      modified={
        documentMetadata?.modified ||
        (metadataItem?.modified ? formatModified(metadataItem.modified) : undefined)
      }
    />
  ) : null
  if (databaseProperties) {
    return (
      <InfoPanelDatabaseView
        databaseProperties={databaseProperties}
        databases={databases}
        databaseSchemaBusy={databaseSchemaBusy}
        setEditingDatabaseProperty={setEditingDatabaseProperty}
        setDatabasePropertyEditorOpen={setDatabasePropertyEditorOpen}
        databaseSchemaOrder={databaseSchemaOrder}
        orderedDatabaseSchemaProperties={orderedDatabaseSchemaProperties}
        propertyOrderBusy={propertyOrderBusy}
        renameSchemaProperty={renameSchemaProperty}
        deleteSchemaProperty={deleteSchemaProperty}
        iconOverrides={iconOverrides}
        setIcon={setIcon}
        metadata={metadata}
        editingDatabaseProperty={editingDatabaseProperty}
        databasePropertyEditorOpen={databasePropertyEditorOpen}
        vaultGeneration={vaultGeneration}
        setDatabaseSchemaBusy={setDatabaseSchemaBusy}
        setDatabaseCatalog={setDatabaseCatalog}
        invalidateDatabaseHosts={invalidateDatabaseHosts}
      />
    )
  }
  if (!properties) {
    return (
      <div className="flex h-full items-center justify-center text-xs text-fg-muted">
        {t("infoPanel.noDocument")}
      </div>
    )
  }
  function openPropertyEditor() {
    setEditingProperty(null)
    setPropertyEditorOpen(true)
  }

  if (properties.kind === "folder") {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <PanelHeader title={t("panels.info")} count={properties.noteCount} />
        <div className="flex-1" />
        {metadata}
      </div>
    )
  }

  return (
    <InfoPanelBody
      properties={properties}
      openPropertyEditor={openPropertyEditor}
      nonDatabaseFrontmatterProperties={nonDatabaseFrontmatterProperties}
      nonDuplicateCustomProperties={nonDuplicateCustomProperties}
      noteDatabaseContext={noteDatabaseContext}
      recoveryHold={contextHold}
      propertyError={propertyError}
      hasNoteProperties={hasNoteProperties}
      orderedNoteDatabaseProperties={orderedNoteDatabaseProperties}
      noteDatabaseOrder={noteDatabaseOrder}
      propertyMutation={propertyMutation}
      databases={databases}
      onSelect={onSelect}
      createDatabaseRelationRow={createDatabaseRelationRow}
      commitDatabaseProperty={commitDatabaseProperty}
      renameNoteDatabaseProperty={renameNoteDatabaseProperty}
      deleteNoteDatabaseProperty={deleteNoteDatabaseProperty}
      iconOverrides={iconOverrides}
      setIcon={setIcon}
      propertyOrderBusy={propertyOrderBusy}
      customProperties={customProperties}
      onUpsertCustomProperty={onUpsertCustomProperty}
      onDeleteCustomProperty={onDeleteCustomProperty}
      customOrder={customOrder}
      setEditingProperty={setEditingProperty}
      setPropertyEditorOpen={setPropertyEditorOpen}
      customPropertyOrderBusy={customPropertyOrderBusy}
      onReorderCustomProperties={onReorderCustomProperties}
      onCreateProperty={onCreateProperty}
      onSetPropertyIcon={onSetPropertyIcon}
      onSetPropertySettings={onSetPropertySettings}
      onRenameProperty={onRenameProperty}
      onChangePropertyType={onChangePropertyType}
      onSetPropertyValue={onSetPropertyValue}
      onSetPropertyList={onSetPropertyList}
      metadata={metadata}
      editingProperty={editingProperty}
      propertyEditorOpen={propertyEditorOpen}
      currentDatabaseName={currentDatabaseName}
      setNoteDatabaseContext={setNoteDatabaseContext}
      refreshDatabaseCatalog={refreshDatabaseCatalog}
      invalidateDatabaseHosts={invalidateDatabaseHosts}
    />
  )
}
