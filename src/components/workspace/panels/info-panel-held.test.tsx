// @vitest-environment happy-dom
// A page of a held database says in the info panel why its fields are inactive, once.
import { cleanup, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import i18n from "@/lib/i18n"
import * as storage from "@/lib/storage"
import type { DocumentProperties } from "../panel-registry"
import { useVaultStore } from "../use-vault-store"
import { useDatabaseStore } from "../database/database-store"
import { resetRecoveryHold } from "../database/recovery-hold"
import { InfoPanel } from "./info-panel"

const DB = "01J00000000000000000000010"
const properties: DocumentProperties = {
  kind: "document",
  type: "Markdown",
  backlinks: 0,
  created: "2026-09-14",
  modified: "2026-09-14",
  id: "n1",
  frontmatter: { hasFrontmatter: false, customProperties: [], properties: [] },
}
const context = {
  databaseId: DB,
  vaultGeneration: 1,
  manifestRevision: "m",
  locked: false,
  properties: [
    { propertyId: "p1", name: "Notes", propertyType: "text", configJson: "{}", options: [] },
  ],
  row: { noteId: "n1", title: "Row", valuesJson: "{}", rowRevision: "r" },
} as unknown as storage.DatabaseNoteContext

beforeEach(async () => {
  await i18n.changeLanguage("en")
  resetRecoveryHold()
  useVaultStore.setState({ vault: "/v" })
  useDatabaseStore.getState().reset(1)
  vi.spyOn(storage, "getDatabaseNoteContext").mockResolvedValue(context)
  vi.spyOn(storage, "listDatabases").mockResolvedValue([])
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  useDatabaseStore.getState().reset(null)
  useVaultStore.setState({ vault: null })
})

const panel = () =>
  render(
    <InfoPanel
      treeItems={[]}
      selectedId="n1"
      vault="/v"
      onSelect={() => {}}
      onOpenVault={() => {}}
      properties={properties}
    />,
  )

describe("the info panel of a page in a held database", () => {
  it("shows the reason, once", async () => {
    vi.spyOn(storage, "listRecoveryIssues").mockResolvedValue([
      {
        id: "j",
        kind: "blocking",
        operation: "relationValue",
        unreadable: false,
        databases: [],
        databaseIds: [DB],
        allDatabases: false,
        location: "x",
        savedAtMs: null,
      },
    ])
    panel()
    await waitFor(() => expect(screen.queryAllByTestId("database-recovery-hold")).toHaveLength(1))
  })

  it("says nothing when the database is free", async () => {
    const list = vi.spyOn(storage, "listRecoveryIssues").mockResolvedValue([])
    panel()
    await waitFor(() => expect(list).toHaveBeenCalled())
    expect(screen.queryByTestId("database-recovery-hold")).toBeNull()
  })
})
