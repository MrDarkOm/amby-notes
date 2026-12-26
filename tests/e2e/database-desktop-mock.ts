import type { Page } from "@playwright/test"
import type {
  AppUpdateInfo,
  DatabaseAggregateResult,
  DatabaseError,
  DatabaseHistoryStatus,
  DatabaseModuleState,
  DatabaseNoteContext,
  DatabasePropertySummary,
  DatabaseQueryRequest,
  DatabaseQueryResult,
  DatabaseRow,
  DebugBackendStatus,
  DebugEvent,
  LayoutStatus,
  LinkGraph,
  NoteLayers,
  OpenPropertiesView,
  PropertyStorageStatus,
  SyncStatus,
  VaultSyncStatus,
  DatabaseSummary,
  DatabaseViewDocument,
  DatabaseViewMutationResult,
  DatabaseViewRequest,
  DatabaseViewSummary,
  LoadVaultResult,
  ResolvedDatabaseAssetPaths,
  ResolvedRecordReferences,
  UpdateDatabaseViewConfigRequest,
} from "../../src/lib/bindings"

/**
 * A desktop Tauri shell for the browser: `window.__TAURI_INTERNALS__.invoke` answers the
 * commands a vault with one wide database needs, with the shapes of `src/lib/bindings.ts`
 * (the result types below are the binding types, so a changed contract fails typecheck).
 *
 * - Plain `Result<T, String>` commands throw a string; database commands throw a
 *   `DatabaseError` object, as the real IPC does.
 * - A command nobody mocked is recorded in `window.__ambyUnmocked` and rejected with a
 *   string naming it. Specs assert that the list holds nothing but `IGNORED_COMMANDS`.
 * - The in-memory "files" (global settings, workspaces, session, workspace config) are
 *   read and written through the same commands the app uses.
 */

export const DB_ID = "01J00000000000000000001000"
export const TARGET_DB_ID = "01J00000000000000000002000"
export const VIEW_IDS = {
  table: "01J00000000000000000001001",
  board: "01J00000000000000000001002",
  gallery: "01J00000000000000000001003",
  galleryLanes: "01J00000000000000000001006",
  chart: "01J00000000000000000001004",
  list: "01J00000000000000000001005",
} as const
export type LayoutName = keyof typeof VIEW_IDS

export const ROW_COUNT = 120
export const PAGE_SIZE = 100
export const VAULT_PATH = "/mock-vault"
export const HIDDEN_PROPERTY_ID = "hidden_secret"
export const OTHER_PROPERTY_ID = "tail_notes"
/** A title long enough to overflow any list column at 640 px. */
export const LONG_TITLE =
  "A very long record title that keeps going and going so the list has to truncate it instead of growing"

/** Commands that run in the shell around the database and do not change what is measured. */
export const IGNORED_COMMANDS: readonly string[] = []

export interface DesktopSeed {
  summary: DatabaseSummary
  target: DatabaseSummary
  rows: DatabaseRow[]
  viewConfigs: Record<string, string>
}

const OPTION_STATUS = [
  { optionId: "todo", name: "To do", color: "#94a3b8", group: "notStarted" },
  { optionId: "doing", name: "In progress", color: "#3b82f6", group: "inProgress" },
  { optionId: "done", name: "Done", color: "#22c55e", group: "done" },
]

const prop = (
  propertyId: string,
  name: string,
  propertyType: string,
  config: object = {},
  options: DatabasePropertySummary["options"] = [],
): DatabasePropertySummary => ({
  propertyId,
  name,
  propertyType,
  configJson: JSON.stringify(config),
  options,
  yamlKey: null,
})

/** Builds the database: 11 properties (hidden values, inverse links, files), 120 rows. */
export function buildSeed(): DesktopSeed {
  const properties = [
    prop("status", "Status", "status", {}, OPTION_STATUS),
    prop("owner", "Owner", "text"),
    prop("priority", "Priority", "select", {}, [
      { optionId: "p1", name: "High", color: "#ef4444" },
      { optionId: "p2", name: "Medium", color: "#f59e0b" },
      { optionId: "p3", name: "Low", color: "#10b981" },
    ]),
    prop("estimate", "Estimate", "number"),
    prop("due", "Due date", "date"),
    prop("reviewed", "Reviewed", "checkbox"),
    prop("link", "Reference URL", "url"),
    prop("inverse_links", "Referenced by", "relation", {
      targetDatabaseId: TARGET_DB_ID,
      inversePropertyId: "fwd_links",
    }),
    prop("cover_files", "Gallery files", "files"),
    prop(HIDDEN_PROPERTY_ID, "Hidden secret", "text"),
    prop(OTHER_PROPERTY_ID, "Tail column", "text"),
  ]
  const views: DatabaseViewSummary[] = [
    { viewId: VIEW_IDS.table, title: "Table", layout: "table", revision: "v1", groupField: null },
    {
      viewId: VIEW_IDS.board,
      title: "Board",
      layout: "board",
      revision: "v1",
      groupField: { kind: "property", property_id: "status" },
    },
    {
      viewId: VIEW_IDS.gallery,
      title: "Gallery",
      layout: "gallery",
      revision: "v1",
      groupField: null,
    },
    {
      viewId: VIEW_IDS.galleryLanes,
      title: "Gallery lanes",
      layout: "gallery",
      revision: "v1",
      groupField: { kind: "property", property_id: "status" },
    },
    {
      viewId: VIEW_IDS.chart,
      title: "Chart",
      layout: "chart",
      revision: "v1",
      groupField: { kind: "property", property_id: "status" },
    },
    { viewId: VIEW_IDS.list, title: "List", layout: "list", revision: "v1", groupField: null },
  ]
  // The durable view document (`view-config.ts`): hidden fields, grouping, layout options.
  const hidden = {
    fields: [{ field: { kind: "property", propertyId: HIDDEN_PROPERTY_ID }, visible: false }],
  }
  const groupByStatus = { group: { field: { kind: "property", propertyId: "status" } } }
  const viewConfigs: Record<string, string> = {
    [VIEW_IDS.table]: JSON.stringify(hidden),
    [VIEW_IDS.board]: JSON.stringify({ ...hidden, ...groupByStatus }),
    [VIEW_IDS.gallery]: JSON.stringify({
      ...hidden,
      layoutConfig: { cardSize: "medium", coverVisible: true },
    }),
    [VIEW_IDS.galleryLanes]: JSON.stringify({
      ...hidden,
      ...groupByStatus,
      layoutConfig: { cardSize: "large", coverVisible: true },
    }),
    [VIEW_IDS.chart]: JSON.stringify(groupByStatus),
    [VIEW_IDS.list]: JSON.stringify(hidden),
  }
  const statusIds = ["todo", "doing", "done"]
  const priorityIds = ["p1", "p2", "p3"]
  const rows: DatabaseRow[] = Array.from({ length: ROW_COUNT }, (_, index) => {
    const n = index + 1
    const noteId = `row-${String(n).padStart(3, "0")}`
    const title = n === 1 ? LONG_TITLE : `Record ${String(n).padStart(3, "0")}`
    const values = {
      status: { type: "status", optionId: statusIds[index % 3] },
      owner: { type: "text", value: `Member ${n}` },
      priority: { type: "select", optionId: priorityIds[index % 3] },
      estimate: { type: "number", value: (index % 13) + 1 },
      due: { type: "date", start: `2026-12-${String((index % 28) + 1).padStart(2, "0")}` },
      reviewed: { type: "checkbox", value: index % 2 === 0 },
      link: { type: "url", value: `https://example.invalid/item/${n}` },
      inverse_links: {
        type: "relation",
        targets: [{ noteId: `target-${(index % 5) + 1}`, state: "resolved" }],
      },
      cover_files: {
        type: "files",
        items: [{ relativePath: `assets/${noteId}/cover.png`, name: "cover.png" }],
      },
      [HIDDEN_PROPERTY_ID]: { type: "text", value: `Secret value ${n}` },
      [OTHER_PROPERTY_ID]: { type: "text", value: `Tail cell ${n}` },
    }
    return {
      noteId,
      title,
      relativePath: `Wide DB/${title}.md`,
      parentNoteId: null,
      depth: 0,
      categoryPath: [],
      valuesJson: JSON.stringify(values),
      rowRevision: `rev-${n}`,
    }
  })
  const base = {
    icon: null,
    attachedNoteId: null,
    locked: false,
    templates: [],
    diagnostics: [],
  }
  return {
    summary: {
      ...base,
      databaseId: DB_ID,
      title: "Wide DB",
      manifestRevision: "manifest-1",
      properties,
      views,
    },
    target: {
      ...base,
      databaseId: TARGET_DB_ID,
      title: "Projects",
      manifestRevision: "manifest-target-1",
      properties: [],
      views: [],
    },
    rows,
    viewConfigs,
  }
}

declare global {
  interface Window {
    __ambyUnmocked: string[]
    __ambyQueryLog: Array<{ propertyIds: string[] | null; cursor: string | null; path: boolean }>
    /** Page cursors the mock refused because their projection changed. */
    __ambyStaleRefused: number
    /** When > 0, the next cursor query rejects with staleCursor and decrements this counter. */
    __ambyForceNextStaleCursor: number
    /** Projection sequence stamped into cursors and query results. */
    __ambyProjectionSeq: number
    /** Note IDs requested through `get_database_note_context`. */
    __ambyNoteContextLog: string[]
  }
}

/** Settings of a person who finished onboarding and reopens the last vault. */
const GLOBAL_FILES = {
  "settings.json": {
    schemaVersion: 1,
    prefs: {
      language: "ru",
      onboarding: { completed: true },
      whatsNew: { seenVersion: null },
      startup: { reopenLastVault: true },
    },
    themeLibrary: { version: 2, themes: [] },
  },
  "workspaces.json": {
    schemaVersion: 1,
    recent: [{ id: "mock-vault", name: "mock-vault", path: VAULT_PATH }],
    lastOpened: VAULT_PATH,
  },
}

/** Installs the shell before the app starts and opens the app. */
export async function openWideDatabase(
  page: Page,
  options: {
    /** An unfinished recovery holds the database. */
    heldByRecovery?: boolean
    contentWidth?: "normal" | "full"
    width?: number
    height?: number
  } = {},
) {
  await page.route(
    (url) => url.hostname !== "localhost",
    (route) => route.abort(),
  )
  await page.setViewportSize({ width: options.width ?? 1440, height: options.height ?? 800 })
  const seed = buildSeed()
  const session = {
    schemaVersion: 1,
    tabs: [{ fileId: DB_ID, title: "Wide DB" }],
    activeFileId: DB_ID,
    viewModes: {},
    contentWidths: options.contentWidth === "full" ? { [`database:${DB_ID}`]: "full" } : {},
    nestedNotesPlacements: {},
    locked: [],
    closedTreeIds: [],
  }
  await page.addInitScript(
    ({ seed, files, session, pageSize, vaultPath, databaseId, held }) => {
      type Handler = (args: Record<string, unknown>) => unknown
      const unmocked: string[] = []
      const queryLog: Window["__ambyQueryLog"] = []
      window.__ambyUnmocked = unmocked
      window.__ambyQueryLog = queryLog
      window.__ambyStaleRefused = 0
      window.__ambyForceNextStaleCursor = 0
      window.__ambyProjectionSeq = 1
      window.__ambyNoteContextLog = []

      const appData = new Map<string, string>(
        Object.entries(files).map(([name, body]) => [name, JSON.stringify(body)]),
      )
      const vaultMeta = new Map<string, string>([["session.json", JSON.stringify(session)]])
      const viewConfigs = { ...seed.viewConfigs }
      const shape = (
        ids: string[] | null,
        filter: unknown,
        sorts: unknown,
        manualOrder: unknown,
        search: string | null | undefined,
      ) =>
        JSON.stringify({
          seq: window.__ambyProjectionSeq,
          ids: ids === null ? "ALL" : [...new Set(ids)].sort(),
          filter: filter ?? null,
          sorts: sorts ?? [],
          manualOrder: manualOrder ?? [],
          search: search ?? "",
        })
      const parseValue = (raw: string | undefined) => {
        if (raw === undefined) return undefined
        try {
          return JSON.parse(raw)
        } catch {
          return raw
        }
      }
      const fieldValue = (
        row: DatabaseRow,
        field: { kind: string; field?: string; propertyId?: string; property_id?: string },
      ): unknown => {
        if (field.kind === "system") {
          if (field.field === "path") return row.relativePath
          if (field.field === "title") return row.title
          if (field.field === "noteId") return row.noteId
          return null
        }
        const propId = field.propertyId ?? field.property_id
        if (!propId) return null
        const values = JSON.parse(row.valuesJson) as Record<string, Record<string, unknown>>
        const cell = values[propId]
        if (!cell) return null
        if (cell.type === "status" || cell.type === "select") return cell.optionId ?? null
        if (
          cell.type === "text" ||
          cell.type === "url" ||
          cell.type === "number" ||
          cell.type === "checkbox"
        )
          return cell.value ?? null
        if (cell.type === "date") return cell.start ?? null
        return cell
      }
      const matchesFilter = (
        row: DatabaseRow,
        node: DatabaseQueryRequest["filter"] | undefined,
      ): boolean => {
        if (!node) return true
        if (node.kind === "group") {
          const op = node.operator.toLowerCase()
          if (op === "or") return node.children.some((child) => matchesFilter(row, child))
          if (op === "not") return !node.children.some((child) => matchesFilter(row, child))
          return node.children.every((child) => matchesFilter(row, child))
        }
        const actual = fieldValue(
          row,
          node.field as { kind: string; field?: string; propertyId?: string },
        )
        const expected = parseValue(node.value ?? undefined)
        if (node.operator === "equals" || node.operator === "is") return actual === expected
        if (node.operator === "notEquals" || node.operator === "isNot") return actual !== expected
        if (node.operator === "isEmpty")
          return actual === null || actual === undefined || actual === ""
        if (node.operator === "isNotEmpty")
          return actual !== null && actual !== undefined && actual !== ""
        if (node.operator === "contains")
          return String(actual ?? "")
            .toLowerCase()
            .includes(String(expected ?? "").toLowerCase())
        return true
      }
      const filterAndSearch = (
        rows: DatabaseRow[],
        filter: DatabaseQueryRequest["filter"] | undefined,
        search: string | null | undefined,
      ) => {
        const needle = (search ?? "").trim().toLowerCase()
        return rows.filter(
          (row) =>
            matchesFilter(row, filter) && (!needle || row.title.toLowerCase().includes(needle)),
        )
      }
      const sortRows = (
        rows: DatabaseRow[],
        sorts: DatabaseQueryRequest["sorts"],
        manualOrder: DatabaseQueryRequest["manualOrder"],
      ) => {
        const copy = [...rows]
        if (!sorts?.length && manualOrder?.length) {
          const rank = new Map(manualOrder.map((id, idx) => [id, idx]))
          copy.sort((a, b) => {
            const ra = rank.get(a.noteId) ?? Number.MAX_SAFE_INTEGER
            const rb = rank.get(b.noteId) ?? Number.MAX_SAFE_INTEGER
            return ra !== rb ? ra - rb : a.noteId.localeCompare(b.noteId)
          })
          return copy
        }
        if (sorts?.length) {
          copy.sort((a, b) => {
            for (const sort of sorts) {
              const va = fieldValue(
                a,
                sort.field as { kind: string; field?: string; propertyId?: string },
              )
              const vb = fieldValue(
                b,
                sort.field as { kind: string; field?: string; propertyId?: string },
              )
              if (va === vb) continue
              if (va === null || va === undefined) return sort.nulls === "first" ? -1 : 1
              if (vb === null || vb === undefined) return sort.nulls === "first" ? 1 : -1
              const cmp = String(va).localeCompare(String(vb))
              return sort.direction === "desc" ? -cmp : cmp
            }
            return 0
          })
        }
        return copy
      }
      const hasPathFilter = (node: DatabaseQueryRequest["filter"] | undefined): boolean => {
        if (!node) return false
        if (node.kind === "condition")
          return node.field.kind === "system" && node.field.field === "path"
        return node.children.some(hasPathFilter)
      }
      const MOCK_COVER_DATA_URL =
        "data:image/svg+xml;utf8," +
        encodeURIComponent(
          '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#2563eb"/><circle cx="240" cy="60" r="32" fill="#93c5fd"/><path d="M0 150 L100 90 L190 135 L260 80 L320 120 L320 180 L0 180 Z" fill="#1e3a8a"/></svg>',
        )
      const fail = (error: DatabaseError): never => {
        throw error
      }

      const handlers: Record<string, Handler> = {
        // tauri-plugin-app: the package kind asked by the updater (a macOS .app bundle).
        "plugin:app|bundle_type": (): string => "app",
        // The automatic update check of a release build: no update is available.
        check_app_update: (): AppUpdateInfo | null => null,
        app_release_version: (): string => "0.1.11",
        dev_updates_launch_enabled: (): boolean => false,
        take_cli_open: (): null => null,
        read_app_data: (a): string | null => appData.get(a.rel as string) ?? null,
        write_app_data: (a): null => {
          appData.set(a.rel as string, a.contents as string)
          return null
        },
        compare_write_app_data: (a): boolean => {
          if ((appData.get(a.rel as string) ?? null) !== a.expected) return false
          appData.set(a.rel as string, a.contents as string)
          return true
        },
        read_vault_meta: (a): string | null => vaultMeta.get(a.rel as string) ?? null,
        write_vault_meta: (a): null => {
          vaultMeta.set(a.rel as string, a.contents as string)
          return null
        },
        compare_write_workspace_config: (a): boolean => {
          if ((vaultMeta.get("workspace.json") ?? null) !== a.expected) return false
          vaultMeta.set("workspace.json", a.contents as string)
          return true
        },
        inspect_id_migrations: () => [],
        sync_app_icon_theme: () => ({
          active: "default",
          appearance: "dark",
          effectiveTone: "dark",
          hasCustom: false,
          customPreviewDataUrl: null,
          persistence: "skippedIsolated",
        }),
        load_vault: (): LoadVaultResult => ({
          generation: 1,
          vaultPath,
          tree: [
            {
              id: databaseId,
              path: databaseId,
              name: "Wide DB",
              type: "database",
              icon: "database",
            },
          ],
          sync: { inserted: 0, updated: 0, deleted: 0, warnings: [] },
        }),
        get_database_module_state: (): DatabaseModuleState => ({
          enabled: true,
          vaultGeneration: 1,
          projection: { epoch: "ep-1", seq: 1 },
        }),
        list_databases: (): DatabaseSummary[] => [seed.summary, seed.target],
        get_database_history_status: (): DatabaseHistoryStatus => ({
          databaseId: seed.summary.databaseId,
          canUndo: false,
          canRedo: false,
        }),
        get_database_view: (a): DatabaseViewDocument => {
          const req = a.request as DatabaseViewRequest
          const found = seed.summary.views.find((v) => v.viewId === req.viewId)
          if (!found)
            return fail({
              kind: "failed",
              code: "getDatabaseView",
              reason: "not_found",
              message: "no view",
            })
          return {
            databaseId: req.databaseId,
            viewId: found.viewId,
            title: found.title,
            layout: found.layout,
            revision: found.revision,
            configJson: viewConfigs[found.viewId] ?? "{}",
          }
        },
        update_database_view_config: (a): DatabaseViewMutationResult => {
          const req = a.request as UpdateDatabaseViewConfigRequest
          viewConfigs[req.viewId] = req.configJson
          return {
            databaseId: req.databaseId,
            viewId: req.viewId,
            viewRevision: "v1",
            manifestRevision: "manifest-1",
            warnings: [],
          }
        },
        resolve_record_references: (a): ResolvedRecordReferences => ({
          references: (a.request as { noteIds: string[] }).noteIds.map((noteId) => ({
            noteId,
            state: "ok",
            title: `Linked ${noteId}`,
            path: `Projects/${noteId}.md`,
          })),
        }),
        resolve_database_asset_paths: (a): ResolvedDatabaseAssetPaths => ({
          paths: (a.request as { relativePaths: string[] }).relativePaths.map((p) =>
            p.endsWith(".png") ? MOCK_COVER_DATA_URL : null,
          ),
        }),
        aggregate_database: (a): DatabaseAggregateResult => {
          const req = (a.request ?? {}) as {
            filter?: DatabaseQueryRequest["filter"]
            search?: string
          }
          const matching = filterAndSearch(seed.rows, req.filter, req.search)
          return {
            databaseId: seed.summary.databaseId,
            groups: ["todo", "doing", "done"].map((key) => ({
              key,
              label: key,
              count: matching.filter((r) => JSON.parse(r.valuesJson).status.optionId === key)
                .length,
              value: null,
            })),
            totalCount: matching.length,
            warnings: [],
          }
        },
        query_database: (a): DatabaseQueryResult => {
          const req = a.request as DatabaseQueryRequest
          const ids = req.propertyIds ?? null
          const byPath = hasPathFilter(req.filter)
          queryLog.push({ propertyIds: ids, cursor: req.page.cursor ?? null, path: byPath })
          const matching = sortRows(
            filterAndSearch(seed.rows, req.filter, req.search),
            req.sorts,
            req.manualOrder,
          )
          const current = shape(ids, req.filter, req.sorts, req.manualOrder, req.search)
          let offset = 0
          if (req.page.cursor) {
            if (window.__ambyForceNextStaleCursor > 0) {
              window.__ambyForceNextStaleCursor -= 1
              window.__ambyStaleRefused += 1
              fail({
                kind: "failed",
                code: "staleCursor",
                reason: "stale_cursor",
                message: "the cursor belongs to another projection",
              })
            }
            const sep = req.page.cursor.lastIndexOf("|")
            const cursorShape = sep >= 0 ? req.page.cursor.slice(0, sep) : ""
            const rawOffset = sep >= 0 ? req.page.cursor.slice(sep + 1) : "0"
            if (cursorShape !== current) {
              window.__ambyStaleRefused += 1
              fail({
                kind: "failed",
                code: "staleCursor",
                reason: "stale_cursor",
                message: "the cursor belongs to another projection",
              })
            }
            offset = Number(rawOffset)
          }
          const page = matching.slice(offset, offset + (req.page.limit || pageSize))
          const next = offset + page.length
          return {
            database: seed.summary,
            projection: { epoch: "ep-1", seq: window.__ambyProjectionSeq },
            rows: page.map((r) => {
              if (ids === null) return r
              const all = JSON.parse(r.valuesJson) as Record<string, unknown>
              const some = Object.fromEntries(
                Object.entries(all).filter(([id]) => ids.includes(id)),
              )
              return { ...r, valuesJson: JSON.stringify(some) }
            }),
            nextCursor: next < matching.length ? `${current}|${next}` : null,
            diagnostics: [],
            totalCount: matching.length,
          }
        },
        get_database_note_context: (a): DatabaseNoteContext | null => {
          window.__ambyNoteContextLog.push(String(a.noteId))
          const row = seed.rows.find((r) => r.noteId === a.noteId)
          if (!row) return null
          return {
            vaultGeneration: 1,
            databaseId: seed.summary.databaseId,
            databaseTitle: seed.summary.title,
            databaseIcon: null,
            manifestRevision: seed.summary.manifestRevision,
            locked: false,
            properties: seed.summary.properties,
            row,
          }
        },
        sync_vault_status: (): VaultSyncStatus => ({
          enabled: false,
          linked: false,
          resumable: false,
          spaceId: null,
          spaceName: null,
          phase: "off",
          lastSyncMs: null,
          nextTrySecs: null,
          errorCode: null,
          stop: null,
          outgoingPaused: false,
          needsUpdate: false,
          conflicts: [],
          unsynced: [],
          itemErrors: 0,
          last: null,
        }),
        read_file: (a): string => {
          const path = String(a.path)
          const row = seed.rows.find((r) => path.endsWith(r.relativePath) || r.noteId === path)
          return `# ${row?.title ?? "Note"}\n\nNote body.\n`
        },
        get_link_graph: (): LinkGraph => ({ nodes: [], edges: [] }),
        write_vault_session: (a): null => {
          vaultMeta.set("session.json", a.contents as string)
          return null
        },
        sync_status: (): SyncStatus => ({
          connected: false,
          keysMissing: false,
          pending: false,
          serverUrl: null,
          host: null,
          username: null,
          deviceId: null,
          allowHttp: false,
        }),
        note_layers: (): NoteLayers => ({
          canvas: false,
          sketch: false,
          database: true,
          note: false,
        }),
        open_vault_properties: (): OpenPropertiesView => ({
          state: "alreadyGroups",
          reason: null,
          migrationId: null,
          diverged: [],
        }),
        property_storage_status: (): PropertyStorageStatus => ({
          mode: "legacy",
          oldVersionWarning: null,
        }),
        start_vault_watcher: (): null => null,
        database_layout_status: (): LayoutStatus => ({ pendingDatabases: 0 }),
        configure_debug: (): DebugBackendStatus => ({
          config: { enabled: false, logLevel: "info", logToFile: false },
          sessionId: "e2e",
          buffered: 0,
          dropped: 0,
          pending: 0,
          fileBytes: 0,
          fileError: null,
          watcherRunning: false,
          indexReady: true,
          vaultOpen: true,
        }),
        get_debug_status: (): DebugBackendStatus => ({
          config: { enabled: false, logLevel: "info", logToFile: false },
          sessionId: "e2e",
          buffered: 0,
          dropped: 0,
          pending: 0,
          fileBytes: 0,
          fileError: null,
          watcherRunning: false,
          indexReady: true,
          vaultOpen: true,
        }),
        append_debug_events: (): DebugEvent[] => [],
        get_debug_events: (): DebugEvent[] => [],
        load_icons_favorites: (): { icons: object; favorites: string[] } => ({
          icons: {},
          favorites: [],
        }),
        scan_database_layout_upgrade: (): { candidates: never[] } => ({ candidates: [] }),
        list_recovery_issues: () =>
          held
            ? [
                {
                  id: "j",
                  kind: "blocking",
                  operation: "relationValue",
                  unreadable: false,
                  databases: [],
                  databaseIds: [databaseId],
                  allDatabases: false,
                  location: ".amby/recovery/database_relations/op.json",
                  savedAtMs: null,
                },
              ]
            : [],
      }

      let callbackId = 1
      // Listeners are registered and dropped, never called: no native event ever fires here.
      ;(
        window as unknown as { __TAURI_EVENT_PLUGIN_INTERNALS__: unknown }
      ).__TAURI_EVENT_PLUGIN_INTERNALS__ = {
        unregisterListener: () => {},
      }
      ;(window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
        transformCallback: () => callbackId++,
        unregisterCallback: () => {},
        convertFileSrc: (path: string) => path,
        invoke: async (cmd: string, args: Record<string, unknown> = {}) => {
          if (cmd.startsWith("plugin:event|")) return callbackId++
          if (cmd.startsWith("plugin:window|")) return null
          const handler = cmd === "load_active_vault" ? handlers.load_vault : handlers[cmd]
          if (!handler) {
            unmocked.push(cmd)
            throw `unmocked command: ${cmd}`
          }
          return handler(args)
        },
      }
    },
    {
      seed,
      files: GLOBAL_FILES,
      session,
      pageSize: PAGE_SIZE,
      vaultPath: VAULT_PATH,
      databaseId: DB_ID,
      held: Boolean(options.heldByRecovery),
    },
  )
  await page.goto("/")
}
