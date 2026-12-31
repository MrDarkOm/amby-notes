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

  it("does not roll back a newer save when an earlier save for the same key rejects", async () => {
    let rejectFirst!: (reason?: unknown) => void
    const first = new Promise<void>((_, reject) => {
      rejectFirst = reject
    })
    let call = 0
    const api = {
      values: vi.fn(async () => ({ grid: false, size: 20, font: "Hand" })),
      update: vi.fn(() => (++call === 1 ? first : Promise.resolve())),
    }
    await act(async () => {
      render(<DeclaredPluginSettings namespace="p.one" api={api} fields={fields} />)
    })

    const toggle = screen.getByRole("switch")
    await act(async () => {
      fireEvent.click(toggle) // 1: false -> true (will reject with previous=false)
    })
    await act(async () => {
      fireEvent.click(toggle) // 2: true -> false (resolves)
    })
    await act(async () => {
      fireEvent.click(toggle) // 3: false -> true (resolves)
    })
    expect(toggle.getAttribute("aria-checked")).toBe("true")
    await act(async () => {
      rejectFirst(new Error("late failure"))
      await Promise.resolve()
    })

    // Must stay true, not roll back to the stale previous value (false) from save #1,
    // and must not show the error banner for a superseded failure.
    expect(toggle.getAttribute("aria-checked")).toBe("true")
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("shows the error banner and rolls back when the latest save rejects", async () => {
    const api = {
      values: vi.fn(async () => ({ grid: false, size: 20, font: "Hand" })),
      update: vi.fn(() => Promise.reject(new Error("save failed"))),
    }
    await act(async () => {
      render(<DeclaredPluginSettings namespace="p.one" api={api} fields={fields} />)
    })

    const toggle = screen.getByRole("switch")
    await act(async () => {
      fireEvent.click(toggle)
      await Promise.resolve()
    })

    expect(toggle.getAttribute("aria-checked")).toBe("false")
    expect(screen.getByRole("alert")).toBeTruthy()
  })

  /** Each call of `update` waits until the test settles it. */
  async function drawHeld() {
    const calls: { resolve: () => void; reject: (reason: Error) => void }[] = []
    const api = {
      values: vi.fn(async () => ({ grid: false, size: 20, font: "Hand" })),
      update: vi.fn(() => new Promise<void>((resolve, reject) => calls.push({ resolve, reject }))),
    }
    await act(async () => {
      render(<DeclaredPluginSettings namespace="p.one" api={api} fields={fields} />)
    })
    return calls
  }
  const size = () => (screen.getByRole("spinbutton", { name: "Size" }) as HTMLInputElement).value
  const changeSize = (value: string) =>
    commit(screen.getByRole("spinbutton", { name: "Size" }), value)

  it("goes back to the saved value when two quick saves both fail", async () => {
    const calls = await drawHeld()
    await changeSize("30")
    await changeSize("40")
    await act(async () => calls[0]!.reject(new Error("first")))
    await act(async () => calls[1]!.reject(new Error("second")))
    expect(size()).toBe("20")
  })

  it("goes back to the earlier save that succeeded, not to the value before it", async () => {
    const calls = await drawHeld()
    await changeSize("30")
    await changeSize("40")
    await act(async () => calls[0]!.resolve())
    await act(async () => calls[1]!.reject(new Error("second")))
    expect(size()).toBe("30")
  })

  it("shows an earlier save that succeeds after the latest one has failed", async () => {
    const calls = await drawHeld()
    await changeSize("30")
    await changeSize("40")
    await act(async () => calls[1]!.reject(new Error("second")))
    await act(async () => calls[0]!.resolve())
    expect(size()).toBe("30")
  })
})
