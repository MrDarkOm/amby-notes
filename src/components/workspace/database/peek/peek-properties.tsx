import { useTranslation } from "react-i18next"
import type { DatabaseRow, DatabasePropertySummary, DatabaseSummary } from "@/lib/storage"
import { IconValue } from "@/components/workspace/icon-value"
import { useViewStateStore } from "@/components/workspace/use-view-state-store"
import { DatabaseCell } from "../database-cell"
import { databasePropertyIconKey } from "../property-icon"
import { PropertyTypeIcon } from "../property-type-icon"
import { relationTargetDatabaseId } from "../rollup-model"

interface PeekPropertiesProps {
  row: DatabaseRow
  properties: DatabasePropertySummary[]
  databases: DatabaseSummary[]
  currentDatabaseId: string
  pendingCells: Set<string>
  cellErrors: Record<string, string>
  disabled: boolean
  onCommit: (
    row: DatabaseRow,
    property: DatabasePropertySummary,
    valueJson?: string,
  ) => Promise<void>
  onOpenNote?: (noteId: string) => void
  onCreateRelationRow?: (targetDatabaseId: string, title: string) => Promise<string | void>
}

/** All properties of the open record, editable in place directly under the note title. */
export function PeekProperties({
  row,
  properties,
  databases,
  currentDatabaseId,
  pendingCells,
  cellErrors,
  disabled,
  onCommit,
  onOpenNote,
  onCreateRelationRow,
}: PeekPropertiesProps) {
  const { t } = useTranslation()
  const iconOverrides = useViewStateStore((state) => state.iconOverrides)
  if (properties.length === 0) return null
  const emptyPlaceholder = t("databasePeek.emptyValue")
  return (
    <dl className="-mx-1.5 space-y-0.5">
      {properties.map((property) => {
        const cellKey = `${row.noteId}:${property.propertyId}`
        const targetId =
          property.propertyType === "relation"
            ? relationTargetDatabaseId(property, currentDatabaseId)
            : ""
        const iconOverride =
          iconOverrides[databasePropertyIconKey(currentDatabaseId, property.propertyId)]
        return (
          <div
            key={property.propertyId}
            className="grid min-h-8 grid-cols-[minmax(8rem,34%)_minmax(0,1fr)] items-start gap-2 rounded-md px-1.5 py-0.5 transition-colors hover:bg-accent/35"
          >
            <dt
              className="flex h-7 min-w-0 items-center gap-2 text-[13px] text-muted-foreground"
              title={property.name}
            >
              <IconValue
                value={iconOverride && iconOverride !== "◆" ? iconOverride : undefined}
                fallback={<PropertyTypeIcon type={property.propertyType} />}
                className="size-3.5 shrink-0"
              />
              <span className="truncate">{property.name}</span>
            </dt>
            <dd className="min-w-0">
              <DatabaseCell
                property={property}
                valuesJson={row.valuesJson}
                wrap
                compact
                placeholder={emptyPlaceholder}
                pending={disabled || pendingCells.has(cellKey)}
                error={cellErrors[cellKey]}
                targetDatabaseTitle={
                  targetId ? databases.find((db) => db.databaseId === targetId)?.title : undefined
                }
                onCommit={(valueJson) => onCommit(row, property, valueJson)}
                onOpenNote={onOpenNote}
                onCreateRelationRow={
                  onCreateRelationRow && targetId
                    ? (title) => onCreateRelationRow(targetId, title)
                    : undefined
                }
              />
            </dd>
          </div>
        )
      })}
      <span className="sr-only">{t("databasePeek.properties")}</span>
    </dl>
  )
}
