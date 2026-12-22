import i18n from "@/lib/i18n"
import { logger } from "@/lib/logger"
import {
  getDatabaseAgentGuide,
  resolveDatabaseLayoutPort,
  resolveRecordReferences,
  type DatabasePropertySummary,
  type DatabaseRow,
  type DatabaseSummary,
} from "@/lib/storage"
import { parseDatabaseRowValues } from "../database/database-cell-value"
import { useDatabaseStore } from "../database/database-store"
import { formatComputedValue } from "../database/value-format"

/** A refusal with its own notice line; any other failure gets the general one. */
export class DatabaseExportRefusal extends Error {
  constructor(readonly lineKey: string) {
    super("Database export refused")
  }
}

/** The backend's limit of one `resolveRecordReferences` call. */
const REFERENCE_BATCH = 200
/** A cell whose formula or rollup failed; file content, so it is not translated. */
const FAILED_CELL = "#ERROR"
/** A canonical ULID; the backend refuses a batch holding anything else. */
const NOTE_ID = /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/i

interface ExportContext {
  /** Vault path of the database's folder, with a trailing slash; "" for the vault root. */
  filesRoot: string
  relationPaths: Map<string, string>
  failedKinds: Set<string>
}

/**
 * Several values in one cell, in stored order. An item holding a comma, a quote, a line break or
 * outer spaces is quoted as in CSV, so it cannot be read as two items.
 */
function joinItems(items: string[]): string {
  return items
    .map((item) => (/[",\n\r]|^\s|\s$/u.test(item) ? `"${item.replace(/"/gu, '""')}"` : item))
    .join(", ")
}

const isString = (value: unknown): value is string => typeof value === "string"

/** Only a path that stays inside the database folder may be written. */
function isInsidePath(path: string): boolean {
  return (
    path !== "" && !/^[/\\]|^[a-z][a-z0-9+.-]*:/i.test(path) && !path.split(/[/\\]/).includes("..")
  )
}

function fileText(item: unknown, root: string): string | null {
  if (!item || typeof item !== "object") return null
  const { relativePath, name } = item as { relativePath?: unknown; name?: unknown }
  if (isString(relativePath) && isInsidePath(relativePath)) return root + relativePath
  return isString(name) && name ? name : null
}

function cellText(raw: unknown, property: DatabasePropertySummary, context: ExportContext): string {
  const computed = property.propertyType === "formula" || property.propertyType === "rollup"
  if (raw === null || typeof raw !== "object") {
    // Where the table shows its error text: no value and a reported failure.
    if (computed && context.failedKinds.has(property.propertyType)) return FAILED_CELL
    return raw === undefined || raw === null ? "" : String(raw)
  }
  const value = raw as Record<string, unknown>
  // What cannot be read as its type is written as stored, never dropped.
  const stored = JSON.stringify(value)
  if (value.type === "null") return ""
  if (computed) return formatComputedValue(value, property, i18n.language) ?? stored

  const optionName = (id: string) =>
    property.options.find((option) => option.optionId === id)?.name ?? id
  switch (value.type) {
    case "text":
    case "url":
      return isString(value.value) ? value.value : stored
    case "number":
      return isString(value.decimal) ? value.decimal : stored
    case "checkbox":
      return typeof value.checked === "boolean" ? String(value.checked) : stored
    case "select":
    case "status":
      return isString(value.optionId) ? optionName(value.optionId) : stored
    case "multiSelect":
      return Array.isArray(value.optionIds) && value.optionIds.every(isString)
        ? joinItems(value.optionIds.map(optionName))
        : stored
    case "date": {
      if (!isString(value.start)) return stored
      const range =
        isString(value.end) && value.end ? `${value.start}/${value.end}` : String(value.start)
      return isString(value.timeZone) && value.timeZone ? `${range} [${value.timeZone}]` : range
    }
    case "relation":
      return Array.isArray(value.targetNoteIds) && value.targetNoteIds.every(isString)
        ? joinItems(value.targetNoteIds.map((id) => context.relationPaths.get(id) ?? id))
        : stored
    case "files": {
      if (!Array.isArray(value.items)) return stored
      const files = value.items.map((item) => fileText(item, context.filesRoot))
      return files.every(isString) ? joinItems(files) : stored
    }
    default:
      return stored
  }
}

async function filesRootOf(database: DatabaseSummary, generation: number): Promise<string> {
  // An older layout keeps the files under `.ambd/`, and the summary does not tell which layout
  // this is. Such a database is always locked, so refuse rather than write paths that miss.
  if (database.locked) {
    const layout = await resolveDatabaseLayoutPort().scan(generation)
    if (layout.pendingDatabases > 0) throw new DatabaseExportRefusal("databaseLayout.line")
  }
  const { path } = await getDatabaseAgentGuide(database.databaseId, generation)
  return path ? `${path}/` : ""
}

async function relationPathsOf(
  noteIds: string[],
  generation: number,
): Promise<Map<string, string>> {
  const paths = new Map<string, string>()
  for (let start = 0; start < noteIds.length; start += REFERENCE_BATCH) {
    try {
      const { references } = await resolveRecordReferences({
        expectedGeneration: generation,
        noteIds: noteIds.slice(start, start + REFERENCE_BATCH),
      })
      for (const reference of references) {
        if (reference.path) paths.set(reference.noteId, reference.path)
      }
    } catch (error) {
      // The stored ID still names the page, so a path that cannot be read does not stop the export.
      logger.warn("database.export_references_failed", { error: String(error) })
    }
  }
  return paths
}

/** The text of every property cell, row by row, in schema order. Throws instead of losing one. */
export async function databaseExportCells(
  database: DatabaseSummary | undefined,
  rows: DatabaseRow[],
  diagnosticCodes: Set<string>,
  generation: number | null,
): Promise<string[][]> {
  const properties = database?.properties ?? []
  const values = rows.map((row) => {
    const parsed = parseDatabaseRowValues(row.valuesJson)
    if (!parsed) throw new Error("Unreadable row values")
    return parsed
  })

  const noteIds = new Set<string>()
  let hasFiles = false
  for (const row of values) {
    for (const property of properties) {
      const value = row[property.propertyId] as
        { type?: unknown; targetNoteIds?: unknown; items?: unknown } | null | undefined
      if (value?.type === "files" && Array.isArray(value.items)) {
        hasFiles ||= value.items.length > 0
      }
      if (value?.type === "relation" && Array.isArray(value.targetNoteIds)) {
        for (const id of value.targetNoteIds) {
          if (isString(id) && NOTE_ID.test(id)) noteIds.add(id)
        }
      }
    }
  }

  let filesRoot = ""
  let relationPaths = new Map<string, string>()
  if (database && (hasFiles || noteIds.size > 0)) {
    if (generation === null) throw new Error("No vault generation for export")
    if (hasFiles) filesRoot = await filesRootOf(database, generation)
    relationPaths = await relationPathsOf([...noteIds], generation)
    if (useDatabaseStore.getState().vaultGeneration !== generation) {
      throw new Error("Vault changed during export")
    }
  }

  const context: ExportContext = {
    filesRoot,
    relationPaths,
    failedKinds: new Set(
      ["formula", "rollup"].filter((kind) => diagnosticCodes.has(`${kind}Error`)),
    ),
  }
  return values.map((row) =>
    properties.map((property) => cellText(row[property.propertyId], property, context)),
  )
}
