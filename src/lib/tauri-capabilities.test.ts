import { describe, expect, it } from "vitest"
import defaultCapability from "../../src-tauri/capabilities/default.json"
import desktopCapability from "../../src-tauri/capabilities/main-desktop.json"
import mobileCapability from "../../src-tauri/capabilities/main-mobile.json"
import noteWindowCapability from "../../src-tauri/capabilities/note-window.json"

const DESKTOP = ["macOS", "windows", "linux"]
const ANDROID_FORBIDDEN = [
  /^updater:/u,
  /^process:/u,
  /^dialog:/u,
  /^core:window:allow-(minimize|maximize|unmaximize|toggle-maximize|set-size|center|start-dragging|set-fullscreen|set-effects|set-theme|get-all-windows|show|set-focus|unminimize)$/u,
  /^core:webview:allow-create-webview-window$/u,
]

/** The permissions the main window receives on one platform. */
function mainPermissions(platform: string): string[] {
  return [defaultCapability, desktopCapability, mobileCapability]
    .filter(
      (capability) =>
        (capability as { platforms?: string[] }).platforms?.includes(platform) ?? true,
    )
    .flatMap((capability) => capability.permissions)
}

describe("Tauri window capabilities", () => {
  const desktopMain = mainPermissions("macOS")

  it("allows the autosave-aware close lifecycle only for application windows", () => {
    expect(defaultCapability.windows).toEqual(["main"])
    expect(desktopCapability.windows).toEqual(["main"])
    expect(noteWindowCapability.windows).toEqual(["note-*"])
    expect(desktopMain).toContain("core:window:allow-show")
    expect(desktopMain).toContain("core:window:allow-set-focus")
    expect(desktopMain).toContain("core:window:allow-unminimize")
    for (const permissions of [desktopMain, noteWindowCapability.permissions]) {
      expect(permissions).not.toContain("core:webview:allow-print")
      expect(permissions).not.toContain("core:webview:allow-create-webview-window")
    }
    expect(desktopMain).toContain("core:resources:allow-close")
    expect(desktopMain).toContain("process:allow-restart")
    expect(desktopMain).toContain("core:app:allow-version")
    expect(noteWindowCapability.permissions).not.toContain("process:allow-restart")

    for (const permissions of [desktopMain, noteWindowCapability.permissions]) {
      expect(permissions).toContain("core:window:allow-close")
      expect(permissions).toContain("core:window:allow-destroy")
    }
  })

  it("allows the window material only in the main window", () => {
    expect(desktopMain).toContain("core:window:allow-set-effects")
    expect(noteWindowCapability.permissions).not.toContain("core:window:allow-set-effects")
  })

  it("allows the two updater steps only in the main window", () => {
    expect(desktopMain.filter((permission) => permission.startsWith("updater:"))).toEqual([
      "updater:allow-download",
      "updater:allow-install",
    ])
    expect(
      noteWindowCapability.permissions.some((permission) => permission.startsWith("updater:")),
    ).toBe(false)
  })

  // Window management, the updater, restart and the file pickers exist only on desktop
  // (`cfg(desktop)`); detached note windows too. Android is granted none of them.
  it("scopes desktop-only permissions to desktop platforms", () => {
    expect((desktopCapability as { platforms?: string[] }).platforms).toEqual(DESKTOP)
    expect((noteWindowCapability as { platforms?: string[] }).platforms).toEqual(DESKTOP)
    expect((defaultCapability as { platforms?: string[] }).platforms).toBeUndefined()
    const android = mainPermissions("android")
    expect(android.length).toBeGreaterThan(0)
    for (const permission of android) {
      for (const pattern of ANDROID_FORBIDDEN) expect(permission).not.toMatch(pattern)
    }
    expect(android).toContain("core:event:default")
    expect(android.length).toBeLessThan(desktopMain.length)
  })

  // The phone shell handles Android Back in JS (`onBackButtonPress`, use-android-back.ts). Without
  // the listener permission the registration is refused and every Back press sends the app to the
  // background, even with a panel, sheet or the keyboard open. The desktop has no Back button.
  it("lets the Android main window listen for the Back button, and only there", () => {
    const android = mainPermissions("android")
    expect(android).toContain("core:app:allow-register-listener")
    expect(android).toContain("core:app:allow-remove-listener")
    for (const permissions of [
      desktopMain,
      mainPermissions("iOS"),
      noteWindowCapability.permissions,
    ]) {
      expect(permissions).not.toContain("core:app:allow-register-listener")
      expect(permissions).not.toContain("core:app:allow-remove-listener")
    }
  })

  // Opening a note's attachment or a web address is done by Amby's own commands
  // (`open_attachment`, `open_web_address`), which check the file type, the folder and the
  // address themselves. No window may be given a plugin that opens arbitrary paths, runs
  // programs, or reads and writes files or the network on its own.
  it("gives no window a permission to open, run, read or fetch on its own", () => {
    for (const permissions of [
      desktopMain,
      mainPermissions("android"),
      noteWindowCapability.permissions,
    ]) {
      for (const permission of permissions) {
        expect(permission, permission).not.toMatch(/^(opener|shell|fs|http|os|process:allow-exit)/u)
        expect(permission, permission).not.toMatch(/allow-open-path|allow-open-url|allow-execute/u)
      }
    }
  })
})
