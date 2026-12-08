// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import i18n from "@/lib/i18n"
import type { CliPathPort, CliPathStatus, McpClientsPort } from "@/lib/storage"
import { CliPathOperationError } from "@/lib/storage"
import { useConfirmStore } from "@/lib/confirm"
import { CliPathSettings } from "./settings-cli-path"

afterEach(cleanup)

const off: CliPathStatus = {
  state: "off",
  location: "/Users/p/.local/bin/amby",
  profile: "/Users/p/.zprofile",
}
const on: CliPathStatus = { ...off, state: "on" }

function port(overrides: Partial<CliPathPort> = {}): CliPathPort {
  return {
    available: true,
    status: vi.fn(async () => ({ status: off, isolatedProfile: false })),
    install: vi.fn(async () => on),
    remove: vi.fn(async () => off),
    ...overrides,
  }
}

const answer = async (yes: boolean) => {
  await waitFor(() => expect(useConfirmStore.getState().queue.length).toBe(1))
  const [question] = useConfirmStore.getState().queue
  useConfirmStore.getState().settle(question.id, yes ? "yes" : "dismissed")
  return question
}

describe("the amby command in Settings", () => {
  it.each([
    ["en", "PATH and MCP changes are unavailable in this test profile.", "Set up"],
    ["ru", "В тестовом профиле нельзя менять PATH и подключения MCP.", "Подключить"],
  ])("disables PATH and MCP changes with one explanation in %s", async (language, hint, setup) => {
    const p = port({ status: async () => ({ status: null, isolatedProfile: true }) })
    const clients: McpClientsPort = {
      available: true,
      status: vi.fn(),
      connect: vi.fn(),
      disconnect: vi.fn(),
    }
    await i18n.changeLanguage(language)
    try {
      render(<CliPathSettings port={p} vault="/test-vault" clientsPort={clients} />)
      await screen.findByText(hint)
      expect(screen.getAllByText(hint)).toHaveLength(1)
      expect(screen.queryByRole("alert")).toBeNull()
      const pathButton = screen.getByRole<HTMLButtonElement>("button", { name: setup })
      const buttons = screen.getAllByRole<HTMLButtonElement>("button")
      const switches = screen.getAllByRole<HTMLButtonElement>("switch")
      expect(buttons).toHaveLength(5)
      expect(switches).toHaveLength(4)
      expect(pathButton.disabled).toBe(true)
      for (const control of [...buttons, ...switches]) {
        expect(control.disabled).toBe(true)
        control.click()
      }
      expect(clients.status).not.toHaveBeenCalled()
      expect(clients.connect).not.toHaveBeenCalled()
      expect(clients.disconnect).not.toHaveBeenCalled()
      expect(p.install).not.toHaveBeenCalled()
      expect(p.remove).not.toHaveBeenCalled()
      expect(useConfirmStore.getState().queue).toHaveLength(0)
    } finally {
      cleanup()
      await i18n.changeLanguage("ru")
    }
  })

  it("names every change before setting it up, and does nothing when the question is declined", async () => {
    const p = port()
    render(<CliPathSettings port={p} />)
    fireEvent.click(await screen.findByRole("button", { name: "Подключить" }))
    const question = await answer(false)
    expect(question.description).toContain("/Users/p/.local/bin/amby")
    expect(question.description).toContain("/Users/p/.zprofile")
    await waitFor(() => expect(useConfirmStore.getState().queue).toHaveLength(0))
    expect(p.install).not.toHaveBeenCalled()
  })

  it("sets it up after a yes and offers to take it back", async () => {
    const p = port()
    render(<CliPathSettings port={p} />)
    fireEvent.click(await screen.findByRole("button", { name: "Подключить" }))
    await answer(true)
    expect(await screen.findByRole("button", { name: "Отключить" })).toBeTruthy()
    expect(screen.getByTestId("cli-path-state").textContent).toContain("amby --help")
    fireEvent.click(screen.getByRole("button", { name: "Отключить" }))
    await screen.findByRole("button", { name: "Подключить" })
    expect(p.remove).toHaveBeenCalledOnce()
  })

  it("leaves a foreign amby alone and offers no button", async () => {
    render(
      <CliPathSettings
        port={port({
          status: async () => ({ status: { ...off, state: "taken" }, isolatedProfile: false }),
        })}
      />,
    )
    expect((await screen.findByTestId("cli-path-state")).textContent).toMatch(/Имя занято/)
    expect(screen.queryByRole("button")).toBeNull()
  })

  it("shows a stable message, not raw text, when the change fails", async () => {
    const p = port({
      install: async () => {
        throw new CliPathOperationError("failed")
      },
    })
    render(<CliPathSettings port={p} />)
    fireEvent.click(await screen.findByRole("button", { name: "Подключить" }))
    await answer(true)
    expect((await screen.findByRole("alert")).textContent).toMatch(/Не удалось изменить PATH/)
  })

  it("is absent in the browser and in builds without a CLI", async () => {
    const { container, rerender } = render(
      <CliPathSettings port={{ ...port(), available: false }} />,
    )
    expect(container.textContent).toBe("")
    rerender(
      <CliPathSettings
        port={port({
          status: async () => ({
            status: { ...off, state: "unavailable" },
            isolatedProfile: false,
          }),
        })}
      />,
    )
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(container.textContent).toBe("")
  })
})
