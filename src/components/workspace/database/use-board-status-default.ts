import * as React from "react"
import { useTranslation } from "react-i18next"

import { createDatabaseProperty, type DatabaseSummary } from "@/lib/storage"
import { logger } from "@/lib/logger"
import { useDatabaseStore } from "./database-store"
import { defaultStatusOptionNames } from "./option-model"

interface BoardStatusDefaultParams {
  databaseId: string
  database: DatabaseSummary | null | undefined
  layout: string | undefined
  vaultGeneration: number | null | undefined
  isDatabaseLocked: boolean
  mutationBusy: boolean
  /** Reloads the schema and rows once the property exists. */
  refresh: () => Promise<unknown>
}

/** Databases a Status was already added to (or tried) in this session: never twice. */
const attempted = new Set<string>()

/**
 * A board needs a Status or Select to make columns. When a database is shown as a board and has
 * neither, a Status with the default options is added to its schema once, like Notion does. Only
 * the schema changes: no row file is rewritten (every row reads as the first option).
 */
export function useBoardStatusDefault({
  databaseId,
  database,
  layout,
  vaultGeneration,
  isDatabaseLocked,
  mutationBusy,
  refresh,
}: BoardStatusDefaultParams) {
  const { t } = useTranslation()
  React.useEffect(() => {
    if (layout !== "board" || !database?.manifestRevision || isDatabaseLocked || mutationBusy)
      return
    const hasGroup = database.properties.some(
      (property) => property.propertyType === "status" || property.propertyType === "select",
    )
    if (hasGroup || attempted.has(databaseId)) return
    const generation = vaultGeneration ?? useDatabaseStore.getState().vaultGeneration
    if (generation === null) return
    attempted.add(databaseId)
    void createDatabaseProperty({
      expectedGeneration: generation,
      databaseId,
      expectedManifestRevision: database.manifestRevision,
      name: t("databaseWorkspace.propertyTypes.status"),
      propertyType: "status",
      options: defaultStatusOptionNames(t),
    })
      .then((created) => {
        logger.info("database.create_property", {
          databaseId,
          propertyId: created.propertyId,
          propertyType: "status",
        })
        return refresh()
      })
      .catch((error: unknown) => {
        // The board keeps its hint to add a Status or Select by hand.
        logger.warn("database.board_status_default_failed", { databaseId, error })
      })
  }, [database, databaseId, isDatabaseLocked, layout, mutationBusy, refresh, t, vaultGeneration])
}
