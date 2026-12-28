import { beforeEach, describe, expect, it, vi } from "vitest"
import { loadGlobalJSON } from "@/lib/storage"
import { logger } from "@/lib/logger"
import { installCatalogModule } from "./catalog-install"
import {
  BUILTIN_PLUGIN_REGISTRY_SNAPSHOT,
  PLUGIN_COMMUNITY_REGISTRY_CACHE_FILE,
  PLUGIN_REGISTRY_CACHE_FILE,
  PLUGIN_REGISTRY_REPO,
  isNewerPluginVersion,
  isValidGithubRepo,
  isValidReleaseDownloadUrl,
  loadCachedCommunityPluginRegistry,
  loadCachedPluginRegistry,
  loadResolvedCommunityStorePlugins,
  parseGithubRepoInput,
  pluginReleaseDownloadUrl,
  refreshCommunityPluginRegistry,
  refreshPluginRegistry,
  resolveCommunityGithubPlugin,
  resolvePluginForApp,
  selectCompatiblePluginVersion,
} from "./registry"
import type { CachedPluginRegistry, PluginRegistryEntry, PluginRepoManifest } from "./types"

describe("plugin registry URL & repo validation", () => {
  it("validates GitHub owner/name repo identifiers strictly", () => {
    expect(isValidGithubRepo("MrDarkOm/AmbyNotes-Plugins")).toBe(true)
    expect(isValidGithubRepo("MrDarkOm/AmbyNotes-CreativeWorkshop")).toBe(true)
    expect(isValidGithubRepo("org-1/plugin_v1.2")).toBe(true)
  })

  it("normalizes GitHub repository URLs and owner/name inputs strictly", () => {
    expect(parseGithubRepoInput("alice/my-plugin")).toBe("alice/my-plugin")
    expect(parseGithubRepoInput("  alice/my-plugin.git  ")).toBe("alice/my-plugin")
    expect(parseGithubRepoInput("https://github.com/alice/my-plugin")).toBe("alice/my-plugin")
    expect(parseGithubRepoInput("https://github.com/alice/my-plugin/")).toBe("alice/my-plugin")
    expect(parseGithubRepoInput("https://www.github.com/alice/my-plugin.git")).toBe(
      "alice/my-plugin",
    )

    for (const bad of [
      "",
      "http://github.com/alice/my-plugin",
      "https://gitlab.com/alice/my-plugin",
      "https://github.com/alice/my-plugin/releases",
      "https://github.com/alice/my-plugin?tab=readme",
      "https://github.com/alice/..",
      "../evil",
      "only-owner",
    ]) {
      expect(parseGithubRepoInput(bad), bad).toBeNull()
    }
  })

  it("resolves community GitHub plugins reusing selectCompatiblePluginVersion and rejecting non-Amby or reserved manifests", async () => {
    // Missing apiVersion (Obsidian plugin) → NOT_FOR_AMBY
    const obsidian = await resolveCommunityGithubPlugin("alice/obsidian-plug", "0.1.10", {
      fetchManifest: async () => ({
        id: "obsidian-plug",
        name: "Obsidian Plug",
        version: "1.0.0",
        minAppVersion: "0.1.0",
        author: "Alice",
        description: "Not for Amby",
      }),
    })
    expect(obsidian).toMatchObject({ ok: false, errorCode: "NOT_FOR_AMBY" })

    // Reserved amby.* prefix → RESERVED_ID
    const reserved = await resolveCommunityGithubPlugin("alice/fake-amby", "0.1.10", {
      fetchManifest: async () => ({
        id: "amby.fake",
        name: "Fake",
        version: "1.0.0",
        minAppVersion: "0.1.10",
        apiVersion: 1,
        author: "Alice",
        description: "Reserved",
      }),
    })
    expect(reserved).toMatchObject({ ok: false, errorCode: "RESERVED_ID" })

    // Falls back to newest compatible version in versions.json when latest requires newer app
    const fallback = await resolveCommunityGithubPlugin(
      "https://github.com/alice/my-plugin",
      "0.1.10",
      {
        fetchManifest: async () => ({
          id: "alice.my-plugin",
          name: "My Plugin",
          version: "2.0.0",
          minAppVersion: "0.2.0",
          apiVersion: 1,
          author: "Alice",
          description: "Works on older Amby via versions.json",
        }),
        fetchVersions: async () => ({
          "1.0.0": "0.1.8",
          "1.4.0": "0.1.10",
          "2.0.0": "0.2.0",
        }),
      },
    )
    expect(fallback).toMatchObject({
      ok: true,
      repo: "alice/my-plugin",
      selectedVersion: { version: "1.4.0", source: "versions" },
    })
  })

  it("rejects invalid repo names in isValidGithubRepo", () => {
    for (const bad of [
      "",
      "MrDarkOm",
      "MrDarkOm/a/b",
      "MrDarkOm/..",
      "MrDarkOm/.",
      "../evil",
      "https://github.com/MrDarkOm/repo",
      "MrDarkOm/repo?x=1",
      "MrDarkOm/repo#frag",
      "bad_owner/repo",
      "owner/repo space",
    ]) {
      expect(isValidGithubRepo(bad), bad).toBe(false)
    }
  })

  it("builds and validates GitHub release asset download URLs", () => {
    const url = pluginReleaseDownloadUrl(
      "MrDarkOm/AmbyNotes-CreativeWorkshop",
      "amby.creative",
      "0.1.10-beta.2",
    )
    expect(url).toBe(
      "https://github.com/MrDarkOm/AmbyNotes-CreativeWorkshop/releases/download/0.1.10-beta.2/amby.creative-0.1.10-beta.2.amby-pkg",
    )
    expect(isValidReleaseDownloadUrl(url!)).toBe(true)

    expect(pluginReleaseDownloadUrl("../bad", "amby.creative", "0.1.10")).toBeNull()
    expect(pluginReleaseDownloadUrl("MrDarkOm/repo", "amby.tags", "0.1.10")).toBeNull()
    expect(pluginReleaseDownloadUrl("MrDarkOm/repo", "amby.creative", "not-semver")).toBeNull()

    for (const badUrl of [
      "http://github.com/MrDarkOm/AmbyNotes-CreativeWorkshop/releases/download/0.1.10/amby.creative-0.1.10.amby-pkg",
      "https://evil.example/MrDarkOm/repo/releases/download/0.1.10/amby.creative-0.1.10.amby-pkg",
      "https://github.com/MrDarkOm/repo/releases/download/0.1.10/amby.creative-0.1.11.amby-pkg",
      "https://github.com/MrDarkOm/repo/releases/download/0.1.10/amby.creative-0.1.10.zip",
      "https://github.com/MrDarkOm/repo/releases/download/v0.1.10/amby.creative-0.1.10.amby-pkg",
      "https://github.com/MrDarkOm/repo/releases/download/0.1.10/amby.tags-0.1.10.amby-pkg",
      "https://github.com/MrDarkOm/repo/releases/download/0.1.10/amby.creative-0.1.10.amby-pkg?token=1",
      "https://github.com/MrDarkOm/repo/raw/HEAD/amby.creative-0.1.10.amby-pkg",
    ]) {
      expect(isValidReleaseDownloadUrl(badUrl), badUrl).toBe(false)
    }
  })
})

describe("selectCompatiblePluginVersion", () => {
  const baseManifest: PluginRepoManifest = {
    id: "amby.creative",
    name: "Creative Studio",
    version: "1.2.0",
    minAppVersion: "0.1.10",
    apiVersion: 1,
    author: "Amby",
    description: "Workshop",
  }

  it("prefers manifest.json when compatible (open upper bound)", () => {
    const selected = selectCompatiblePluginVersion(
      "0.1.12",
      baseManifest,
      { "1.0.0": "0.1.8", "1.1.0": "0.1.9", "1.2.0": "0.1.10" },
      1,
    )
    expect(selected).toEqual({
      version: "1.2.0",
      minAppVersion: "0.1.10",
      apiVersion: 1,
      source: "manifest",
    })
  })

  it("enforces maxAppVersion on manifest.json and does not re-select manifest.version from versions.json", () => {
    const pinned: PluginRepoManifest = {
      ...baseManifest,
      version: "1.2.0",
      minAppVersion: "0.1.10",
      maxAppVersion: "0.1.10",
    }
    expect(selectCompatiblePluginVersion("0.1.10", pinned, { "1.2.0": "0.1.10" }, 1)).toEqual({
      version: "1.2.0",
      minAppVersion: "0.1.10",
      maxAppVersion: "0.1.10",
      apiVersion: 1,
      source: "manifest",
    })

    // App is newer than maxAppVersion -> 1.2.0 must NOT be selected via versions.json,
    // falls back to older compatible 1.1.0 if present, or null if none.
    expect(selectCompatiblePluginVersion("0.1.11", pinned, { "1.2.0": "0.1.10" }, 1)).toBeNull()
    expect(
      selectCompatiblePluginVersion("0.1.11", pinned, { "1.1.0": "0.1.9", "1.2.0": "0.1.10" }, 1),
    ).toEqual({
      version: "1.1.0",
      minAppVersion: "0.1.9",
      source: "versions",
    })
  })

  it("falls back to the newest compatible version in versions.json for older apps", () => {
    const manifest: PluginRepoManifest = {
      ...baseManifest,
      version: "2.0.0",
      minAppVersion: "0.2.0",
    }
    const versions = {
      "1.0.0": "0.1.8",
      "1.3.0": "0.1.10",
      "1.2.0": "0.1.9",
      "1.4.0": "0.1.11",
      "2.0.0": "0.2.0",
    }
    expect(selectCompatiblePluginVersion("0.1.10", manifest, versions, 1)).toEqual({
      version: "1.3.0",
      minAppVersion: "0.1.10",
      source: "versions",
    })
    expect(selectCompatiblePluginVersion("0.1.9", manifest, versions, 1)).toEqual({
      version: "1.2.0",
      minAppVersion: "0.1.9",
      source: "versions",
    })
    expect(selectCompatiblePluginVersion("0.1.7", manifest, versions, 1)).toBeNull()
  })

  it("handles prerelease app and plugin versions (e.g. 0.1.10-beta.2)", () => {
    const manifest: PluginRepoManifest = {
      ...baseManifest,
      version: "0.1.10",
      minAppVersion: "0.1.10",
    }
    const versions = {
      "0.1.9": "0.1.9",
      "0.1.10-beta.1": "0.1.10-beta.1",
      "0.1.10-beta.2": "0.1.10-beta.2",
      "0.1.10": "0.1.10",
    }
    // A beta or Dev build of 0.1.10 runs what needs the final 0.1.10, as the native check does.
    for (const app of ["0.1.10-beta.2", "0.1.10-dev.1"]) {
      expect(selectCompatiblePluginVersion(app, manifest, versions, 1)).toEqual({
        version: "0.1.10",
        minAppVersion: "0.1.10",
        apiVersion: 1,
        source: "manifest",
      })
    }
    // A limit that names a prerelease is compared exactly: beta.1 cannot run what needs beta.2.
    const betaOnly = { ...manifest, version: "0.1.10-beta.2", minAppVersion: "0.1.10-beta.2" }
    const betaVersions = { "0.1.9": "0.1.9", "0.1.10-beta.1": "0.1.10-beta.1" }
    expect(selectCompatiblePluginVersion("0.1.10-beta.1", betaOnly, betaVersions, 1)).toEqual({
      version: "0.1.10-beta.1",
      minAppVersion: "0.1.10-beta.1",
      source: "versions",
    })
    // Stable app 0.1.10 runs manifest 0.1.10.
    expect(selectCompatiblePluginVersion("0.1.10", manifest, versions, 1)).toEqual({
      version: "0.1.10",
      minAppVersion: "0.1.10",
      apiVersion: 1,
      source: "manifest",
    })
  })

  it("rejects manifest with unsupported apiVersion and falls back to versions.json", () => {
    const futureManifest: PluginRepoManifest = {
      ...baseManifest,
      version: "2.0.0",
      minAppVersion: "0.1.10",
      apiVersion: 2,
    }
    expect(
      selectCompatiblePluginVersion(
        "0.1.10",
        futureManifest,
        { "1.5.0": "0.1.10", "2.0.0": "0.1.10" },
        1,
      ),
    ).toEqual({
      version: "1.5.0",
      minAppVersion: "0.1.10",
      source: "versions",
    })
  })

  it("ignores malformed entries in versions.json and returns null for invalid appVersion", () => {
    expect(
      selectCompatiblePluginVersion(
        "0.1.10",
        null,
        { bad: "0.1.10", "1.0.0": "invalid", "1.1.0": "0.1.10" },
        1,
      ),
    ).toEqual({
      version: "1.1.0",
      minAppVersion: "0.1.10",
      source: "versions",
    })
    expect(selectCompatiblePluginVersion("not-semver", baseManifest, {}, 1)).toBeNull()
  })

  it("compares plugin versions for update detection including prereleases", () => {
    expect(isNewerPluginVersion("0.1.10", "0.1.10-beta.2")).toBe(true)
    expect(isNewerPluginVersion("0.1.10-beta.3", "0.1.10-beta.2")).toBe(true)
    expect(isNewerPluginVersion("1.1.0", "1.0.0")).toBe(true)
    expect(isNewerPluginVersion("1.0.0", "1.0.0")).toBe(false)
    expect(isNewerPluginVersion("0.9.0", "1.0.0")).toBe(false)
    expect(isNewerPluginVersion("bad", "1.0.0")).toBe(false)
  })
})

describe("plugin registry cache, snapshot, and resolution", () => {
  const store = new Map<string, string>()

  beforeEach(() => {
    store.clear()
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, String(v)),
      removeItem: (k: string) => store.delete(k),
      clear: () => store.clear(),
      get length() {
        return store.size
      },
      key: (i: number) => Array.from(store.keys())[i] ?? null,
    })
  })

  it("ships a built-in snapshot with the official plugins and their repositories", () => {
    expect(PLUGIN_REGISTRY_REPO).toBe("MrDarkOm/AmbyNotes-Plugins")
    expect(BUILTIN_PLUGIN_REGISTRY_SNAPSHOT).toMatchObject([
      { id: "amby.creative", repo: "MrDarkOm/AmbyNotes-CreativeWorkshop", author: "Amby" },
      { id: "amby.excalidraw", repo: "MrDarkOm/AmbyNotes-Excalidraw", author: "Amby" },
    ])
  })

  it("returns built-in snapshot on first run when cache is absent", async () => {
    const entries = await loadCachedPluginRegistry()
    expect(entries).toEqual(BUILTIN_PLUGIN_REGISTRY_SNAPSHOT)
  })

  it("fetches remote registry, caches it in global app data, and falls back to cache when offline", async () => {
    const remoteEntries: PluginRegistryEntry[] = [
      {
        id: "amby.creative",
        name: "Creative Studio",
        author: "Amby",
        description: "Updated description",
        repo: "MrDarkOm/AmbyNotes-CreativeWorkshop",
      },
      {
        id: "amby.outline-extra",
        name: "Outline Extra",
        author: "Amby",
        description: "Extra outline",
        repo: "MrDarkOm/AmbyNotes-OutlineExtra",
      },
    ]

    const online = await refreshPluginRegistry({
      fetchRegistry: async () => remoteEntries,
    })
    expect(online.source).toBe("remote")
    expect(online.entries).toEqual(remoteEntries)
    const cached = await loadGlobalJSON<CachedPluginRegistry | null>(
      PLUGIN_REGISTRY_CACHE_FILE,
      null,
    )
    expect(cached?.entries).toEqual(remoteEntries)

    const offline = await refreshPluginRegistry({
      fetchRegistry: async () => {
        throw new Error("offline")
      },
    })
    expect(offline.source).toBe("cache")
    expect(offline.entries).toEqual(remoteEntries)
  })

  it("falls back to built-in snapshot on fetch failure when cache is empty", async () => {
    const offline = await refreshPluginRegistry({
      fetchRegistry: async () => {
        throw new Error("network down")
      },
    })
    expect(offline.source).toBe("snapshot")
    expect(offline.entries).toEqual(BUILTIN_PLUGIN_REGISTRY_SNAPSHOT)
  })

  it("keeps a fetched registry when the cache write fails and logs the failure once", async () => {
    const entries = [{ ...BUILTIN_PLUGIN_REGISTRY_SNAPSHOT[0]!, name: "Live Workshop" }]
    const write = vi.spyOn(localStorage, "setItem").mockImplementationOnce(() => {
      throw new Error("cache write denied")
    })
    const read = vi.spyOn(localStorage, "getItem")
    const log = vi.spyOn(logger, "info")
    try {
      const options = { fetchRegistry: async () => entries }
      expect(await refreshPluginRegistry(options)).toEqual({ entries, source: "remote" })
      expect(read).not.toHaveBeenCalled()
      expect(log).toHaveBeenCalledExactlyOnceWith("modules.registry_cache_write_failed", {
        errorType: "Error",
      })
      expect(await refreshPluginRegistry(options)).toEqual({ entries, source: "remote" })
      expect(write).toHaveBeenCalledTimes(2)
    } finally {
      log.mockRestore()
    }
  })

  it("uses a compatible versions.json entry even if the manifest fetch fails", async () => {
    const resolved = await resolvePluginForApp(
      BUILTIN_PLUGIN_REGISTRY_SNAPSHOT[0]!,
      "0.1.10-beta.2",
      {
        fetchManifest: async () => {
          throw new Error("manifest unavailable")
        },
        fetchVersions: async () => ({ "0.1.10": "0.1.10-beta.2" }),
      },
    )
    expect(resolved).toMatchObject({
      compatibleVersion: { version: "0.1.10", source: "versions" },
      offline: false,
    })
  })

  it.each(["getItem", "setItem"] as const)(
    "uses the Workshop catalog offline on beta.4 when cache %s fails",
    async (operation) => {
      vi.spyOn(localStorage, operation).mockImplementation(() => {
        throw new Error("cache access denied")
      })
      const unavailable = async () => {
        throw new Error("offline")
      }
      const fetchMock = vi.fn(unavailable)
      vi.stubGlobal("fetch", fetchMock)

      const installation = await installCatalogModule("amby.creative", {
        appVersion: "0.1.10-beta.4",
        fetchRegistry: unavailable,
        fetchManifest: unavailable,
        fetchVersions: unavailable,
      })

      expect(installation.targetVersion).toBe("0.0.1")
      expect(installation.result).toMatchObject({ success: false, errorCode: "STAGING_FAILED" })
      expect(fetchMock).toHaveBeenCalledWith(
        "https://github.com/MrDarkOm/AmbyNotes-CreativeWorkshop/releases/download/0.0.1/amby.creative-0.0.1.amby-pkg",
      )
    },
  )

  it("reports unavailable release metadata when a partial lookup and the Workshop catalog cannot resolve an older beta", async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    const installation = await installCatalogModule("amby.creative", {
      appVersion: "0.1.10-beta.1",
      fetchManifest: async () => {
        throw new Error("manifest unavailable")
      },
      fetchVersions: async () => ({ "0.1.10": "0.1.10-beta.2" }),
    })

    expect(installation.result).toMatchObject({ success: false, errorCode: "RELEASE_NOT_FOUND" })
    expect(installation.targetVersion).toBe("")
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("resolves plugin manifest + versions.json into a GitHub release download URL", async () => {
    const entry = BUILTIN_PLUGIN_REGISTRY_SNAPSHOT[0]!
    const resolved = await resolvePluginForApp(entry, "0.1.10", {
      fetchManifest: async () => ({
        id: "amby.creative",
        name: "Creative Studio",
        version: "0.2.0",
        minAppVersion: "0.2.0",
        apiVersion: 1,
        author: "Amby",
        description: "Workshop",
      }),
      fetchVersions: async () => ({
        "0.1.9": "0.1.9",
        "0.1.10": "0.1.10",
        "0.2.0": "0.2.0",
      }),
    })
    expect(resolved.offline).toBe(false)
    expect(resolved.compatibleVersion?.version).toBe("0.1.10")
    expect(resolved.downloadUrl).toBe(
      "https://github.com/MrDarkOm/AmbyNotes-CreativeWorkshop/releases/download/0.1.10/amby.creative-0.1.10.amby-pkg",
    )
  })

  it("skips fetching versions.json when manifest.json is already compatible", async () => {
    const entry = BUILTIN_PLUGIN_REGISTRY_SNAPSHOT[0]!
    const fetchVersions = vi.fn()
    const resolved = await resolvePluginForApp(entry, "0.1.10", {
      fetchManifest: async () => ({
        id: "amby.creative",
        name: "Creative Studio",
        version: "0.1.10",
        minAppVersion: "0.1.10",
        maxAppVersion: "0.1.10",
        apiVersion: 1,
        author: "Amby",
        description: "Workshop",
      }),
      fetchVersions,
    })
    expect(fetchVersions).not.toHaveBeenCalled()
    expect(resolved.compatibleVersion?.version).toBe("0.1.10")
    expect(resolved.offline).toBe(false)
  })

  it("installCatalogModule resolves release URL via registry and reports INCOMPATIBLE_VERSION when online with no match", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 404,
    })
    vi.stubGlobal("fetch", fetchMock)

    const { result, targetVersion } = await installCatalogModule("amby.creative", {
      appVersion: "0.1.10",
      fetchRegistry: async () => [
        {
          id: "amby.creative",
          name: "Creative Studio",
          author: "Amby",
          description: "Workshop",
          repo: "MrDarkOm/AmbyNotes-CreativeWorkshop",
        },
      ],
      fetchManifest: async () => ({
        id: "amby.creative",
        name: "Creative Studio",
        version: "0.1.10",
        minAppVersion: "0.1.10",
        maxAppVersion: "0.1.10",
        apiVersion: 1,
        author: "Amby",
        description: "Workshop",
      }),
    })
    expect(targetVersion).toBe("0.1.10")
    expect(fetchMock).toHaveBeenCalledWith(
      "https://github.com/MrDarkOm/AmbyNotes-CreativeWorkshop/releases/download/0.1.10/amby.creative-0.1.10.amby-pkg",
    )
    expect(result.success).toBe(false)

    const incompatible = await installCatalogModule("amby.creative", {
      appVersion: "0.1.8",
      fetchRegistry: async () => [
        {
          id: "amby.creative",
          name: "Creative Studio",
          author: "Amby",
          description: "Workshop",
          repo: "MrDarkOm/AmbyNotes-CreativeWorkshop",
        },
      ],
      fetchManifest: async () => ({
        id: "amby.creative",
        name: "Creative Studio",
        version: "0.2.0",
        minAppVersion: "0.2.0",
        apiVersion: 1,
        author: "Amby",
        description: "Workshop",
      }),
      fetchVersions: async () => ({ "0.2.0": "0.2.0" }),
    })
    expect(incompatible.result.success).toBe(false)
    expect(incompatible.result.errorCode).toBe("INCOMPATIBLE_VERSION")
  })

  it("fetches and caches community registry, drops official duplicates and reserved IDs, and falls back to cache offline", async () => {
    expect(PLUGIN_COMMUNITY_REGISTRY_CACHE_FILE).toBe("plugin-community-registry-cache.json")
    expect(await loadCachedCommunityPluginRegistry()).toEqual([])

    const online = await refreshCommunityPluginRegistry({
      officialIds: ["amby.creative", "partner.official"],
      fetchCommunityRegistry: async () => [
        {
          id: "alice.kanban",
          name: "Kanban Board",
          author: "Alice",
          description: "Kanban view",
          repo: "alice/amby-kanban",
        },
        {
          id: "partner.official",
          name: "Official Duplicate",
          author: "Mallory",
          description: "Duplicates official list",
          repo: "mallory/dup",
        },
        {
          id: "amby.spoof",
          name: "Reserved Namespace",
          author: "Mallory",
          description: "Reserved amby prefix",
          repo: "mallory/spoof",
        },
        {
          id: "amby.tags",
          name: "Built-in Tags",
          author: "Mallory",
          description: "Built-in ID",
          repo: "mallory/tags",
        },
      ],
    })
    expect(online.source).toBe("remote")
    expect(online.entries).toEqual([
      {
        id: "alice.kanban",
        name: "Kanban Board",
        author: "Alice",
        description: "Kanban view",
        repo: "alice/amby-kanban",
      },
    ])

    const cached = await loadGlobalJSON<CachedPluginRegistry | null>(
      PLUGIN_COMMUNITY_REGISTRY_CACHE_FILE,
      null,
    )
    expect(cached?.entries).toEqual(online.entries)

    // Offline fetch falls back to cached community list and re-applies official dedup.
    const offline = await refreshCommunityPluginRegistry({
      officialIds: ["amby.creative"],
      fetchCommunityRegistry: async () => {
        throw new Error("offline")
      },
    })
    expect(offline.source).toBe("cache")
    expect(offline.entries).toEqual(online.entries)

    // If a plugin later becomes official, reading from cache drops the cross-list duplicate.
    const dedupedOffline = await refreshCommunityPluginRegistry({
      officialIds: ["alice.kanban"],
      fetchCommunityRegistry: async () => {
        throw new Error("offline")
      },
    })
    expect(dedupedOffline.source).toBe("cache")
    expect(dedupedOffline.entries).toEqual([])
  })

  it("returns empty community list on fetch failure when cache is absent and caches empty remote lists", async () => {
    const noCache = await refreshCommunityPluginRegistry({
      fetchCommunityRegistry: async () => {
        throw new Error("offline")
      },
    })
    expect(noCache).toEqual({ entries: [], source: "empty" })

    const emptyRemote = await refreshCommunityPluginRegistry({
      fetchCommunityRegistry: async () => [],
    })
    expect(emptyRemote).toEqual({ entries: [], source: "remote" })
    expect(await loadCachedCommunityPluginRegistry()).toEqual([])
  })

  it("resolves community store plugins with kind: community and rejects non-community manifests", async () => {
    const fetchVersions = vi.fn(async (repo: string): Promise<Record<string, string>> => {
      if (repo === "bob/older-compat") {
        return { "1.0.0": "0.1.9", "1.2.0": "0.1.10", "2.0.0": "0.2.0" }
      }
      return { "1.0.0": "0.1.10" }
    })

    const { plugins, source } = await loadResolvedCommunityStorePlugins("0.1.10", {
      officialIds: ["amby.creative"],
      fetchCommunityRegistry: async () => [
        {
          id: "alice.kanban",
          name: "Kanban Board",
          author: "Alice",
          description: "Kanban view",
          repo: "alice/amby-kanban",
        },
        {
          id: "bob.older-compat",
          name: "Older Compat",
          author: "Bob",
          description: "Falls back to versions.json",
          repo: "bob/older-compat",
        },
        {
          id: "eve.official-claim",
          name: "Fake Official",
          author: "Eve",
          description: "Claims kind: official",
          repo: "eve/fake-official",
        },
        {
          id: "eve.missing-kind",
          name: "Missing Kind",
          author: "Eve",
          description: "Omits kind field",
          repo: "eve/missing-kind",
        },
      ],
      fetchManifest: async (repo) => {
        if (repo === "alice/amby-kanban") {
          return {
            id: "alice.kanban",
            name: "Kanban Board",
            version: "1.1.0",
            kind: "community",
            minAppVersion: "0.1.10",
            apiVersion: 1,
            author: "Alice",
            description: "Kanban view",
          }
        }
        if (repo === "bob/older-compat") {
          return {
            id: "bob.older-compat",
            name: "Older Compat",
            version: "2.0.0",
            kind: "community",
            minAppVersion: "0.2.0",
            apiVersion: 1,
            author: "Bob",
            description: "Falls back to versions.json",
          }
        }
        if (repo === "eve/fake-official") {
          return {
            id: "eve.official-claim",
            name: "Fake Official",
            version: "1.0.0",
            kind: "official",
            minAppVersion: "0.1.10",
            apiVersion: 1,
            author: "Eve",
            description: "Claims kind: official",
          }
        }
        return {
          id: "eve.missing-kind",
          name: "Missing Kind",
          version: "1.0.0",
          minAppVersion: "0.1.10",
          apiVersion: 1,
          author: "Eve",
          description: "Omits kind field",
        }
      },
      fetchVersions,
    })

    expect(source).toBe("remote")
    expect(plugins.map((p) => [p.entry.id, p.compatibleVersion?.version])).toEqual([
      ["alice.kanban", "1.1.0"],
      ["bob.older-compat", "1.2.0"],
    ])
    // Rejected non-community manifests must never fall back to versions.json.
    expect(fetchVersions).toHaveBeenCalledTimes(1)
    expect(fetchVersions).toHaveBeenCalledWith("bob/older-compat")

    // Direct resolvePluginForApp with expectedKind: "community" marks non-community manifest rejected.
    const rejected = await resolvePluginForApp(
      {
        id: "eve.official-claim",
        name: "Fake Official",
        author: "Eve",
        description: "",
        repo: "eve/fake-official",
      },
      "0.1.10",
      {
        expectedKind: "community",
        fetchManifest: async () => ({
          id: "eve.official-claim",
          name: "Fake Official",
          version: "1.0.0",
          kind: "official",
          minAppVersion: "0.1.10",
          apiVersion: 1,
          author: "Eve",
          description: "",
        }),
        fetchVersions: async () => ({ "1.0.0": "0.1.10" }),
      },
    )
    expect(rejected).toMatchObject({
      compatibleVersion: null,
      downloadUrl: null,
      latestManifest: null,
      offline: false,
      manifestRejected: true,
    })
  })
})
