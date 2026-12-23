// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import "@/lib/i18n"
import { useSettingsStore } from "../use-settings-store"
import { DocumentAreaControls } from "./document-area-controls"
import { formatRedoShortcut, formatShortcut } from "../keyboard-shortcuts"

afterEach(() => {
  cleanup()
  const editor = useSettingsStore.getState().prefs.editor
  useSettingsStore.setState({
    prefs: { ...useSettingsStore.getState().prefs, editor: { ...editor, showAreaControls: true } },
  })
})

const base = { wordCount: 12, onUndo: vi.fn(), onRedo: vi.fn() }

describe("the note's floating bar, drawn by the shared bar", () => {
  it("shows when the note changed and its words, then undo, redo, lock and settings", () => {
    render(<DocumentAreaControls {...base} docModified="12:00" onToggleLock={vi.fn()} />)
    expect(screen.getByText("12:00")).toBeTruthy()
    expect(screen.getByText("12 сл.")).toBeTruthy()
    for (const title of [
      `Отменить (${formatShortcut("Mod+Z")})`,
      `Повторить (${formatRedoShortcut()})`,
      "Режим просмотра",
      "Настройки",
    ]) {
      expect(screen.getByRole("button", { name: title })).toBeTruthy()
    }
  })

  it("takes undo and redo away while the note is locked and says how to unlock it", () => {
    const toggle = vi.fn()
    render(<DocumentAreaControls {...base} isLocked onToggleLock={toggle} />)
    expect(
      screen.queryByRole("button", { name: `Отменить (${formatShortcut("Mod+Z")})` }),
    ).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Режим редактирования" }))
    expect(toggle).toHaveBeenCalledTimes(1)
  })

  it("has no lock button without a lock to toggle", () => {
    render(<DocumentAreaControls {...base} />)
    expect(screen.queryByRole("button", { name: "Режим просмотра" })).toBeNull()
  })

  it("offers the content width in its settings and hides the bar on request", async () => {
    const onContentWidthChange = vi.fn()
    const { container } = render(
      <DocumentAreaControls {...base} onContentWidthChange={onContentWidthChange} />,
    )
    const settings = screen.getByRole("button", { name: "Настройки" })
    fireEvent.pointerDown(settings, { button: 0, ctrlKey: false })
    fireEvent.click(settings)
    fireEvent.click(screen.getByRole("button", { name: "100%" }))
    expect(onContentWidthChange).toHaveBeenCalledWith("full")
    fireEvent.click(screen.getByRole("button", { name: "Скрыть статусную панель" }))
    await waitFor(() =>
      expect(useSettingsStore.getState().prefs.editor.showAreaControls).toBe(false),
    )
    expect(container.firstChild).toBeNull()
  })
})
