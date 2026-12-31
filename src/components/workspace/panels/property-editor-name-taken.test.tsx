// @vitest-environment happy-dom
// A property whose name the note has already is not created over the value of the person: the form
// says so by the name and does not save, and a refusal of the backend (a form that did not know yet)
// is said in the same place with the same words.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import i18n from "@/lib/i18n"
import { typedOperationError } from "@/lib/storage/operation-error"
import type { CustomProperty } from "@/lib/storage"
import type { DocumentProperties } from "../panel-registry"
import { InfoPanel } from "./info-panel"
import { PropertyEditor } from "./property-editor"

beforeEach(async () => {
  await i18n.changeLanguage("ru")
})
afterEach(cleanup)

const hint = "Такое свойство в заметке уже есть. Введите другое название."
const nameField = () => screen.getByPlaceholderText<HTMLInputElement>("Название свойства")
const type = (name: string) => fireEvent.change(nameField(), { target: { value: name } })
const saveButton = () => screen.getByText("Сохранить").closest("button")!

function mountEditor(
  takenNames: string[],
  property: CustomProperty | null = null,
  onSave = vi.fn(async () => {}),
) {
  const onOpenChange = vi.fn()
  const editor = (names: string[]) => (
    <PropertyEditor
      property={property}
      open
      takenNames={names}
      onOpenChange={onOpenChange}
      onSave={onSave}
      onDelete={async () => {}}
    />
  )
  const view = render(editor(takenNames))
  return { onSave, onOpenChange, takeNames: (names: string[]) => view.rerender(editor(names)) }
}

describe("a new property with a name the note has", () => {
  it("is not saved, by the button or by Enter, and the hint is tied to the name", () => {
    const { onSave } = mountEditor(["mood"])
    type("mood")
    const line = screen.getByText(hint).closest("[id]")!
    expect(nameField().getAttribute("aria-invalid")).toBe("true")
    expect(nameField().getAttribute("aria-describedby")).toBe(line.id)
    expect(saveButton().disabled).toBe(true)
    fireEvent.click(saveButton())
    fireEvent.keyDown(nameField(), { key: "Enter" })
    expect(onSave).not.toHaveBeenCalled()
  })

  it("the hint goes away as soon as the name is free", async () => {
    const { onSave } = mountEditor(["mood"])
    type("mood")
    type("mood 2")
    expect(screen.queryByText(hint)).toBeNull()
    expect(nameField().getAttribute("aria-invalid")).toBeNull()
    expect(nameField().getAttribute("aria-describedby")).toBeNull()
    fireEvent.click(saveButton())
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
  })

  it("names are compared as the backend compares them", () => {
    mountEditor(["Mood", "cafe\u0301", "Заказчик"])
    for (const name of [" mOOD ", "caf\u00e9"]) {
      type(name)
      expect(screen.queryByText(hint), name).toBeTruthy()
    }
    // only the ASCII case is ignored: these are two names
    type("заказчик")
    expect(screen.queryByText(hint)).toBeNull()
  })

  it("a property that is being edited may keep its own name", () => {
    const own = {
      id: "mood",
      name: "mood",
      icon: "",
      propertyType: "text",
      value: "",
      settings: "",
    }
    mountEditor(["mood"], own)
    expect(screen.queryByText(hint)).toBeNull()
    expect(saveButton().disabled).toBe(false)
  })

  it("its own key, shown while the save goes on, is not a taken name", async () => {
    let finish!: () => void
    const saving = new Promise<void>((resolve) => (finish = resolve))
    const { takeNames, onOpenChange } = mountEditor(
      [],
      null,
      vi.fn(() => saving),
    )
    type("mood")
    fireEvent.click(saveButton())
    takeNames(["mood"])
    expect(screen.queryByText(hint)).toBeNull()
    await act(async () => finish())
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it("a refusal of the backend is said by the same hint, until the name is another one", async () => {
    const { onOpenChange } = mountEditor(
      [],
      null,
      vi.fn(async () => {
        throw typedOperationError({
          code: "propertyExists",
          detail: "A property named mood exists already",
        })
      }),
    )
    type("mood")
    fireEvent.click(saveButton())
    expect(await screen.findByText(hint)).toBeTruthy()
    expect(screen.queryByText("Не удалось сохранить свойство. Повторите попытку.")).toBeNull()
    expect(saveButton().disabled).toBe(true)
    expect(onOpenChange).not.toHaveBeenCalledWith(false)
    type("mood 2")
    expect(screen.queryByText(hint)).toBeNull()
    expect(saveButton().disabled).toBe(false)
  })
})

describe("the properties panel", () => {
  it("knows every key of the header, also one with no saved look and one that is not shown", () => {
    const create = vi.fn(async () => {})
    const doc: DocumentProperties = {
      kind: "document",
      type: "Markdown",
      backlinks: 0,
      created: "",
      modified: "",
      id: "N1",
      frontmatter: {
        hasFrontmatter: true,
        properties: [
          { key: "mood", value: "calm", valueKind: "text" },
          { key: "id", value: "other-app", valueKind: "text" },
        ],
        customProperties: [],
      },
    }
    const noop = vi.fn(async () => {})
    render(
      <InfoPanel
        treeItems={[]}
        selectedId="N1"
        vault="/vault"
        onSelect={() => {}}
        onOpenVault={() => {}}
        properties={doc}
        onCreateProperty={create}
        onRenameProperty={noop}
        onChangePropertyType={noop}
        onSetPropertyIcon={noop}
      />,
    )
    fireEvent.click(screen.getAllByRole("button", { name: "Добавить свойство" })[0])
    for (const name of ["mood", "id"]) {
      type(name)
      expect(screen.queryByText(hint), name).toBeTruthy()
      fireEvent.click(saveButton())
    }
    expect(create).not.toHaveBeenCalled()
  })
})
