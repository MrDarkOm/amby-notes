import { reportOperationError } from "@/lib/operation-errors"
import { useAppNoticesStore } from "../notices/use-app-notices-store"
import { exportTextFile, queryDatabase, type DatabaseRow } from "@/lib/storage"
import { serializeCsv } from "../database/editing/csv"
import {
  databaseHostKey,
  useDatabaseStore,
  type DatabaseHostKind,
  type DatabaseHostSession,
} from "../database/database-store"
import { DatabaseExportRefusal, databaseExportCells } from "./database-export-values"

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

const HOST_KIND_RANK: Record<DatabaseHostSession["kind"], number> = {
  tab: 0,
  layer: 1,
  block: 2,
}

export interface DatabaseExportTarget {
  hostKind: DatabaseHostKind
  hostId: string | null
  viewId?: string | null
  /** Exact currently mounted `host.key` for the pane. When provided (even `null`), never guess. */
  hostKey?: string | null
}

/** Collision-free scope key combining pane identity and document ID. */
export function activeDatabaseHostScopeKey(paneId: string | undefined, docId: string): string {
  return JSON.stringify([paneId ?? null, docId])
}

/**
 * Tracks the currently mounted database `host.key` per `(paneId, doc.id)` with per-mount
 * ownership so two panes on the same document never overwrite each other and stale cleanups
 * never clear a newer mount's key or retain callbacks after unmount.
 */
export class ActiveDatabaseHostRegistry {
  private readonly entries = new Map<string, { owner: symbol; hostKey: string }>()

  set(scopeKey: string, owner: symbol, hostKey: string | null): void {
    if (hostKey) {
      this.entries.set(scopeKey, { owner, hostKey })
      return
    }
    if (this.entries.get(scopeKey)?.owner === owner) {
      this.entries.delete(scopeKey)
    }
  }

  get(scopeKey: string): string | null {
    return this.entries.get(scopeKey)?.hostKey ?? null
  }

  get size(): number {
    return this.entries.size
  }
}

function targetKeyPrefix(databaseId: string, target: DatabaseExportTarget): string {
  if (target.viewId !== undefined) {
    return databaseHostKey(target.hostKind, databaseId, target.viewId, target.hostId)
  }
  return `${target.hostKind}:${target.hostId ?? "default"}:${databaseId}:`
}

function selectExportHost(
  hosts: Record<string, DatabaseHostSession>,
  databaseId?: string,
  target?: DatabaseExportTarget,
): DatabaseHostSession | undefined {
  if (!databaseId) return undefined
  if (target && target.hostKey !== undefined) {
    if (target.hostKey === null) return undefined
    const exact = hosts[target.hostKey]
    if (!exact || exact.databaseId !== databaseId || exact.status !== "ready") return undefined
    return exact
  }
  const prefix = target ? targetKeyPrefix(databaseId, target) : null
  const ranked = Object.values(hosts)
    .map((host, index) => ({ host, index }))
    .filter(({ host }) => {
      if (host.databaseId !== databaseId) return false
      if (prefix !== null) return host.key.startsWith(prefix)
      return host.status === "ready"
    })
  if (ranked.length === 0) return undefined
  ranked.sort((a, b) => {
    const rankDiff = HOST_KIND_RANK[a.host.kind] - HOST_KIND_RANK[b.host.kind]
    if (rankDiff !== 0) return rankDiff
    const seqDiff = b.host.loadedInvalidationSeq - a.host.loadedInvalidationSeq
    if (seqDiff !== 0) return seqDiff
    return b.index - a.index
  })
  const selected = ranked[0]?.host
  return selected?.status === "ready" ? selected : undefined
}

function postExportError(noticeId: string, error: unknown): null {
  reportOperationError(error)
  useAppNoticesStore.getState().post({
    id: noticeId,
    level: "danger",
    titleKey: "docEditor.export",
    ...(error instanceof DatabaseExportRefusal
      ? { lineKey: error.lineKey }
      : { lineKey: "databaseErrors.general", params: { code: "queryFailed" } }),
  })
  return null
}

// A linked table may be the only loaded host. Replay its filters and order with
// full values across every matching page, starting at page one because a projected
// cursor has a different shape. Refuse to emit a partial or header-only file if
// the host is unavailable or anything changes during replay.
async function exportRows(
  databaseId: string | undefined,
  host?: DatabaseHostSession,
): Promise<{ rows: DatabaseRow[]; diagnosticCodes: Set<string> } | null> {
  const noticeId = "database-export:" + (host?.databaseId ?? databaseId ?? "unknown")
  if (!host) {
    return postExportError(noticeId, new Error("Active database view is unavailable for export"))
  }
  const request = host.projectedQuery
  if (!request) {
    if (host.nextCursor) {
      return postExportError(noticeId, new Error("Incomplete unprojected database export"))
    }
    return { rows: host.rows, diagnosticCodes: new Set(host.diagnostics.map((d) => d.code)) }
  }
  const rows: DatabaseRow[] = []
  const seenCursors = new Set<string>()
  const seenNoteIds = new Set<string>()
  const diagnosticCodes = new Set(host.diagnostics.map((d) => d.code))
  let expectedEpoch = host.projection?.epoch ?? null
  let expectedSeq = host.projection?.seq ?? null
  let expectedTotal = host.totalCount
  let cursor: string | undefined
  try {
    for (;;) {
      const page = await queryDatabase({
        ...request,
        propertyIds: undefined,
        page: { limit: request.page.limit, cursor },
      })
      if (expectedEpoch === null || expectedSeq === null) {
        expectedEpoch = page.projection.epoch
        expectedSeq = page.projection.seq
      }
      if (
        page.projection.epoch !== expectedEpoch ||
        page.projection.seq !== expectedSeq ||
        useDatabaseStore.getState().vaultGeneration !== request.expectedGeneration
      ) {
        throw new Error("Database changed during export")
      }
      if (page.totalCount !== null) {
        if (expectedTotal !== null && page.totalCount !== expectedTotal) {
          throw new Error("Database row count changed during export")
        }
        expectedTotal = page.totalCount
      }
      if (page.rows.length === 0 && page.nextCursor) {
        throw new Error("Database export received empty page with cursor")
      }
      for (const diagnostic of page.diagnostics) diagnosticCodes.add(diagnostic.code)
      for (const row of page.rows) {
        if (seenNoteIds.has(row.noteId)) {
          throw new Error("Database export received duplicate row")
        }
        if (rows.length < host.rows.length) {
          const expected = host.rows[rows.length]
          if (row.noteId !== expected?.noteId || row.rowRevision !== expected.rowRevision) {
            throw new Error("Database row changed during export")
          }
        }
        seenNoteIds.add(row.noteId)
        rows.push(row)
      }
      if (!page.nextCursor) break
      if (seenCursors.has(page.nextCursor)) {
        throw new Error("Database export received repeated cursor")
      }
      seenCursors.add(page.nextCursor)
      cursor = page.nextCursor
    }
    if (rows.length < host.rows.length) {
      throw new Error("Incomplete database export")
    }
    if (expectedTotal !== null && rows.length !== expectedTotal) {
      throw new Error("Incomplete database export")
    }
    return { rows, diagnosticCodes }
  } catch (error) {
    return postExportError(noticeId, error)
  }
}

// The rows of the export and the text of their property cells, or `null` once the refusal is
// reported. Nothing is written unless both are complete.
async function exportData(databaseId?: string | null, target?: DatabaseExportTarget) {
  const store = useDatabaseStore.getState()
  const targetId = databaseId ?? store.databases[0]?.databaseId
  const db = store.databases.find((d) => d.databaseId === targetId)
  const host = selectExportHost(store.hosts, targetId, target)
  const noticeId = "database-export:" + (host?.databaseId ?? targetId ?? "unknown")
  const replayed = await exportRows(targetId, host)
  if (!replayed) return null
  const { rows, diagnosticCodes } = replayed
  try {
    const cells = await databaseExportCells(
      db,
      rows,
      diagnosticCodes,
      host?.projectedQuery?.expectedGeneration ?? store.vaultGeneration,
    )
    useAppNoticesStore.getState().dismiss(noticeId)
    return { db, properties: db?.properties ?? [], rows, cells }
  } catch (error) {
    return postExportError(noticeId, error)
  }
}

export async function exportDatabaseCsv(
  databaseId?: string | null,
  defaultTitle = "database",
  target?: DatabaseExportTarget,
): Promise<void> {
  const data = await exportData(databaseId, target)
  if (!data) return
  const { db, properties, rows, cells } = data

  const headerRow = ["Title", ...properties.map((p) => p.name)]
  const dataRows = rows.map((r, index) => [r.title, ...cells[index]!])

  const csv = serializeCsv([headerRow, ...dataRows])
  const safeName = (db?.title || defaultTitle).replace(/[/\\?%*:|"<>]/g, "-")
  await exportTextFile(csv, `${safeName}.csv`)
}

// SQLite compares column names without letter case (ASCII only), and `title` is taken.
function sqliteColumnNames(names: string[]): string[] {
  const fold = (name: string) => name.replace(/[A-Z]/g, (letter) => letter.toLowerCase())
  const taken = new Set(["title"])
  return names.map((name) => {
    let column = name
    for (let number = 2; taken.has(fold(column)); number++) column = `${name} (${number})`
    taken.add(fold(column))
    return `"${column.replace(/"/g, '""')}"`
  })
}

export async function exportDatabaseSqlite(
  databaseId?: string | null,
  defaultTitle = "database",
  target?: DatabaseExportTarget,
): Promise<void> {
  const data = await exportData(databaseId, target)
  if (!data) return
  const { db, properties, rows, cells } = data

  const tableName =
    (db?.title || defaultTitle).toLowerCase().replace(/[^a-z0-9_]/g, "_") || "database_table"
  const columns = sqliteColumnNames(properties.map((p) => p.name))
  const colDefs = ["title TEXT", ...columns.map((column) => `${column} TEXT`)]
  const colNames = ["title", ...columns].join(", ")

  const sqlStatements: string[] = [
    `-- Amby Notes SQLite Export for "${db?.title || defaultTitle}"`,
    `CREATE TABLE IF NOT EXISTS "${tableName}" (${colDefs.join(", ")});`,
    "BEGIN TRANSACTION;",
  ]

  for (const [index, r] of rows.entries()) {
    const values = [r.title, ...cells[index]!].map((text) => `'${text.replace(/'/g, "''")}'`)
    sqlStatements.push(`INSERT INTO "${tableName}" (${colNames}) VALUES (${values.join(", ")});`)
  }

  sqlStatements.push("COMMIT;")
  const sql = sqlStatements.join("\n") + "\n"
  const safeName = (db?.title || defaultTitle).replace(/[/\\?%*:|"<>]/g, "-")
  await exportTextFile(sql, `${safeName}.sql`)
}

export async function exportSketchImage(format: "png" | "jpg", filename: string): Promise<boolean> {
  const canvas = document.querySelector(".excalidraw__canvas") as HTMLCanvasElement | null
  if (!canvas) return false

  if (format === "png") {
    canvas.toBlob((blob) => {
      if (blob) downloadBlob(blob, `${filename}.png`)
    }, "image/png")
    return true
  }

  const offscreen = document.createElement("canvas")
  offscreen.width = canvas.width
  offscreen.height = canvas.height
  const ctx = offscreen.getContext("2d")
  if (!ctx) return false
  ctx.fillStyle = "white"
  ctx.fillRect(0, 0, offscreen.width, offscreen.height)
  ctx.drawImage(canvas, 0, 0)
  offscreen.toBlob(
    (blob) => {
      if (blob) downloadBlob(blob, `${filename}.jpg`)
    },
    "image/jpeg",
    0.95,
  )
  return true
}

export async function exportCanvasImage(format: "png" | "jpg", filename: string): Promise<boolean> {
  const container = document.querySelector(".react-flow") as HTMLElement | null
  if (!container) return false

  const rect = container.getBoundingClientRect()
  const width = Math.max(rect.width, 600)
  const height = Math.max(rect.height, 400)

  const clone = container.cloneNode(true) as HTMLElement
  const controls = clone.querySelectorAll(
    ".select-none, [data-canvas-controls], button, [role='menu']",
  )
  controls.forEach((el) => el.remove())

  const wrapper = document.createElement("div")
  wrapper.setAttribute("xmlns", "http://www.w3.org/1999/xhtml")
  wrapper.style.width = `${width}px`
  wrapper.style.height = `${height}px`
  wrapper.appendChild(clone)

  const svgString = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <foreignObject width="100%" height="100%">
      ${new XMLSerializer().serializeToString(wrapper)}
    </foreignObject>
  </svg>`

  const img = new Image()
  const svgBlob = new Blob([svgString], { type: "image/svg+xml;charset=utf-8" })
  const url = URL.createObjectURL(svgBlob)

  return new Promise((resolve) => {
    img.onload = () => {
      const offscreen = document.createElement("canvas")
      const dpr = window.devicePixelRatio || 1
      offscreen.width = width * dpr
      offscreen.height = height * dpr
      const ctx = offscreen.getContext("2d")
      if (!ctx) {
        URL.revokeObjectURL(url)
        resolve(false)
        return
      }
      ctx.scale(dpr, dpr)
      if (format === "jpg") {
        ctx.fillStyle = "white"
        ctx.fillRect(0, 0, width, height)
      }
      ctx.drawImage(img, 0, 0)
      URL.revokeObjectURL(url)
      offscreen.toBlob(
        (blob) => {
          if (blob) downloadBlob(blob, `${filename}.${format}`)
          resolve(true)
        },
        format === "png" ? "image/png" : "image/jpeg",
        0.95,
      )
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      resolve(false)
    }
    img.src = url
  })
}

export async function exportActiveLayerImage(
  activeLayer: "canvas" | "sketch",
  format: "png" | "jpg",
  title = "export",
): Promise<void> {
  const safeName = title.replace(/[/\\?%*:|"<>]/g, "-") || "export"
  if (activeLayer === "sketch") {
    const ok = await exportSketchImage(format, safeName)
    if (ok) return
  }
  await exportCanvasImage(format, safeName)
}
