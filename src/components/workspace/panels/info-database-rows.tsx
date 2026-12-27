import { Button } from "@/components/ui/button"
import { databasePropertyIcon } from "./info-property-icons"
import * as React from "react"
import { useTranslation } from "react-i18next"
import { Reorder, useDragControls } from "motion/react"
import { cn } from "@/lib/utils"
import { motionTransitions } from "@/lib/motion-config"
import type { DatabaseNoteContext, DatabasePropertySummary, DatabaseSummary } from "@/lib/storage"
import { IconValue } from "../icon-value"
import { DatabaseCell } from "../database/database-cell"
import { PropertyHeaderMenu } from "../database/property-header-menu"
import { PropertyDragIcon } from "./info-note-property-rows"

export function DatabasePropertyRow({
  property,
  context,
  pending,
  error,
  databases,
  onOpenNote,
  onCreateRelationRow,
  onCommit,
  onRename,
  onChangeType,
  settingsEditor,
  onHide,
  onInsertAbove,
  onInsertBelow,
  onDelete,
  menuWidth,
  iconValue,
  onIconChange,
  dragging,
  disabled,
  onDragStart,
  onDragEnd,
  onKeyDown,
}: {
  property: DatabasePropertySummary
  context: DatabaseNoteContext
  pending: boolean
  error?: string
  databases: DatabaseSummary[]
  onOpenNote?: (noteId: string) => void
  onCreateRelationRow?: (targetDatabaseId: string, title: string) => Promise<string | void>
  onCommit: (valueJson?: string) => Promise<void>
  onRename: (name: string) => Promise<void>
  onChangeType?: (propertyType: string) => Promise<void>
  settingsEditor?: React.ReactNode
  onHide?: () => void
  onInsertAbove?: () => void
  onInsertBelow?: () => void
  onDelete: () => Promise<void>
  menuWidth?: number | null
  iconValue?: string
  onIconChange: (icon: string) => void
  dragging: boolean
  disabled: boolean
  onDragStart: () => void
  onDragEnd: () => void
  onKeyDown: (event: React.KeyboardEvent<HTMLButtonElement>) => void
}) {
  const { t } = useTranslation()
  const PropertyIcon = databasePropertyIcon(property)
  const dragControls = useDragControls()
  const relationTargetId = React.useMemo(() => {
    if (property.propertyType !== "relation") return ""
    try {
      return (
        (JSON.parse(property.configJson) as { targetDatabaseId?: string }).targetDatabaseId ?? ""
      )
    } catch {
      return ""
    }
  }, [property.configJson, property.propertyType])
  return (
    <Reorder.Item
      as="div"
      value={property.propertyId}
      dragListener={false}
      dragControls={dragControls}
      dragElastic={0.06}
      dragMomentum={false}
      layout="position"
      transition={motionTransitions.reorder}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      role="listitem"
      data-sortable-property-id={property.propertyId}
      className={cn(
        "relative grid min-h-8 grid-cols-[minmax(7rem,42%)_minmax(0,1fr)] items-start gap-1",
        dragging && "z-10 rounded-md bg-surface/95 shadow-1",
      )}
    >
      <div className="group/property flex min-h-8 min-w-0 items-center gap-1 rounded-md px-1 py-0.5 hover:bg-surface-hover/60 has-focus-visible:bg-surface-hover/60">
        <PropertyDragIcon
          icon={
            <IconValue
              value={iconValue && iconValue !== "◆" ? iconValue : undefined}
              fallback={<PropertyIcon className="size-3.5" aria-hidden="true" />}
              className="size-3.5"
            />
          }
          disabled={disabled}
          label={t("infoPanel.moveDatabaseProperty")}
          onKeyDown={onKeyDown}
          onPointerDown={(event) => {
            if (disabled || event.button !== 0) return
            event.preventDefault()
            dragControls.start(event)
          }}
        />
        <PropertyHeaderMenu
          property={property}
          surface="panel"
          alignOffset={-44}
          contentStyle={menuWidth ? { width: Math.max(220, menuWidth) } : undefined}
          onRename={onRename}
          onChangeType={disabled ? undefined : onChangeType}
          settingsEditor={settingsEditor}
          onHide={onHide}
          onInsertLeft={disabled ? undefined : onInsertAbove}
          onInsertRight={disabled ? undefined : onInsertBelow}
          onDelete={disabled ? undefined : onDelete}
          iconValue={iconValue === "◆" ? undefined : iconValue}
          onIconChange={disabled ? undefined : onIconChange}
          trigger={
            <Button
              variant={null}
              size={null}
              type="button"
              disabled={disabled}
              className="h-auto min-h-7 min-w-0 flex-1 shrink justify-start rounded px-1 py-1 text-left text-xs leading-4 font-normal whitespace-normal wrap-break-word text-fg-muted hover:text-fg disabled:cursor-default disabled:pointer-events-auto disabled:opacity-100 focus-visible:ring-focus"
              title={property.name}
            >
              {property.name}
            </Button>
          }
        />
      </div>
      <div className="grid min-h-8 min-w-0 grid-cols-1 items-center">
        <DatabaseCell
          property={property}
          valuesJson={context.row.valuesJson}
          wrap
          pending={pending}
          error={error}
          compact
          targetDatabaseTitle={
            relationTargetId
              ? databases.find((database) => database.databaseId === relationTargetId)?.title
              : undefined
          }
          onCommit={onCommit}
          onOpenNote={onOpenNote}
          onCreateRelationRow={
            onCreateRelationRow && relationTargetId
              ? (title) => onCreateRelationRow(relationTargetId, title)
              : undefined
          }
        />
      </div>
    </Reorder.Item>
  )
}

export function DatabaseSchemaRow({
  property,
  disabled,
  onRename,
  onChangeType,
  settingsEditor,
  onHide,
  onInsertAbove,
  onInsertBelow,
  onDelete,
  menuWidth,
  iconValue,
  onIconChange,
  dragging,
  onDragStart,
  onDragEnd,
  onKeyDown,
}: {
  property: DatabasePropertySummary
  disabled: boolean
  onRename: (name: string) => Promise<void>
  onChangeType?: (propertyType: string) => Promise<void>
  settingsEditor?: React.ReactNode
  onHide?: () => void
  onInsertAbove?: () => void
  onInsertBelow?: () => void
  onDelete: () => Promise<void>
  menuWidth?: number | null
  iconValue?: string
  onIconChange: (icon: string) => void
  dragging: boolean
  onDragStart: () => void
  onDragEnd: () => void
  onKeyDown: (event: React.KeyboardEvent<HTMLButtonElement>) => void
}) {
  const { t } = useTranslation()
  const PropertyIcon = databasePropertyIcon(property)
  const dragControls = useDragControls()

  return (
    <Reorder.Item
      as="div"
      value={property.propertyId}
      dragListener={false}
      dragControls={dragControls}
      dragElastic={0.06}
      dragMomentum={false}
      layout="position"
      transition={motionTransitions.reorder}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      role="listitem"
      data-sortable-property-id={property.propertyId}
      className={cn(
        "group/property relative flex min-h-8 items-center gap-1 rounded-md px-1 py-0.5 hover:bg-surface-hover/60 has-focus-visible:bg-surface-hover/60",
        dragging && "z-10 bg-surface/95 shadow-1",
      )}
    >
      <PropertyDragIcon
        icon={
          <IconValue
            value={iconValue && iconValue !== "◆" ? iconValue : undefined}
            fallback={<PropertyIcon className="size-3.5" aria-hidden="true" />}
            className="size-3.5"
          />
        }
        disabled={disabled}
        label={t("infoPanel.moveDatabaseProperty")}
        onKeyDown={onKeyDown}
        onPointerDown={(event) => {
          if (disabled || event.button !== 0) return
          event.preventDefault()
          dragControls.start(event)
        }}
      />
      <PropertyHeaderMenu
        property={property}
        surface="panel"
        alignOffset={-44}
        contentStyle={menuWidth ? { width: Math.max(220, menuWidth) } : undefined}
        onRename={onRename}
        onChangeType={disabled ? undefined : onChangeType}
        settingsEditor={settingsEditor}
        onHide={onHide}
        onInsertLeft={disabled ? undefined : onInsertAbove}
        onInsertRight={disabled ? undefined : onInsertBelow}
        onDelete={disabled ? undefined : onDelete}
        iconValue={iconValue === "◆" ? undefined : iconValue}
        onIconChange={disabled ? undefined : onIconChange}
        trigger={
          <button
            type="button"
            disabled={disabled}
            className={
              /* The property label and type badge share the row hit area. */ "flex min-h-7 min-w-0 flex-1 items-center justify-between gap-2 rounded px-1 py-1 text-left outline-hidden focus-visible:ring-1 focus-visible:ring-focus disabled:cursor-default"
            }
            title={property.name}
          >
            <span className="min-w-0 truncate text-xs font-medium text-fg/90 group-hover/property:text-fg">
              {property.name}
            </span>
            <span className="shrink-0 rounded bg-surface-sunken/70 px-1.5 py-0.5 text-2xs leading-none text-fg-muted">
              {t(`databaseWorkspace.propertyTypes.${property.propertyType}`, {
                defaultValue: property.propertyType,
              })}
            </span>
          </button>
        }
      />
    </Reorder.Item>
  )
}
