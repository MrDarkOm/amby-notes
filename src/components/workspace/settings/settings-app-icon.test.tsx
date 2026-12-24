// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import i18n from "@/lib/i18n"

import type { AppIconPort, AppIconState } from "@/lib/storage/app-icon-port"
import { AppIconSettings } from "./settings-app-icon"

beforeAll(async () => {
  await i18n.changeLanguage("en")
})

afterEach(cleanup)

function createMockPort(initial: Partial<AppIconState> = {}): {
  port: AppIconPort
  getState: ReturnType<typeof vi.fn>
  setIcon: ReturnType<typeof vi.fn>
  syncTheme: ReturnType<typeof vi.fn>
  setCustomIcon: ReturnType<typeof vi.fn>
  clearCustomIcon: ReturnType<typeof vi.fn>
} {
  let state: AppIconState = {
    active: "default",
    appearance: "auto",
    effectiveTone: "dark",
    hasCustom: false,
    customPreviewDataUrl: null,
    persistence: "runtimeOnly",
    ...initial,
  }
  const getState = vi.fn(async () => state)
  const setIcon = vi.fn(
    async (iconId: AppIconState["active"], appearance: AppIconState["appearance"]) => {
      state = {
        ...state,
        active: iconId,
        appearance,
        effectiveTone: appearance === "auto" ? state.effectiveTone : appearance,
        persistence: "applied",
      }
      return state
    },
  )
  const syncTheme = vi.fn(async (tone: AppIconState["effectiveTone"]) => {
    state = { ...state, effectiveTone: state.appearance === "auto" ? tone : state.effectiveTone }
    return state
  })
  const setCustomIcon = vi.fn(async () => {
    state = {
      ...state,
      active: "custom",
      hasCustom: true,
      customPreviewDataUrl: "data:image/png;base64,AAAA",
      persistence: "applied",
    }
    return state
  })
  const clearCustomIcon = vi.fn(async () => {
    state = {
      ...state,
      active: "default",
      hasCustom: false,
      customPreviewDataUrl: null,
      persistence: "applied",
    }
    return state
  })
  return {
    port: { available: true, getState, setIcon, syncTheme, setCustomIcon, clearCustomIcon },
    getState,
    setIcon,
    syncTheme,
    setCustomIcon,
    clearCustomIcon,
  }
}

describe("AppIconSettings", () => {
  it("loads state, switches built-in presets, and toggles Auto / Light / Dark appearance", async () => {
    const { port, setIcon } = createMockPort({ active: "default", appearance: "auto" })
    render(<AppIconSettings port={port} />)

    const writerBtn = await screen.findByRole("button", { name: /Writer/i })
    fireEvent.click(writerBtn)

    await waitFor(() => expect(setIcon).toHaveBeenCalledWith("writer", "auto"))
    expect(writerBtn.getAttribute("aria-pressed")).toBe("true")

    const lightBtn = screen.getByRole("button", { name: /^Light$/i })
    fireEvent.click(lightBtn)

    await waitFor(() => expect(setIcon).toHaveBeenCalledWith("writer", "light"))
    expect(lightBtn.getAttribute("aria-pressed")).toBe("true")
    expect(writerBtn.querySelector("img")?.getAttribute("src")).toBe("/app-icons/writer.png")

    const darkBtn = screen.getByRole("button", { name: /^Dark$/i })
    fireEvent.click(darkBtn)

    await waitFor(() => expect(setIcon).toHaveBeenCalledWith("writer", "dark"))
    expect(writerBtn.querySelector("img")?.getAttribute("src")).toBe("/app-icons/writer-dark.png")
  })

  it("uploads, previews, and clears a custom app icon", async () => {
    const { port, setCustomIcon, clearCustomIcon } = createMockPort()
    const rasterize = vi.fn(async () => ({
      desktopPngBytes: [137, 80, 78, 71],
      macosPngBytes: [137, 80, 78, 71],
    }))
    render(<AppIconSettings port={port} rasterize={rasterize} />)

    const fileInput = screen.getByLabelText(/Choose image/i) as HTMLInputElement
    const file = new File(["fake"], "icon.png", { type: "image/png" })
    fireEvent.change(fileInput, { target: { files: [file] } })

    await waitFor(() => expect(setCustomIcon).toHaveBeenCalledTimes(1))
    expect(screen.getByRole("button", { name: /^Custom$/i }).getAttribute("aria-pressed")).toBe(
      "true",
    )

    const removeBtn = screen.getByRole("button", { name: /Remove custom/i })
    fireEvent.click(removeBtn)

    await waitFor(() => expect(clearCustomIcon).toHaveBeenCalledTimes(1))
    expect(screen.queryByRole("button", { name: /Remove custom/i })).toBeNull()
  })

  it("shows an error alert when custom image decoding fails", async () => {
    const { port } = createMockPort()
    const rasterize = vi.fn(async () => {
      throw new Error("imageDecodeFailed")
    })
    render(<AppIconSettings port={port} rasterize={rasterize} />)

    const fileInput = screen.getByLabelText(/Choose image/i) as HTMLInputElement
    const file = new File(["bad"], "bad.png", { type: "image/png" })
    fireEvent.change(fileInput, { target: { files: [file] } })

    const alert = await screen.findByRole("alert")
    expect(alert.textContent).toMatch(/Could not read that image/i)
  })
})
