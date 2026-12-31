// @vitest-environment happy-dom
// The "⋯" menu of a page held by an unfinished recovery offers nothing the core would only refuse.
import { cleanup, renderHook } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import "@/lib/i18n"
import { useDocumentMenuGroups, type DocumentMenuArgs } from "./document-menu"

afterEach(cleanup)

const args: DocumentMenuArgs = {
  hasDocument: true,
  activeLayer: "database",
  databasesEnabled: true,
  linkedLayers: { note: true, canvas: true, sketch: false, database: true },
  docId: "db",
  docPath: "/v/Tasks",
  isLocked: true,
  viewMode: "live",
  onViewModeChange: vi.fn(),
  contentWidth: "normal",
  onContentWidthChange: vi.fn(),
  nestedNotes: [],
  nestedNotesPlacement: "top",
  onRequestAttachLayer: vi.fn(),
  onToggleFavorite: vi.fn(),
  onOpenInNewTab: vi.fn(),
  onRequestMove: vi.fn(),
  onRequestMerge: vi.fn(),
  onCopyPath: vi.fn(),
  onExportCsv: vi.fn(),
  onExportSqlite: vi.fn(),
  onShowInExplorer: vi.fn(),
  onRequestRename: vi.fn(),
  onDeleteFile: vi.fn(),
}
const ids = (over: Partial<DocumentMenuArgs>) =>
  renderHook(() => useDocumentMenuGroups({ ...args, ...over }))
    .result.current.flat()
    .map((item) => item.id)

const REFUSED = ["move", "merge", "rename", "archive", "delete", "add-layer", "remove-layer"]
const KEPT = ["favorite", "open-in-new-tab", "copy-path", "export", "show-in-explorer"]

describe("the page menu of a held database", () => {
  it("leaves out what would only be refused, and keeps opening, copying and exporting", () => {
    const shown = ids({ recoveryHeld: true })
    expect(shown.filter((id) => REFUSED.includes(id))).toEqual([])
    expect(shown).toEqual(expect.arrayContaining(KEPT))
  })

  it("has all of it otherwise", () => {
    expect(ids({})).toEqual(expect.arrayContaining([...REFUSED, ...KEPT]))
  })
})
