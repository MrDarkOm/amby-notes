import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import i18n from "@/lib/i18n"
import * as storage from "@/lib/storage"
import { useDatabaseStore } from "../database/database-store"
import { useAppNoticesStore } from "../notices/use-app-notices-store"
import { parseCsv } from "../database/editing/csv"
import { exportDatabaseCsv, exportDatabaseSqlite } from "./layer-export"

const DB_ID = "01J00000000000000000001000"
const NOTICE_ID = "database-export:" + DB_ID
const ALICE = "01J0000000000000000000A11C"
const GONE = "01J0000000000000000000G0NE"

const OPTIONS = [
  { optionId: "o1", name: "Alpha", color: "" },
  { optionId: "o2", name: "Beta", color: "" },
  { optionId: "o3", name: 'Gamma, "Inc"', color: "" },
]

function property(
  propertyId: string,
  propertyType: string,
  name = propertyId,
  config: Record<string, unknown> = {},
): storage.DatabasePropertySummary {
  return {
    propertyId,
    name,
    propertyType,
    configJson: JSON.stringify(config),
    options: OPTIONS,
    yamlKey: null,
  }
}

interface Setup {
  properties: storage.DatabasePropertySummary[]
  values: Record<string, unknown>
  diagnostics?: storage.DatabaseDiagnostic[]
}

function setup({ properties, values, diagnostics = [] }: Setup): void {
  const database: storage.DatabaseSummary = {
    databaseId: DB_ID,
    title: "Types",
    icon: null,
    attachedNoteId: null,
    manifestRevision: "m1",
    locked: false,
    properties,
    views: [],
    templates: [],
    diagnostics: [],
  }
  const row: storage.DatabaseRow = {
    noteId: "row-1",
    title: "Row",
    relativePath: "Base/Row.md",
    parentNoteId: null,
    depth: 0,
    categoryPath: [],
    valuesJson: JSON.stringify(values),
    rowRevision: "r1",
  }
  const projection = { epoch: "e", seq: 1 }
  useDatabaseStore.getState().setCatalog([database])
  useDatabaseStore.getState().setHost({
    key: `tab:default:${DB_ID}:v1:q`,
    kind: "tab",
    databaseId: DB_ID,
    viewId: "v1",
    status: "ready",
    loadedInvalidationSeq: 1,
    projectedQuery: {
      expectedGeneration: 1,
      databaseId: DB_ID,
      source: { kind: "inline", spec: { sorts: [] } },
      page: { limit: 100 },
    },
    rows: [row],
    projection,
    diagnostics,
    error: null,
    nextCursor: null,
    totalCount: 1,
  })
  vi.spyOn(storage, "queryDatabase").mockResolvedValue({
    database,
    projection,
    rows: [row],
    nextCursor: null,
    diagnostics,
    totalCount: 1,
  })
}

type Format = "csv" | "sqlite"

async function run(format: Format): Promise<string | undefined> {
  const save = vi.spyOn(storage, "exportTextFile").mockResolvedValue(null)
  if (format === "csv") await exportDatabaseCsv(DB_ID)
  else await exportDatabaseSqlite(DB_ID)
  return save.mock.calls[0]?.[0]
}

/** The cells of the only row, without the title. */
function cellsOf(format: Format, file: string): string[] {
  if (format === "csv") return parseCsv(file)[1]!.slice(1)
  const list = file.slice(file.indexOf("VALUES (") + 8, file.indexOf(");\nCOMMIT"))
  return [...list.matchAll(/'((?:[^']|'')*)'/g)].map((m) => m[1]!.replace(/''/g, "'")).slice(1)
}

const single = (type: string, value: unknown, config?: Record<string, unknown>): Setup => ({
  properties: [property("p", type, "P", config)],
  values: value === undefined ? {} : { p: value },
})

const date = (start: string, end: string | null = null, timeZone: string | null = null) => ({
  type: "date",
  start,
  end,
  timeZone,
})

const file = (name: string, relativePath: string) => ({
  assetId: "a",
  kind: "asset",
  name,
  relativePath,
  mimeType: "image/png",
  sizeBytes: 1,
})

const CASES: [string, Setup, string][] = [
  ["text", single("text", { type: "text", value: "hello" }), "hello"],
  ["text like a formula", single("text", { type: "text", value: "=1+1" }), "=1+1"],
  ["number", single("number", { type: "number", decimal: "5.50" }), "5.50"],
  ["url", single("url", { type: "url", value: "https://x.y" }), "https://x.y"],
  ["checked checkbox", single("checkbox", { type: "checkbox", checked: true }), "true"],
  ["unchecked checkbox", single("checkbox", { type: "checkbox", checked: false }), "false"],
  ["never set checkbox", single("checkbox", undefined), ""],
  ["select", single("select", { type: "select", optionId: "o1" }), "Alpha"],
  ["status", single("status", { type: "status", optionId: "o2" }), "Beta"],
  [
    "deleted option kept by name",
    single("select", { type: "select", optionId: "Old name" }),
    "Old name",
  ],
  ["deleted option kept by ID", single("status", { type: "status", optionId: GONE }), GONE],
  [
    "multi-select in stored order",
    single("multiSelect", { type: "multiSelect", optionIds: ["o2", "o3", "o1"] }),
    'Beta, "Gamma, ""Inc""", Alpha',
  ],
  ["single date", single("date", date("2026-01-01")), "2026-01-01"],
  ["date range", single("date", date("2026-01-01", "2026-01-05")), "2026-01-01/2026-01-05"],
  [
    "date with time and zone",
    single("date", date("2026-01-01T10:00:00+01:00", "2026-01-01T12:00:00+01:00", "Europe/Paris")),
    "2026-01-01T10:00:00+01:00/2026-01-01T12:00:00+01:00 [Europe/Paris]",
  ],
  [
    "files as vault paths",
    single("files", {
      type: "files",
      items: [file("c.png", "assets/c.png"), file("a, b.png", "assets/a, b.png")],
    }),
    'Base/assets/c.png, "Base/assets/a, b.png"',
  ],
  [
    "file with a path outside the vault",
    single("files", { type: "files", items: [file("c.png", "/Users/me/c.png")] }),
    "c.png",
  ],
  [
    "relation as vault paths",
    single("relation", { type: "relation", targetNoteIds: [ALICE, GONE, "Typed by hand"] }),
    `People/Alice.md, ${GONE}, Typed by hand`,
  ],
  [
    "formula number",
    single("formula", { type: "number", decimal: "12" }, { format: "percent" }),
    "12%",
  ],
  ["formula text", single("formula", { type: "text", value: "yes" }), "yes"],
  ["formula checkbox", single("formula", { type: "checkbox", checked: false }), "–"],
  [
    "rollup",
    single("rollup", { type: "number", decimal: "50.0" }, { aggregation: "percentChecked" }),
    "50%",
  ],
  ["rollup date", single("rollup", date("2026-01-01")), "Jan 1, 2026"],
  ["rollup with no data", single("rollup", { type: "null" }), ""],
  ["value of another shape", single("text", { type: "opaque", x: 1 }), '{"type":"opaque","x":1}'],
  ["value that is not an object", single("select", "bare"), "bare"],
]

beforeEach(async () => {
  await i18n.changeLanguage("en")
  useDatabaseStore.getState().reset(1)
  useAppNoticesStore.getState().dismiss(NOTICE_ID)
  vi.spyOn(storage, "getDatabaseAgentGuide").mockResolvedValue({
    databaseId: DB_ID,
    name: "Types",
    path: "Base",
    text: "",
  })
  vi.spyOn(storage, "resolveRecordReferences").mockImplementation(async ({ noteIds }) => ({
    references: noteIds.map((noteId) =>
      noteId === ALICE
        ? { noteId, state: "ok", title: "Alice", path: "People/Alice.md" }
        : { noteId, state: "missing", title: null, path: null },
    ),
  }))
})

afterEach(() => {
  vi.restoreAllMocks()
  useDatabaseStore.getState().reset(null)
})

describe.each<Format>(["csv", "sqlite"])("%s export values", (format) => {
  it.each(CASES)("writes %s", async (_name, data, expected) => {
    setup(data)
    const output = await run(format)
    expect(output).toBeDefined()
    expect(cellsOf(format, output!)).toEqual([expected])
  })

  it.each(["formula", "rollup"])("writes #ERROR for a failed %s", async (type) => {
    setup({
      properties: [property("p", type), property("t", "text")],
      values: { t: { type: "text", value: "kept" } },
      diagnostics: [{ code: `${type}Error`, severity: "error", path: DB_ID, message: "x" }],
    })
    const output = await run(format)
    expect(output).toBeDefined()
    expect(cellsOf(format, output!)).toEqual(["#ERROR", "kept"])
  })

  it("writes note IDs when related records cannot be read", async () => {
    setup(single("relation", { type: "relation", targetNoteIds: [ALICE, GONE] }))
    vi.mocked(storage.resolveRecordReferences).mockRejectedValue(new Error("nope"))
    const output = await run(format)
    expect(output).toBeDefined()
    expect(cellsOf(format, output!)).toEqual([`${ALICE}, ${GONE}`])
  })

  it("refuses when the vault changes while names are read", async () => {
    setup(single("relation", { type: "relation", targetNoteIds: [ALICE] }))
    vi.mocked(storage.resolveRecordReferences).mockImplementation(async () => {
      useDatabaseStore.getState().reset(2)
      return { references: [] }
    })
    expect(await run(format)).toBeUndefined()
  })
})

describe("sqlite column names", () => {
  it("stay distinct from the built-in title and from each other", async () => {
    setup({
      properties: [
        property("a", "text", "Title"),
        property("b", "text", "Note"),
        property("c", "text", "note"),
        property("d", "text", "Title (2)"),
      ],
      values: {},
    })
    const sql = (await run("sqlite"))!
    const names = '"Title (2)", "Note", "note (2)", "Title (2) (2)"'
    expect(sql).toContain(
      '(title TEXT, "Title (2)" TEXT, "Note" TEXT, "note (2)" TEXT, "Title (2) (2)" TEXT);',
    )
    expect(sql).toContain(`(title, ${names}) VALUES`)
  })
})
