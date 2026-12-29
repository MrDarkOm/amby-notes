import { describe, expect, it } from "vitest"
import type { TFunction } from "i18next"
import { buildPluginFieldEntries } from "./plugin-field-search"

const t = ((key: string, options?: { ns?: string; defaultValue?: string }) =>
  (
    ({
      "p.one:grid": "Grid",
      "p.one:theme": "Theme",
      "p.one:dark": "Dark",
    }) as Record<string, string>
  )[`${options?.ns}:${key}`] ??
  options?.defaultValue ??
  key) as unknown as TFunction

const definitions: Record<string, unknown> = {
  "p.one": {
    manifest: { name: "One" },
    settingFields: [
      { key: "grid", type: "toggle", label: "grid", default: false },
      {
        key: "theme",
        type: "select",
        label: "theme",
        default: "d",
        options: [{ value: "d", label: "dark" }],
      },
      { key: "broken", type: "colour", label: "x", default: "" },
    ],
  },
  "p.two": { manifest: { name: "Two" } },
}

describe("buildPluginFieldEntries", () => {
  it("lists the drawable fields of the plugins that are on, in the plugin's own words", () => {
    const entries = buildPluginFieldEntries(
      t,
      ["p.one", "p.two", "p.missing"],
      (id) => definitions[id] as never,
    )
    expect(entries).toEqual([
      { section: "plugins", label: "Grid", description: "One", targetId: "p.one" },
      { section: "plugins", label: "Theme", description: "One · Dark", targetId: "p.one" },
    ])
  })
})
