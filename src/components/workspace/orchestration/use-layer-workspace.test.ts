// @vitest-environment happy-dom
import { act, cleanup, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { discardRecoveryDraft, scheduleRecoveryDraft } from "@/lib/recovery-drafts"
import { useLayerWorkspace, type LayerWorkspaceConfig } from "./use-layer-workspace"

vi.mock("@/lib/recovery-drafts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/recovery-drafts")>()),
  discardRecoveryDraft: vi.fn(async () => {}),
  migrateLegacyRecoveryDrafts: vi.fn(async () => {}),
  scheduleRecoveryDraft: vi.fn(),
}))

vi.mock("@/lib/storage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/storage")>()),
  readFile: vi.fn(async () => "{}"),
  writeFileCas: vi.fn(async () => ({ revision: "r2" })),
  writeFile: vi.fn(async () => undefined),
  getFileRevision: vi.fn(async () => "r1"),
  statFile: vi.fn(async () => ({ mtime: 1, size: 2 })),
}))

const CONFIG: LayerWorkspaceConfig = {
  kind: "canvas",
  validate: (json) => {
    JSON.parse(json)
    return json
  },
  emptyJson: () => "{}",
  migrateLegacyDrafts: false,
}

beforeEach(() => {
  vi.mocked(discardRecoveryDraft).mockReset()
  vi.mocked(scheduleRecoveryDraft).mockReset()
})

afterEach(() => {
  cleanup()
})

it("discards the recovery draft under the latest recoveryScope when backendGeneration changed without autosave generation changing", async () => {
  const initialScope = { vault: "/v", generation: 1 }
  const updatedScope = { vault: "/v", generation: 2 }

  const { result, rerender } = renderHook(
    ({ generation, recoveryScope }) => useLayerWorkspace(CONFIG, generation, recoveryScope),
    { initialProps: { generation: 10, recoveryScope: initialScope } },
  )

  rerender({ generation: 10, recoveryScope: updatedScope })

  vi.spyOn(result.current.fileRevisions, "save").mockResolvedValue(undefined)

  await act(async () => {
    result.current.handleSave("/v/board.canvas", '{"nodes":[]}')
    await result.current.autosave.flushAll()
  })

  expect(scheduleRecoveryDraft).toHaveBeenCalledWith(
    "/v/board.canvas",
    '{"nodes":[]}',
    "canvas",
    "/v/board.canvas",
    updatedScope,
  )
  expect(discardRecoveryDraft).toHaveBeenCalledWith("/v/board.canvas", updatedScope)
})
