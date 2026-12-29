// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { PluginSettingField } from "@/lib/modules/host/plugin-settings"

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({
    t: (key: string, options?: { ns?: string }) => (options?.ns === "p.one" ? key : "other ns"),
  }),
}))

import { DeclaredPluginSettings } from "./declared-plugin-settings"

afterEach(cleanup)

const fields: PluginSettingField[] = [
  { key: "grid", type: "toggle", label: "Grid", default: false },
  { key: "size", type: "number", label: "Size", default: 20, min: 8, max: 64 },
  { key: "font", type: "text", label: "Font", default: "Hand", scope: "device" },
]

async function draw(values: Record<string, unknown>) {
  const api = {
    values: vi.fn(async () => values),
    update: vi.fn(async () => {}),
  }
  await act(async () => {
    render(<DeclaredPluginSettings namespace="p.one" api={api} fields={fields} />)
  })
  return api
}

const commit = async (input: HTMLElement, value: string) => {
  await act(async () => {
    fireEvent.change(input, { target: { value } })
    fireEvent.blur(input)
  })
}

describe("DeclaredPluginSettings", () => {
  it("shows every field with its value and saves a change in the field's place", async () => {
    const api = await draw({ grid: false, size: 20, font: "Hand" })
    await act(async () => {
      fireEvent.click(screen.getByRole("switch"))
    })
    expect(api.update).toHaveBeenLastCalledWith("vault", { grid: true })

    await commit(screen.getByRole("textbox", { name: "Font" }), "Code")
    expect(api.update).toHaveBeenLastCalledWith("device", { font: "Code" })
    await commit(screen.getByRole("spinbutton", { name: "Size" }), "30")
    expect(api.update).toHaveBeenLastCalledWith("vault", { size: 30 })
  })

  it("puts fields under the headings they name, in the order of the first of each", async () => {
    const api = { values: vi.fn(async () => ({})), update: vi.fn(async () => {}) }
    const field = (key: string, section?: string): PluginSettingField => ({
      key,
      type: "toggle",
      label: key,
      default: false,
      section,
    })
    await act(async () => {
      render(
        <DeclaredPluginSettings
          namespace="p.one"
          api={api}
          fields={[field("a", "Look"), field("b", "Export"), field("c", "Look"), field("d")]}
        />,
      )
    })
    expect(screen.getAllByRole("heading").map((heading) => heading.textContent)).toEqual([
      "Look",
      "Export",
    ])
    expect(screen.getAllByRole("switch").map((input) => input.getAttribute("aria-label"))).toEqual([
      "a",
      "c",
      "b",
      "d",
    ])
  })

  it("does not save a number outside its limits", async () => {
    const api = await draw({ grid: false, size: 20, font: "Hand" })
    await commit(screen.getByRole("spinbutton", { name: "Size" }), "900")
    expect(api.update).not.toHaveBeenCalled()
    expect((screen.getByRole("spinbutton", { name: "Size" }) as HTMLInputElement).value).toBe("20")
  })
})
