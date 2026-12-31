import { afterEach, describe, expect, it, vi } from "vitest"
import { isWebTabPlatformSupported } from "./platform"

afterEach(() => vi.unstubAllEnvs())

describe("web tab host platforms", () => {
  // The values are Tauri's `TAURI_ENV_PLATFORM`: macOS is "darwin".
  it.each([
    ["darwin", true],
    ["windows", true],
    ["linux", false],
    ["android", false],
    ["ios", false],
  ])("on %s is %s", (platform, supported) => {
    vi.stubEnv("AMBY_SHELL_PLATFORM", platform)
    expect(isWebTabPlatformSupported()).toBe(supported)
  })
})
