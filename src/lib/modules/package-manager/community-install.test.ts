import { beforeEach, describe, expect, it, vi } from "vitest"
import { existsSync, readFileSync } from "node:fs"
import { en } from "@/locales/en"
import { COMMUNITY_PERMISSIONS } from "../types"

const mocks = vi.hoisted(() => ({ github: vi.fn(), file: vi.fn(), confirm: vi.fn() }))
vi.mock("@/lib/storage", () => ({ isTauri: () => true }))
vi.mock("@/lib/storage/plugin-port", () => ({
  installCommunityPluginFromGithub: mocks.github,
  installCommunityPluginFile: mocks.file,
}))
vi.mock("@/lib/confirm", () => ({ confirm: mocks.confirm }))
vi.mock("../global-registry", () => ({ updateGlobalModulesRegistry: vi.fn() }))
vi.mock("../host/module-host", () => ({
  moduleHost: {
    quarantine: { releaseFromQuarantine: vi.fn() },
    refreshInstalledModule: vi.fn(),
  },
}))

import { installCommunityPluginFile, installCommunityPluginFromGithub } from "./community-install"

const refused = {
  status: "error",
  error: {
    code: "PERMISSIONS_NOT_APPROVED",
    detail: "",
    permissions: ["ai.chat"],
    pluginName: "Hello",
  },
}
const installed = {
  status: "ok",
  data: { moduleId: "dev.hello", version: "1.0.0", trust: "community", source: "zip" },
}

beforeEach(() => {
  vi.resetAllMocks()
})

describe("consent to the permissions of a third-party plugin", () => {
  it("names the missing permissions and installs with exactly those after consent", async () => {
    mocks.file.mockResolvedValueOnce(refused).mockResolvedValueOnce(installed)
    mocks.confirm.mockResolvedValue(true)
    expect((await installCommunityPluginFile("/p.zip")).ok).toBe(true)
    expect(mocks.confirm.mock.calls[0][0].details).toHaveLength(1)
    expect(mocks.file.mock.calls).toEqual([
      ["/p.zip", []],
      ["/p.zip", ["ai.chat"]],
    ])
  })

  it("installs nothing when the person refuses", async () => {
    mocks.github.mockResolvedValue(refused)
    mocks.confirm.mockResolvedValue(false)
    const outcome = await installCommunityPluginFromGithub("a/b", "1.0.0")
    expect(outcome).toMatchObject({ ok: false, errorCode: "PERMISSIONS_NOT_APPROVED" })
    expect(mocks.github).toHaveBeenCalledTimes(1)
  })

  it("never asks during an automatic update", async () => {
    mocks.github.mockResolvedValue(refused)
    const outcome = await installCommunityPluginFromGithub("a/b", "1.1.0", "dev.hello", true)
    expect(outcome).toMatchObject({ ok: false, errorCode: "PERMISSIONS_NOT_APPROVED" })
    expect(mocks.confirm).not.toHaveBeenCalled()
  })

  it("has the same list as Rust and a text for every permission", () => {
    const path = "src-tauri/src/package_manager/permissions.rs"
    expect(existsSync(path)).toBe(true)
    const list = /COMMUNITY_PERMISSIONS[^=]*= \[([^\]]*)\]/.exec(readFileSync(path, "utf8"))?.[1]
    expect(list?.match(/[a-z.]+/g)).toEqual([...COMMUNITY_PERMISSIONS])
    expect(Object.keys(en.pluginPermissions).sort()).toEqual(
      COMMUNITY_PERMISSIONS.map((id) => id.replace(".", "_")).sort(),
    )
  })
})
