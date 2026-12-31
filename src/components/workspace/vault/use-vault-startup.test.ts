// @vitest-environment happy-dom
import { cleanup, renderHook, waitFor } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { androidVaultAccess } from "@/lib/storage"
import { useVaultStore } from "../use-vault-store"
import { useVaultStartup } from "./use-vault-startup"

const saved = vi.hoisted(() => ({ id: "one", name: "Notes", path: "" }))
vi.mock("@/lib/platform", () => ({ isAndroidShell: () => true }))
vi.mock("@/lib/storage", () => ({ androidVaultAccess: vi.fn() }))
vi.mock("../use-settings-store", () => ({
  useSettingsStore: {
    getState: () => ({ hydrate: async () => {}, prefs: { startup: { reopenLastVault: true } } }),
  },
}))
vi.mock("../app-config", () => ({
  WORKSPACES_SCHEMA_VERSION: 1,
  loadWorkspaces: async () => ({ recent: [saved], lastOpened: saved.path }),
  saveWorkspaces: vi.fn(),
}))

afterEach(() => {
  cleanup()
  useVaultStore.setState(useVaultStore.getInitialState())
  vi.clearAllMocks()
})

it.each([
  { path: "/storage/emulated/0/Documents/Notes", access: false, opens: false },
  { path: "/storage/AAAA-BBBB/Notes", access: true, opens: true },
  { path: "/data/user/0/app/no_backup/Amby/vaults/Amby", access: false, opens: true },
])("silently checks Android startup access for $path", async ({ path, access, opens }) => {
  saved.path = path
  vi.mocked(androidVaultAccess).mockResolvedValue(access)
  const loadVault = vi.fn(async () => {})
  renderHook(() =>
    useVaultStartup({
      desktop: true,
      windowLabel: "main",
      ownsPersistence: true,
      vault: null,
      loadVault,
    }),
  )
  await waitFor(() => expect(useVaultStore.getState().startupResolved).toBe(true))
  expect(useVaultStore.getState().vaults).toEqual([saved])
  if (path.startsWith("/storage/"))
    expect(vi.mocked(androidVaultAccess).mock.calls).toEqual([[false]])
  else expect(androidVaultAccess).not.toHaveBeenCalled()
  if (opens) expect(loadVault).toHaveBeenCalledWith(path)
  else expect(loadVault).not.toHaveBeenCalled()
})
