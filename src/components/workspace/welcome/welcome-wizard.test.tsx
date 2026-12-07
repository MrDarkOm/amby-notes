// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import i18n from "@/lib/i18n"
import { unavailableSyncPort, type SyncPort } from "@/lib/sync/sync-port"
import { createFakePort } from "../sync/fake-sync-port"
import { DEFAULT_PREFS, type AppPreferences } from "../app-config"
import { useSettingsStore } from "../use-settings-store"
import { WelcomeWizard } from "./welcome-wizard"

const syncState = vi.hoisted(() => ({ port: null as SyncPort | null }))

vi.mock("../vault/empty-state-header", () => ({ EmptyStateHeader: () => null }))
vi.mock("@/lib/sync/sync-port", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/sync/sync-port")>()
  return { ...actual, resolveSyncPort: () => syncState.port ?? actual.unavailableSyncPort }
})

const setPrefs = vi.fn(async (patch: Partial<AppPreferences>) => {
  useSettingsStore.setState((state) => ({ prefs: { ...state.prefs, ...patch } }))
})

beforeEach(async () => {
  await i18n.changeLanguage("en")
  syncState.port = unavailableSyncPort
  setPrefs.mockClear()
  useSettingsStore.setState({ prefs: { ...DEFAULT_PREFS, language: "en" }, setPrefs })
})
afterEach(cleanup)

const button = (name: string) => screen.getByRole("button", { name })

describe("welcome wizard", () => {
  it("starts with the language labelled in itself and opens with the default look applied", () => {
    render(<WelcomeWizard />)
    expect(screen.getByRole("heading", { name: "Choose a language" })).toBeTruthy()
    const names = [
      "Русский",
      "English",
      "Deutsch",
      "Español",
      "Français",
      "Italiano",
      "Polski",
      "Português (Brasil)",
      "Türkçe",
      "Українська",
      "日本語",
      "简体中文",
      "한국어",
    ]
    expect(screen.getAllByRole("radio")).toHaveLength(names.length)
    for (const name of names) expect(screen.getByRole("radio", { name })).toBeTruthy()
    expect(setPrefs).toHaveBeenCalledWith({ theme: "system", accent: "rose" })
  })

  it("uses the full start-screen panel for the wizard and its navigation", () => {
    render(<WelcomeWizard />)
    const panel = screen.getByRole("main")
    expect(panel.classList.contains("amby-startup-panel")).toBe(true)
    expect(panel.parentElement?.classList.contains("amby-startup-content")).toBe(true)
    expect(panel.querySelector("footer")?.classList.contains("mt-auto")).toBe(true)
  })

  it("skip finishes immediately with the standard set, system theme, rose accent and no sync", () => {
    render(<WelcomeWizard />)
    fireEvent.click(button("Skip"))
    expect(setPrefs).toHaveBeenLastCalledWith({
      theme: "system",
      accent: "rose",
      onboarding: {
        completed: true,
        starter: "standard",
        syncOfferPending: false,
      },
    })
  })

  it("walks language, preset, appearance and sync, and records the chosen set", () => {
    render(<WelcomeWizard />)
    fireEvent.click(screen.getByRole("radio", { name: "Русский" }))
    expect(setPrefs).toHaveBeenCalledWith({ language: "ru" })
    void i18n.changeLanguage("en")
    fireEvent.click(button("Next"))

    expect(screen.getByRole("heading", { name: "Where to start" })).toBeTruthy()
    expect(screen.getByRole("radio", { name: /Minimal/ })).toBeTruthy()
    expect(screen.getByRole("radio", { name: /Standard/ })).toBeTruthy()
    fireEvent.click(screen.getByRole("radio", { name: /Writer/ }))
    fireEvent.click(button("Next"))

    expect(screen.getByRole("heading", { name: "Appearance" })).toBeTruthy()
    fireEvent.click(screen.getByRole("radio", { name: "Dark" }))
    expect(setPrefs).toHaveBeenCalledWith({ theme: "dark" })
    fireEvent.click(screen.getByRole("radio", { name: "Teal" }))
    expect(setPrefs).toHaveBeenCalledWith({ accent: "teal" })
    fireEvent.click(screen.getByRole("radio", { name: "Catppuccin" }))
    expect(setPrefs).toHaveBeenCalledWith({ theme: "catppuccin" })
    fireEvent.click(screen.getByRole("radio", { name: "Match the system" }))
    expect(setPrefs).toHaveBeenLastCalledWith({ theme: "catppuccin:system" })
    fireEvent.click(screen.getByRole("radio", { name: "Material Gruvbox" }))
    expect(setPrefs).toHaveBeenLastCalledWith({ theme: "gruvbox:system" })
    expect(
      screen.getByRole("radio", { name: "Match the system" }).getAttribute("aria-checked"),
    ).toBe("true")
    fireEvent.click(button("Next"))

    expect(screen.getByRole("heading", { name: "Sync" })).toBeTruthy()
    expect(screen.getByText("Sync is available only in the desktop app.")).toBeTruthy()
    fireEvent.click(button("Without sync"))
    expect(setPrefs).toHaveBeenLastCalledWith({
      onboarding: {
        completed: true,
        starter: "writer",
        syncOfferPending: false,
      },
    })
  })

  it("connects sync using the fake sync port double and finishes with syncOfferPending true", async () => {
    const fakePort = createFakePort()
    syncState.port = fakePort
    render(<WelcomeWizard />)
    fireEvent.click(button("Next"))
    fireEvent.click(screen.getByRole("radio", { name: /Minimal/ }))
    fireEvent.click(button("Next"))
    fireEvent.click(button("Next"))

    expect(screen.getByRole("heading", { name: "Sync" })).toBeTruthy()
    fireEvent.click(button("Sign in or create an account"))

    await screen.findByText("Server available")
    fireEvent.change(screen.getByLabelText("User name"), { target: { value: "fake-user" } })
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "fake-test-passphrase-not-real" },
    })
    fireEvent.click(button("Sign in"))

    await waitFor(() => expect(fakePort.signIn).toHaveBeenCalledTimes(1))
    expect(await screen.findByRole("status")).toBeTruthy()
    fireEvent.click(button("Start working"))
    expect(setPrefs).toHaveBeenLastCalledWith({
      onboarding: {
        completed: true,
        starter: "minimal",
        syncOfferPending: true,
      },
    })
  })

  it("goes back a step and keeps the choice", () => {
    render(<WelcomeWizard />)
    fireEvent.click(button("Next"))
    fireEvent.click(screen.getByRole("radio", { name: /Minimal/ }))
    fireEvent.click(button("Next"))
    fireEvent.click(button("Back"))
    expect(screen.getByRole("radio", { name: /Minimal/ }).getAttribute("aria-checked")).toBe("true")
  })
})
