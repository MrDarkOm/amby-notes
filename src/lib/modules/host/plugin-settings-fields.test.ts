import { describe, expect, it, vi } from "vitest"
import {
  createPluginSettingsApi,
  validSettingFields,
  type PluginSettingField,
  type PluginSettingsService,
} from "./plugin-settings"

const fields: PluginSettingField[] = [
  { key: "grid", type: "toggle", label: "Grid", default: false },
  {
    key: "theme",
    type: "select",
    label: "Theme",
    default: "app",
    scope: "device",
    options: [
      { value: "app", label: "As the app" },
      { value: "dark", label: "Dark" },
    ],
  },
  { key: "size", type: "number", label: "Size", default: 20, min: 8, max: 64 },
  { key: "font", type: "text", label: "Font", default: "Hand" },
]

function memoryService() {
  const saved: Record<string, unknown> = {}
  const service: PluginSettingsService = {
    read: async (scope, id) => saved[`${scope}:${id}`],
    update: async (scope, id, change) => {
      saved[`${scope}:${id}`] = change(saved[`${scope}:${id}`])
    },
  }
  return { saved, service }
}

const api = (service: PluginSettingsService, moduleId = "p.one") =>
  createPluginSettingsApi({
    moduleId,
    hasVault: true,
    getService: () => service,
    lifetime: new AbortController().signal,
  })

describe("declared plugin settings", () => {
  it("gives the declared defaults, then what was saved in each field's place", async () => {
    const { saved, service } = memoryService()
    expect(await api(service).values(fields)).toEqual({
      grid: false,
      theme: "app",
      size: 20,
      font: "Hand",
    })
    saved["vault:p.one"] = { grid: true, size: 32, theme: "app" }
    saved["device:p.one"] = { theme: "dark" }
    expect(await api(service).values(fields)).toMatchObject({
      grid: true,
      theme: "dark",
      size: 32,
    })
  })

  it("falls back to the default for a value that does not fit its field", async () => {
    const { saved, service } = memoryService()
    saved["vault:p.one"] = { grid: "yes", size: 900, font: 5 }
    saved["device:p.one"] = { theme: "pink" }
    expect(await api(service).values(fields)).toEqual({
      grid: false,
      theme: "app",
      size: 20,
      font: "Hand",
    })
  })

  it("drops declarations that cannot be drawn", () => {
    const bad = [
      { key: "", type: "toggle", label: "x", default: false },
      { key: "a", type: "colour", label: "x", default: "" },
      { key: "b", type: "toggle", label: "x", default: "no" },
      { key: "c", type: "select", label: "x", default: "z", options: [] },
      {
        key: "d",
        type: "select",
        label: "x",
        default: "x",
        options: [null, { value: "x", label: "X" }],
      },
      { key: "e", type: "select", label: "x", default: "x", options: [{ value: "x", label: 123 }] },
      { key: "f", type: "toggle", label: "x", default: false, scope: "global" },
      { key: "g", type: "number", label: "x", default: 5, min: 10, max: 1 },
      { key: "h", type: "number", label: "x", default: 5, min: NaN },
      null,
      fields[0],
      fields[0],
    ] as unknown as PluginSettingField[]
    expect(validSettingFields(bad)).toEqual([fields[0]])
  })

  it("tells the plugin about a change made through another object of the same plugin", async () => {
    const { service } = memoryService()
    const own = vi.fn()
    const other = vi.fn()
    api(service).onChange(own)
    api(service, "p.two").onChange(other)
    await api(service).update("vault", { grid: true })
    expect(own).toHaveBeenCalledWith("vault")
    expect(other).not.toHaveBeenCalled()
  })
})
