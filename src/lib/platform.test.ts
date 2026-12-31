import { afterEach, describe, expect, it, vi } from "vitest"
import { isContextMenuPress, isMobileShell } from "./platform"

const ANDROID_WEBVIEW =
  "Mozilla/5.0 (Linux; Android 14; sdk_gphone64_arm64 Build/UE1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/133.0.0.0 Mobile Safari/537.36"
const IPHONE_WEBVIEW =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148"
const MAC_WEBVIEW =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15"
const WINDOWS_WEBVIEW =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36 Edg/133.0.0.0"
const LINUX_WEBVIEW =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15"

function withUserAgent(userAgent: string | undefined) {
  vi.stubGlobal("navigator", userAgent === undefined ? undefined : { userAgent })
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe("isMobileShell", () => {
  it.each(["android", "ios"])("honours a %s build with a desktop user agent", (target) => {
    vi.stubEnv("AMBY_SHELL_PLATFORM", target)
    withUserAgent(MAC_WEBVIEW)
    expect(isMobileShell()).toBe(true)
  })

  it.each(["windows", "linux", "darwin"])(
    "honours a %s build with a phone user agent",
    (target) => {
      vi.stubEnv("AMBY_SHELL_PLATFORM", target)
      withUserAgent(ANDROID_WEBVIEW)
      expect(isMobileShell()).toBe(false)
    },
  )

  it("is true in an Android WebView", () => {
    withUserAgent(ANDROID_WEBVIEW)
    expect(isMobileShell()).toBe(true)
  })

  it("is true in an iPhone or iPad WebView", () => {
    withUserAgent(IPHONE_WEBVIEW)
    expect(isMobileShell()).toBe(true)
    withUserAgent(IPHONE_WEBVIEW.replace("iPhone", "iPad"))
    expect(isMobileShell()).toBe(true)
  })

  it.each([MAC_WEBVIEW, WINDOWS_WEBVIEW, LINUX_WEBVIEW])(
    "is false on a desktop shell (%s)",
    (ua) => {
      withUserAgent(ua)
      expect(isMobileShell()).toBe(false)
    },
  )

  it("is false where there is no navigator", () => {
    withUserAgent(undefined)
    expect(isMobileShell()).toBe(false)
  })
})

describe("isContextMenuPress", () => {
  const press = (platform: string, button: number, ctrlKey: boolean) => {
    vi.stubGlobal("navigator", { platform })
    return isContextMenuPress({ button, ctrlKey })
  }

  it.each(["MacIntel", "Win32", "Linux x86_64"])("is the right button on %s", (platform) => {
    expect(press(platform, 2, false)).toBe(true)
    expect(press(platform, 0, false)).toBe(false)
  })

  it("is Ctrl and a click on macOS only", () => {
    expect(press("MacIntel", 0, true)).toBe(true)
    expect(press("Win32", 0, true)).toBe(false)
    expect(press("Linux x86_64", 0, true)).toBe(false)
  })
})
