import { useTranslation } from "react-i18next"
import type { DatabaseRow } from "@/lib/storage"
import { useFullRow } from "../use-full-row"
import { PeekProperties } from "./peek-properties"

type FullRowPropertiesProps = React.ComponentProps<typeof PeekProperties> & {
  /** The row came from a query that loaded only some values. */
  projected: boolean
}

/** Editable properties of one record; a projected row is reloaded in full first. */
export function FullRowProperties({
  projected,
  row,
  onCommit,
  currentDatabaseId,
  ...rest
}: FullRowPropertiesProps) {
  const { t } = useTranslation()
  const full = useFullRow(row, projected, currentDatabaseId)
  if (!full.row) {
    return (
      <p
        className="px-1.5 py-1 text-ui text-fg-muted"
        role={full.status === "error" ? "alert" : "status"}
      >
        {full.status === "error"
          ? t("databaseErrors.reason.revision_conflict")
          : t("common.loading")}
      </p>
    )
  }
  const commit = async (
    target: DatabaseRow,
    property: Parameters<typeof onCommit>[1],
    valueJson?: string,
  ) => {
    await onCommit(target, property, valueJson)
    full.patch(property.propertyId, valueJson)
  }
  return (
    <PeekProperties
      {...rest}
      row={full.row}
      currentDatabaseId={currentDatabaseId}
      onCommit={commit}
    />
  )
}
