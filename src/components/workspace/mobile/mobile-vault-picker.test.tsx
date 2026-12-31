// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import "@/lib/i18n"
import { androidVaultAccess, pickAndroidVault, StorageOperationError } from "@/lib/storage"
vi.mock("@/lib/storage", async (original) => ({
  ...(await original<typeof import("@/lib/storage")>()),
  androidVaultAccess: vi.fn(),
  pickAndroidVault: vi.fn(),
}))
import { useOverlaysStore } from "../use-overlays-store"
import { useVaultStore } from "../use-vault-store"
import { MobileVaultPicker, MobileVaultsSheetContent } from "./mobile-vault-picker"
import { useMobileShellStore } from "./use-mobile-shell-store"

describe("MobileVaultPicker", () => {
  const loadVault = vi.fn(async (_path: string) => {})
  const onOpenVault = vi.fn(async () => {})
  const close = vi.fn()

  beforeEach(() => {
    loadVault.mockClear()
    onOpenVault.mockClear()
    close.mockClear()
    useMobileShellStore.getState().reset()
    useVaultStore.setState({
      vault: "/vault/current",
      vaults: [
        { id: "current", name: "Current vault", path: "/vault/current" },
        { id: "other", name: "Other vault", path: "/vault/other" },
        { id: "detached", name: "Detached vault", path: "/vault/detached", detached: true },
      ],
    })
    useOverlaysStore.setState({ vaultManagerOpen: false })
  })

  afterEach(() => cleanup())

  it("opens the vault card over the drawer when tapped", () => {
    render(<MobileVaultPicker close={close} />)
    const trigger = document.querySelector<HTMLButtonElement>("[data-mobile-vault]")!
    expect(trigger.textContent).toContain("Current vault")
    fireEvent.click(trigger)
    expect(close).not.toHaveBeenCalled()
    expect(screen.getByRole("button", { name: "Other vault" })).toBeTruthy()
  })

  it("displays the active Android private vault once across path aliases", () => {
    const suffix = "/local.amby.spike/no_backup/Amby/vaults/Amby"
    const path = "/data/data" + suffix
    useVaultStore.setState({
      vault: path,
      vaults: [
        { id: "old", name: "Alias", path: "/data/user/0" + suffix },
        { id: "active", name: "Current", path },
        { id: "other", name: "Separate", path: "/data/user/10" + suffix },
      ],
    })
    render(
      <MobileVaultsSheetContent loadVault={loadVault} onOpenVault={onOpenVault} onClose={close} />,
    )
    expect(screen.queryByRole("button", { name: "Alias" })).toBeNull()
    expect(screen.getByRole("button", { name: "Current" })).toBeTruthy()
    expect(screen.getByRole("button", { name: "Separate" })).toBeTruthy()
    expect(useVaultStore.getState().vaults).toHaveLength(3)
  })

  it("shows the current vault and switches to an attached vault", () => {
    render(
      <MobileVaultsSheetContent loadVault={loadVault} onOpenVault={onOpenVault} onClose={close} />,
    )

    expect(screen.getByRole("button", { name: "Current vault" })).toBeTruthy()
    expect(screen.getByRole("button", { name: "Other vault" })).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Detached vault" })).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: "Other vault" }))

    expect(close).toHaveBeenCalledOnce()
    expect(loadVault).toHaveBeenCalledOnce()
    expect(loadVault).toHaveBeenCalledWith("/vault/other")
  })

  it("keeps an active detached vault selectable and does not reload it", () => {
    useVaultStore.setState({ vault: "/vault/detached" })
    render(
      <MobileVaultsSheetContent loadVault={loadVault} onOpenVault={onOpenVault} onClose={close} />,
    )

    const detachedBtn = screen.getByRole("button", { name: "Detached vault" })
    fireEvent.click(detachedBtn)

    expect(close).not.toHaveBeenCalled()
    expect(loadVault).not.toHaveBeenCalled()
  })

  it("requests access only on a deliberate tap and retries a saved shared folder after denial", async () => {
    vi.stubGlobal("navigator", { userAgent: "Android" })
    try {
      const path = "/storage/emulated/0/Documents/Work"
      useVaultStore.setState({ vaults: [{ id: "shared", path, name: "Work" }] })
      vi.mocked(androidVaultAccess).mockResolvedValueOnce(false).mockResolvedValueOnce(true)
      render(
        <MobileVaultsSheetContent
          loadVault={loadVault}
          onOpenVault={onOpenVault}
          onClose={close}
        />,
      )
      expect(androidVaultAccess).not.toHaveBeenCalled()
      const button = screen.getByRole("button", { name: "Work" })
      fireEvent.click(button)
      await screen.findByTestId("notice-line")
      expect(androidVaultAccess).toHaveBeenCalledWith(true)
      expect(loadVault).not.toHaveBeenCalled()
      expect(close).not.toHaveBeenCalled()
      fireEvent.click(button)
      await waitFor(() => expect(loadVault).toHaveBeenCalledWith(path))
      expect(close).toHaveBeenCalledOnce()
      expect(pickAndroidVault).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it("keeps the Android sheet open on refusal or cancellation and loads only the accepted folder", async () => {
    vi.stubGlobal("navigator", { userAgent: "Android" })
    try {
      vi.mocked(pickAndroidVault)
        .mockRejectedValueOnce(new StorageOperationError("alreadyExists", "private detail"))
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce("/storage/emulated/0/Notes")
      render(
        <MobileVaultsSheetContent
          loadVault={loadVault}
          onOpenVault={onOpenVault}
          onClose={close}
        />,
      )
      const button = document.querySelector<HTMLButtonElement>(
        "[data-mobile-action='pick-vault-folder']",
      )!
      fireEvent.click(button)
      expect((await screen.findByTestId("notice-line")).textContent).not.toContain("private detail")
      fireEvent.click(button)
      await waitFor(() => expect(button.disabled).toBe(false))
      expect(screen.queryByTestId("notice-line")).toBeNull()
      expect(close).not.toHaveBeenCalled()
      expect(loadVault).not.toHaveBeenCalled()
      fireEvent.click(button)
      await waitFor(() => expect(loadVault).toHaveBeenCalledWith("/storage/emulated/0/Notes"))
      expect(close).toHaveBeenCalledOnce()
      expect(onOpenVault).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it("closes the sheet and opens vault management or folder picker", () => {
    render(
      <MobileVaultsSheetContent loadVault={loadVault} onOpenVault={onOpenVault} onClose={close} />,
    )

    fireEvent.click(
      document.querySelector<HTMLButtonElement>("[data-mobile-action='pick-vault-folder']")!,
    )
    expect(close).toHaveBeenCalledTimes(1)
    expect(onOpenVault).toHaveBeenCalledOnce()

    fireEvent.click(
      document.querySelector<HTMLButtonElement>("[data-mobile-action='manage-vaults']")!,
    )
    expect(close).toHaveBeenCalledTimes(2)
    expect(useOverlaysStore.getState().vaultManagerOpen).toBe(true)
    expect(loadVault).not.toHaveBeenCalled()
  })
})
