// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { StartScreen } from "./start-screen"

vi.mock("./empty-state-header", () => ({ EmptyStateHeader: () => <header /> }))
vi.mock("./vault-manager", () => ({
  VaultManager: () => <div data-testid="vault-manager" />,
}))

afterEach(cleanup)

it("keeps only the window header until startup resolves, then shows the vault picker", () => {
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
  const header = screen.getByRole("banner")
  expect(screen.queryByRole("main")).toBeNull()
  expect(screen.queryByRole("status")).toBeNull()
  expect(screen.queryByTestId("vault-manager")).toBeNull()

  rerender(<StartScreen {...props} />)
  expect(screen.getByRole("banner")).toBe(header)
  const panel = screen.getByRole("main")
  expect(panel.classList.contains("amby-startup-panel")).toBe(true)
  expect(panel.contains(screen.getByTestId("vault-manager"))).toBe(true)
})
