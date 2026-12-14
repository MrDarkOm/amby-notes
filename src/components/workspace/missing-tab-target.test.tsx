// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import "@/lib/i18n"
import { MissingTabTarget } from "./missing-tab-target"
import { useTabsStore } from "./use-tabs-store"

afterEach(cleanup)

it("names the missing folder and closes its tab", () => {
  const closeTab = vi.fn()
  useTabsStore.setState({ closeTab })
  render(<MissingTabTarget tabKey="t1" title="Языки" />)
  expect(screen.getByRole("status").textContent).toContain("Языки")
  fireEvent.click(screen.getByRole("button"))
  expect(closeTab).toHaveBeenCalledWith("t1")
})
