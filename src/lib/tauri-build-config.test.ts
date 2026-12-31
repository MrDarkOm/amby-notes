import { readdirSync, readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"
import macosConfig from "../../src-tauri/tauri.macos.conf.json"
import mainConfig from "../../src-tauri/tauri.conf.json"
import windowsConfig from "../../src-tauri/tauri.windows.conf.json"
import linuxConfig from "../../src-tauri/tauri.linux.conf.json"
import { DEFAULT_PREFS } from "@/components/workspace/app-config"
import { COMPACT_WINDOW_SIZE } from "@/components/workspace/windows/compact-window"

describe("platform main window configuration", () => {
  it.each([
    [windowsConfig, { transparent: true }],
    [linuxConfig, {}],
  ])("preserves the main window when replacing the window list", (config, platformOnly) => {
    const [{ dataDirectory: _dataDirectory, ...baseWindow }] = mainConfig.app.windows
    // Only Windows needs a transparent window, so the glass effect can show the Mica material.
    expect(config.app.windows).toEqual([{ ...baseWindow, ...platformOnly, devtools: false }])
    expect(config.app.windows[0]).not.toHaveProperty("dataDirectory")
  })

  it.each([
    ["base", mainConfig],
    ["macOS", macosConfig],
    ["Windows", windowsConfig],
    ["Linux", linuxConfig],
  ])("uses consistent compact pre-vault window settings on %s", (_platform, config) => {
    expect(config.app.windows).toHaveLength(1)
    expect(config.app.windows[0]).toMatchObject({
      label: "main",
      title: "Amby",
      width: COMPACT_WINDOW_SIZE.width,
      height: COMPACT_WINDOW_SIZE.height,
      center: true,
      minWidth: 720,
      minHeight: 480,
    })
  })

  it.each([macosConfig, windowsConfig, linuxConfig])(
    "starts desktop WebViews with developer tools disabled",
    (config) => {
      expect(config.app.windows[0].devtools).toBe(false)
    },
  )

  it("keeps 1280x800 as the default expanded main window size", () => {
    expect(DEFAULT_PREFS.window.width).toBe(1280)
    expect(DEFAULT_PREFS.window.height).toBe(800)
  })
})

describe("macOS bundle signing", () => {
  it("seals the complete local app bundle instead of leaving a linker-only signature", () => {
    // Tauri's explicit pseudo-identity signs resources as well as the binary.
    // This does not assert Developer ID trust or Apple notarization.
    expect(macosConfig.bundle.macOS.signingIdentity).toBe("-")
  })
})

describe("macOS minimum version (UI-06)", () => {
  it("requires macOS 13, the oldest system whose WebKit has every style Amby uses", () => {
    // color-mix() needs Safari 16.2; older systems would install and show broken colours.
    const macOS: { minimumSystemVersion?: string } = macosConfig.bundle.macOS
    expect(macOS.minimumSystemVersion).toBe("13.0")
  })

  it("gives every dvh height a vh fallback on the line before it", () => {
    const themesDir = resolve(__dirname, "../themes")
    const files = readdirSync(themesDir, { recursive: true })
      .map((entry) => String(entry).replace(/\\/gu, "/"))
      .filter((file) => file.endsWith(".css") && file !== "emoji-mart-base.css")
      .sort()
    const missing = files.flatMap((file) => {
      const css = readFileSync(resolve(themesDir, file), "utf8").split("\n")
      return css.flatMap((line, index) => {
        if (!/\d(dvh)\b/.test(line)) return []
        const property = line.trim().split(":")[0]
        const previous = (css[index - 1] ?? "").trim()
        const fallback = previous.startsWith(`${property}:`) && /\dvh\b/.test(previous)
        return fallback ? [] : [`${file}:${index + 1}`]
      })
    })
    expect(missing).toEqual([])
  })
})

describe("platform window configs", () => {
  // A platform file replaces the whole `app.windows` list of tauri.conf.json (JSON merge patch
  // replaces arrays), so a main window there that leaves out the title gets Tauri's default
  // "Tauri App" in the taskbar, and one without a size opens at 800×600.
  const base = JSON.parse(
    readFileSync(resolve(__dirname, "../../src-tauri/tauri.conf.json"), "utf8"),
  ).app.windows[0]
  for (const platform of ["windows", "linux", "macos"]) {
    it(`keeps the main window's name and size on ${platform}`, () => {
      const config = JSON.parse(
        readFileSync(resolve(__dirname, `../../src-tauri/tauri.${platform}.conf.json`), "utf8"),
      )
      const main = config.app.windows[0]
      expect({
        label: main.label,
        title: main.title,
        width: main.width,
        height: main.height,
      }).toEqual({
        label: base.label,
        title: base.title,
        width: base.width,
        height: base.height,
      })
    })
  }
})
