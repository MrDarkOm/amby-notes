// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import i18n from "@/lib/i18n"
import { SyncPortError } from "@/lib/sync/sync-port"
import { SyncSettings } from "./sync-settings"
import { CONNECTED, DISCONNECTED, createFakePort } from "./fake-sync-port"

const state = vi.hoisted(() => ({ android: true, accepted: true }))

vi.mock("@/lib/platform", () => ({
  isMobileShell: () => state.android,
  isAndroidShell: () => state.android,
}))
vi.mock("@/lib/confirm", () => ({
  confirm: vi.fn(async () => state.accepted),
}))

const BUTTON = "Сбросить защищённое хранилище"

describe("Reset secure storage (Android)", () => {
  beforeEach(async () => {
    state.android = true
    state.accepted = true
    await i18n.changeLanguage("ru")
  })
  afterEach(cleanup)

  it("is offered only on Android", async () => {
    state.android = false
    const port = createFakePort({ status: async () => DISCONNECTED })
    render(<SyncSettings port={port} />)
    await screen.findByRole("combobox", { name: "Сервер" })
    expect(screen.queryByRole("button", { name: BUTTON })).toBeNull()
  })

  it("is reachable when sync is signed out and when the key store cannot be read", async () => {
    const port = createFakePort({
      status: async () => {
        throw new SyncPortError("keychain_unavailable")
      },
    })
    render(<SyncSettings port={port} />)
    expect(await screen.findByRole("button", { name: BUTTON })).toBeTruthy()
  })

  it("does nothing when the question is cancelled", async () => {
    state.accepted = false
    const port = createFakePort({ status: async () => CONNECTED })
    render(<SyncSettings port={port} />)
    fireEvent.click(await screen.findByRole("button", { name: BUTTON }))
    const { confirm } = await import("@/lib/confirm")
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1))
    expect(port.resetSecureStorage).not.toHaveBeenCalled()
  })

  it("resets once after a confirmation and says what to do next", async () => {
    const port = createFakePort({ status: async () => CONNECTED })
    render(<SyncSettings port={port} />)
    fireEvent.click(await screen.findByRole("button", { name: BUTTON }))
    await waitFor(() => expect(port.resetSecureStorage).toHaveBeenCalledTimes(1))
    expect((await screen.findByRole("status")).textContent).toMatch(/Войдите в синхронизацию/)
  })

  it("reloads the connection after a reset without reopening Settings", async () => {
    let connected = true
    const port = createFakePort({
      status: async () => (connected ? CONNECTED : DISCONNECTED),
      resetSecureStorage: async () => {
        connected = false
      },
    })
    render(<SyncSettings port={port} />)
    fireEvent.click(await screen.findByRole("button", { name: BUTTON }))
    expect(await screen.findByRole("combobox", { name: "Сервер" })).toBeTruthy()
  })

  it("shows a localized error and no raw text when the reset fails", async () => {
    const port = createFakePort({
      status: async () => CONNECTED,
      resetSecureStorage: async () => {
        throw new SyncPortError("keychain_unavailable")
      },
    })
    render(<SyncSettings port={port} />)
    fireEvent.click(await screen.findByRole("button", { name: BUTTON }))
    const alert = await screen.findByRole("alert")
    expect(alert.textContent).not.toMatch(/keychain_unavailable/)
  })
})
