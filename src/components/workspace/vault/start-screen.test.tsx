// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { StartScreen } from "./start-screen"

vi.mock("./empty-state-header", () => ({ EmptyStateHeader: () => null }))
vi.mock("./vault-manager", () => ({
  VaultManager: () => <div data-testid="vault-manager" />,
}))

afterEach(cleanup)

it("uses the same full panel for loading and for the vault picker", () => {
  const props = {
    vaults: [],
    onSelect: vi.fn(),
    onOpenVault: vi.fn(),
    onRename: vi.fn(),
    onDelete: vi.fn(),
    onMove: vi.fn(),
    onRevealVault: vi.fn(async () => {}),
  }
  const { rerender } = render(<StartScreen {...props} loading />)
  const panel = screen.getByRole("main")
  expect(panel.classList.contains("amby-startup-panel")).toBe(true)
  expect(panel.parentElement?.classList.contains("amby-startup-content")).toBe(true)
  expect(panel.contains(screen.getByRole("status"))).toBe(true)
  expect(screen.queryByTestId("vault-manager")).toBeNull()

  rerender(<StartScreen {...props} />)
  expect(screen.getByRole("main")).toBe(panel)
  expect(panel.contains(screen.getByTestId("vault-manager"))).toBe(true)
  expect(screen.queryByRole("status")).toBeNull()
})
