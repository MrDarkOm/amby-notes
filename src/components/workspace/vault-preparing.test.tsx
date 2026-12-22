// @vitest-environment happy-dom
import { act, cleanup, render, screen } from "@testing-library/react"
import { afterEach, expect, it } from "vitest"

import i18n from "@/lib/i18n"
import { useVaultStore } from "./use-vault-store"
import { VaultPreparing } from "./vault-preparing"

afterEach(() => {
  cleanup()
  useVaultStore.setState({ preparing: null })
})

it("shows how many notes are ready while a large vault is prepared, then goes away", async () => {
  await i18n.changeLanguage("en")
  render(<VaultPreparing />)
  expect(screen.queryByRole("progressbar")).toBeNull()

  act(() => useVaultStore.setState({ preparing: { done: 640, total: 3000 } }))
  const bar = screen.getByRole("progressbar", { name: "Preparing the vault for its first opening" })
  expect(bar.getAttribute("aria-valuenow")).toBe("640")
  expect(bar.getAttribute("aria-valuemax")).toBe("3000")
  expect(screen.getByText("Notes ready: 640 of 3000")).toBeTruthy()

  act(() => useVaultStore.setState({ preparing: null }))
  expect(screen.queryByRole("progressbar")).toBeNull()
})

it("stays hidden for a small vault, which is ready at once", () => {
  useVaultStore.setState({ preparing: { done: 0, total: 40 } })
  render(<VaultPreparing />)
  expect(screen.queryByRole("progressbar")).toBeNull()
})
