// @vitest-environment happy-dom
import { useState } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { ConfirmDialogHost } from "@/components/confirm-dialog-host"
import i18n from "@/lib/i18n"
import { installBundledPlugin, isModuleInstalled } from "@/lib/modules/global-registry"
import { moduleHost } from "@/lib/modules/host/module-host"
import { PluginsTab } from "./settings-plugins"

function renderTab(initial: string[] = []) {
  const change = vi.fn()
  function Harness() {
    const [active, setActive] = useState(initial)
    return (
      <>
        <PluginsTab
          activeModules={active}
          selectedId="creative"
          onSelectedChange={() => undefined}
          onModuleEnabledChange={(id, enabled) => {
            change(id, enabled)
            setActive((current) =>
              enabled ? [...current, id] : current.filter((entry) => entry !== id),
            )
          }}
        />
        <ConfirmDialogHost />
      </>
    )
  }
  render(<Harness />)
  return change
}

beforeEach(async () => {
  localStorage.clear()
  await i18n.changeLanguage("en")
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe("Plugins settings", () => {
  it("lists the installed Workshop and switches it on and off", async () => {
    vi.spyOn(moduleHost, "loadInstalledModule").mockResolvedValue({
      manifest: {
        formatVersion: 1,
        id: "amby.creative",
        name: "Creative Studio",
        version: "0.1.10",
        publisher: "Amby",
        kind: "official",
        apiVersion: 1,
        minAppVersion: "0.1.10",
        permissions: [],
      },
      settings: () => <div data-testid="creative-plugin-settings">Plugin settings body</div>,
      activate: () => {},
    })
    await installBundledPlugin("creative")
    const change = renderTab()
    const toggle = await screen.findByRole("switch", { name: "Creative Studio" })
    expect(toggle.getAttribute("aria-checked")).toBe("false")
    fireEvent.click(toggle)
    await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("true"))
    expect(await screen.findByTestId("creative-plugin-settings")).toBeTruthy()
    fireEvent.click(toggle)
    await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("false"))
    expect(change.mock.calls).toEqual([
      ["creative", true],
      ["creative", false],
    ])
  })

  it("keeps the plugin on when removal is cancelled and removes it when confirmed", async () => {
    await installBundledPlugin("creative")
    const change = renderTab(["creative"])
    const remove = await screen.findByRole("button", { name: "Remove" })
    fireEvent.click(remove)
    const dialog = await screen.findByRole("alertdialog")
    expect(within(dialog).getByText(/files stay in the vault.*reinstall/i)).toBeTruthy()
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }))
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    expect(await isModuleInstalled("creative")).toBe(true)
    expect(change).not.toHaveBeenCalled()

    fireEvent.click(remove)
    fireEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Remove" }),
    )
    await screen.findByText("No plugins installed.")
    expect(change).toHaveBeenCalledWith("creative", false)
    expect(await isModuleInstalled("creative")).toBe(false)
  })

  it("installs the Workshop from the store and enables it in this workspace", async () => {
    const change = renderTab(["creative"])
    await screen.findByText("No plugins installed.")
    expect(screen.queryByRole("switch", { name: "Creative Studio" })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Plugin Store" }))
    const store = within(await screen.findByRole("dialog", { name: "Plugin Store" }))
    expect(store.getByText("Creative Studio")).toBeTruthy()
    expect(store.getByText(/Amby/)).toBeTruthy()
    fireEvent.click(store.getByRole("button", { name: "Install" }))
    expect(await store.findByRole("button", { name: "Installed" })).toHaveProperty("disabled", true)
    expect(await isModuleInstalled("creative")).toBe(true)
    expect(change).toHaveBeenCalledWith("creative", true)
  })
})
