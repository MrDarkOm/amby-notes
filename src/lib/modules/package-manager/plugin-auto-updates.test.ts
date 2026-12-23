import { describe, expect, it, vi } from "vitest"
import { runAutomaticPluginUpdates } from "./plugin-auto-updates"
import type { PluginUpdate } from "./plugin-updates"

const installs = vi.hoisted(() => ({
  official: vi.fn(),
  community: vi.fn(),
}))

vi.mock("./install-plugin-package", () => ({ installPluginPackage: installs.official }))
vi.mock("./community-install", () => ({ installCommunityPluginFromGithub: installs.community }))

const official = {
  kind: "official",
  id: "amby.creative",
  version: "2.0.0",
  resolved: {
    entry: {
      id: "amby.creative",
      name: "Creative Studio",
      author: "Amby",
      description: "",
      repo: "amby/creative",
    },
    compatibleVersion: {
      version: "2.0.0",
      minAppVersion: "0.1.10",
      source: "manifest",
    },
    latestManifest: null,
    downloadUrl: null,
    offline: false,
  },
} satisfies PluginUpdate
const community = {
  kind: "community",
  id: "alice.kanban",
  repo: "alice/kanban",
  version: "2.0.0",
} as const
const development = { ...community, id: "dev.checkout" }

function setup(pluginAutoUpdate = true, thirdPartyPluginsEnabled = true) {
  return {
    getPreferences: () => ({ pluginAutoUpdate, thirdPartyPluginsEnabled }),
    check: vi.fn().mockResolvedValue([official, community, development]),
    apply: vi.fn().mockResolvedValue({ ok: true, version: "2.0.0" }),
    isDevelopmentPlugin: (id: string) => id === development.id,
    prepare: vi.fn().mockResolvedValue(undefined),
  }
}

describe("automatic plugin updates", () => {
  it("does not check when automatic updates are off", async () => {
    const options = setup(false)
    await runAutomaticPluginUpdates(options)
    expect(options.check).not.toHaveBeenCalled()
    expect(options.apply).not.toHaveBeenCalled()
  })

  it("sends installed packages through the shared update path and skips development overrides", async () => {
    const options = setup()
    await runAutomaticPluginUpdates(options)
    expect(options.apply.mock.calls.map(([update]) => update)).toEqual([official, community])
  })

  it("uses the verified install entry points for official and GitHub updates", async () => {
    const options = setup()
    installs.official.mockResolvedValue({ ok: true, installedVersion: official.version })
    installs.community.mockResolvedValue({ ok: true, installed: { version: community.version } })

    await runAutomaticPluginUpdates({ ...options, apply: undefined })

    expect(installs.official).toHaveBeenCalledExactlyOnceWith(official.id, {
      resolved: official.resolved,
      automatic: true,
    })
    expect(installs.community).toHaveBeenCalledExactlyOnceWith(
      community.repo,
      community.version,
      community.id,
      true,
    )
  })

  it("rechecks the third-party switch after preparing a plugin", async () => {
    const options = setup()
    let thirdPartyPluginsEnabled = true
    options.prepare.mockImplementation(async (id: string) => {
      if (id === community.id) thirdPartyPluginsEnabled = false
    })

    await runAutomaticPluginUpdates({
      ...options,
      getPreferences: () => ({ pluginAutoUpdate: true, thirdPartyPluginsEnabled }),
    })

    expect(options.apply).toHaveBeenCalledExactlyOnceWith(official, true)
  })

  it("leaves community plugins alone while third-party plugins are off", async () => {
    const options = setup(true, false)
    await runAutomaticPluginUpdates(options)
    expect(options.apply.mock.calls.map(([update]) => update)).toEqual([official])
  })

  it("skips a plugin whose pending work blocks reload and continues updating the others", async () => {
    const options = setup()
    options.prepare.mockRejectedValueOnce(new Error("Unsaved work"))
    await runAutomaticPluginUpdates(options)
    expect(options.apply.mock.calls.map(([update]) => update)).toEqual([community])
  })
})
