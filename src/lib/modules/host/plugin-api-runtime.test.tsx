// @vitest-environment happy-dom
import { act, cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, expectTypeOf, it, vi } from "vitest"

import { setStorageAdapter, type DatabaseQueryRequest } from "@/lib/storage"
import { WebAdapter } from "@/lib/storage/web-adapter"
import { SHARED_MODULES, SHARED_MODULES_GLOBAL_KEY } from "./shared-modules"
import i18n, { setLanguage } from "@/lib/i18n"
import * as pluginApiContract from "../../../../packages/plugin-api/src/index"
import * as pluginApiTestingContract from "../../../../packages/plugin-api/src/testing"
import * as pluginApiRuntime from "@/components/workspace/plugins/plugin-api-runtime"
import * as pluginApiTestingRuntime from "@/components/workspace/plugins/plugin-api-testing"
import { ModuleHost } from "./module-host"
import { QuarantineManager, SafeModeState } from "./safe-mode"
import type { ModuleDefinition } from "./sdk"

afterEach(async () => {
  cleanup()
  await i18n.changeLanguage("ru")
})

describe("@amby/plugin-api host runtime", () => {
  it("matches the public @amby/plugin-api contract export keys with zero drift", () => {
    const contractKeys = Object.keys(pluginApiContract).sort()
    const runtimeKeys = Object.keys(pluginApiRuntime).sort()
    expect(runtimeKeys).toEqual(contractKeys)
  })

  it("matches the public @amby/plugin-api/testing contract export keys with zero drift", () => {
    const contractKeys = Object.keys(pluginApiTestingContract).sort()
    const runtimeKeys = Object.keys(pluginApiTestingRuntime).sort()
    expect(runtimeKeys).toEqual(contractKeys)
  })

  it("shares error prototypes and constructor arguments with the host", () => {
    vi.stubGlobal(SHARED_MODULES_GLOBAL_KEY, SHARED_MODULES)
    try {
      const shown = new pluginApiContract.ShownError("Already reported")
      const project = new pluginApiContract.ProjectOperationError("failed", "Failed", {
        kind: "failed",
        code: "read",
        message: "Failed",
      })
      const database = new pluginApiContract.DatabaseOperationError("failed", "Failed", "write")
      expect(shown).toBeInstanceOf(pluginApiRuntime.ShownError)
      expect(project).toBeInstanceOf(pluginApiRuntime.ProjectOperationError)
      expect(database).toBeInstanceOf(pluginApiRuntime.DatabaseOperationError)
      expect(shown.message).toBe("Already reported")
      expect(project.error).toMatchObject({ code: "read" })
      expect(database.code).toBe("write")
      expect(shown instanceof pluginApiContract.ShownError).toBe(true)
      expect(project instanceof pluginApiContract.ProjectOperationError).toBe(true)
      expect(database instanceof pluginApiContract.DatabaseOperationError).toBe(true)
      expect(project instanceof pluginApiContract.DatabaseOperationError).toBe(false)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it("passes omitted, empty and selected database fields through the public bridge", async () => {
    expectTypeOf<pluginApiContract.DatabaseQueryRequest>().toEqualTypeOf<DatabaseQueryRequest>()
    const adapter = new WebAdapter()
    const query = vi.spyOn(adapter, "queryDatabase")
    vi.stubGlobal(SHARED_MODULES_GLOBAL_KEY, SHARED_MODULES)
    setStorageAdapter(adapter)
    try {
      const base: pluginApiContract.DatabaseQueryRequest = {
        expectedGeneration: 7,
        databaseId: "tasks",
        source: { kind: "inline", spec: { sorts: [] } },
        page: { limit: 100 },
      }
      const requests: pluginApiContract.DatabaseQueryRequest[] = [
        base,
        { ...base, propertyIds: [] },
        { ...base, propertyIds: ["status", "due"] },
      ]
      for (const request of requests) {
        // The real browser port refuses database queries. Preserve its typed error.
        const error = await pluginApiContract
          .queryDatabase(structuredClone(request))
          .catch((cause: unknown) => cause)
        expect(error instanceof pluginApiContract.DatabaseOperationError).toBe(true)
        expect(error).toMatchObject({ kind: "moduleDisabled" })
      }
      expect(query.mock.calls).toStrictEqual(requests.map((request) => [request]))
    } finally {
      query.mockRestore()
      setStorageAdapter(null)
      vi.unstubAllGlobals()
    }
  })

  it("passes the folder parent and single name unchanged and preserves adapter refusals", async () => {
    expectTypeOf(pluginApiContract.createFolder).toEqualTypeOf(pluginApiRuntime.createFolder)
    const adapter = new WebAdapter()
    const create = vi.spyOn(adapter, "createFolder")
    vi.stubGlobal(SHARED_MODULES_GLOBAL_KEY, SHARED_MODULES)
    setStorageAdapter(adapter)
    try {
      await expect(
        pluginApiContract.createFolder("/Projects", "Résumé/Extra"),
      ).rejects.toMatchObject({ code: "invalidPath" })
      expect(create.mock.calls).toStrictEqual([["/Projects", "Résumé/Extra"]])
    } finally {
      create.mockRestore()
      setStorageAdapter(null)
      vi.unstubAllGlobals()
    }
  })

  it("registers plugin i18n bundles via api.i18n.addResources, scopes useT/getT, falls back to host keys, and cleans up on deactivate", async () => {
    const ns = "test.i18n.plugin"
    const def: ModuleDefinition = {
      manifest: {
        formatVersion: 1,
        id: ns,
        name: "Test i18n plugin",
        version: "1.0.0",
        publisher: "Test",
        kind: "official",
        apiVersion: 1,
        minAppVersion: "0.1.10",
        permissions: [],
      },
      activate: (api) => {
        api.i18n.addResources("ru", {
          greeting: "Привет, {{name}}",
          nested: { label: "Метка плагина" },
        })
        api.i18n.addResources("en", {
          greeting: "Hello, {{name}}",
          nested: { label: "Plugin label" },
        })
      },
    }

    const host = new ModuleHost({
      quarantine: new QuarantineManager(),
      safeMode: new SafeModeState(),
    })
    host.registerModule(def)
    expect(await host.activateModule(ns, "/vault")).toBe(true)

    const pluginI18n = pluginApiRuntime.createPluginI18n(ns)

    function Sample() {
      const { t, language } = pluginI18n.useT()
      return (
        <div>
          <span data-testid="lang">{language}</span>
          <span data-testid="greeting">{t("greeting", { name: "Amby" })}</span>
          <span data-testid="nested">{t("nested.label")}</span>
          <span data-testid="host-fallback">{t("common.cancel")}</span>
          <span data-testid="error-fallback">{t("creative.errors.projectNotFound")}</span>
        </div>
      )
    }

    render(<Sample />)
    expect(screen.getByTestId("lang").textContent).toBe("ru")
    expect(screen.getByTestId("greeting").textContent).toBe("Привет, Amby")
    expect(screen.getByTestId("nested").textContent).toBe("Метка плагина")
    expect(screen.getByTestId("host-fallback").textContent).toBe(i18n.t("common.cancel"))
    expect(screen.getByTestId("error-fallback").textContent).toBe(
      i18n.t("creative.errors.projectNotFound"),
    )
    expect(pluginI18n.t("greeting", { name: "Amby" })).toBe("Привет, Amby")
    // Host translator can resolve plugin-namespaced keys contributed to registries.
    expect(i18n.t(`${ns}:nested.label`)).toBe("Метка плагина")

    await act(async () => {
      await i18n.changeLanguage("en")
    })
    expect(screen.getByTestId("lang").textContent).toBe("en")
    expect(screen.getByTestId("greeting").textContent).toBe("Hello, Amby")
    expect(screen.getByTestId("nested").textContent).toBe("Plugin label")
    expect(pluginI18n.t("greeting", { name: "Amby" })).toBe("Hello, Amby")
    expect(pluginI18n.getLanguage()).toBe("en")

    await act(async () => {
      await setLanguage("de")
    })
    expect(screen.getByTestId("lang").textContent).toBe("de")
    expect(screen.getByTestId("greeting").textContent).toBe("Hello, Amby")
    expect(screen.getByTestId("host-fallback").textContent).toBe(i18n.t("common.cancel"))
    expect(pluginI18n.t("nested.label")).toBe("Plugin label")
    expect(i18n.t(`${ns}:nested.label`)).toBe("Plugin label")
    expect(pluginApiTestingRuntime.getFixedTestT(ns, "ja")("nested.label")).toBe("Plugin label")

    await host.deactivateModule(ns)
    expect(i18n.hasResourceBundle("ru", ns)).toBe(false)
    expect(i18n.hasResourceBundle("en", ns)).toBe(false)
  })
})
