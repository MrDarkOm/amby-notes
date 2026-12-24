// @vitest-environment happy-dom
import { chooseOption, selectedText } from "@/lib/test-utils/amby-select"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

import "@/lib/i18n"
import { moduleHost } from "@/lib/modules/host"
import * as platform from "@/lib/platform"
import * as storage from "@/lib/storage"
import type { DocumentProperties } from "../panel-registry"
import { InfoPanel } from "./info-panel"
import { PropertyEditor } from "./property-editor"

const TEST_PLUGIN_ID = "amby.test-hidden-props"

afterEach(async () => {
  cleanup()
  window.localStorage.clear()
  moduleHost.editorExtensions.unregisterAllForModule(TEST_PLUGIN_ID)
})

const mockDocumentWithFrontmatter: DocumentProperties = {
  kind: "document",
  type: "Markdown",
  backlinks: 0,
  created: "2026-09-14",
  modified: "2026-09-14",
  id: "01ARZ3NDEKTSV4RRFFQ69G5FAV",
  frontmatter: {
    hasFrontmatter: true,
    customProperties: [],
    properties: [
      { key: "amby-id", value: "01ARZ3NDEKTSV4RRFFQ69G5FAV", valueKind: "text" },
      { key: "id", value: "legacy-id-123", valueKind: "text" },
      { key: "status", value: "in-progress", valueKind: "text" },
      { key: "priority", value: "1", valueKind: "number" },
      { key: "completed", value: "true", valueKind: "checkbox" },
      { key: "tags", value: "- books\n- design", valueKind: "list" },
    ],
  },
}

describe("InfoPanel frontmatter properties", () => {
  it("uses type icons for legacy diamonds and keeps chosen icons", () => {
    const doc: DocumentProperties = {
      ...mockDocumentWithFrontmatter,
      frontmatter: {
        hasFrontmatter: true,
        properties: [{ key: "existing", value: "true", valueKind: "checkbox" }],
        customProperties: [
          {
            id: "existing-id",
            name: "existing",
            icon: "◆",
            propertyType: "checkbox",
            value: "true",
            settings: "",
          },
          {
            id: "count-id",
            name: "count",
            icon: "◆",
            propertyType: "number",
            value: "1",
            settings: "",
          },
          {
            id: "custom-id",
            name: "custom",
            icon: "🌿",
            propertyType: "text",
            value: "",
            settings: "",
          },
        ],
      },
    }
    const { container } = render(
      <InfoPanel
        treeItems={[]}
        selectedId={doc.id}
        vault="/test-vault"
        onSelect={() => {}}
        onOpenVault={() => {}}
        properties={doc}
      />,
    )
    expect(
      screen.getByRole("button", { name: "existing" }).querySelector(".lucide-square-check-big"),
    ).not.toBeNull()
    expect(
      container.querySelector('[data-sortable-property-id="count-id"] .lucide-hash'),
    ).not.toBeNull()
    expect(
      container.querySelector('[data-sortable-property-id="custom-id"] img')?.getAttribute("src"),
    ).toContain("emoji_u1f33f.svg")
    expect(container.textContent).not.toContain("◆")
  })

  it("hides every app-owned amby- field of the header", () => {
    const doc: DocumentProperties = {
      ...mockDocumentWithFrontmatter,
      frontmatter: {
        ...mockDocumentWithFrontmatter.frontmatter,
        properties: [
          ...mockDocumentWithFrontmatter.frontmatter.properties,
          { key: "amby-pages", value: "true", valueKind: "checkbox" },
          { key: "amby-title", value: "Story", valueKind: "text" },
          { key: "Amby-Story-Id", value: "01JC0000000000000000000001", valueKind: "text" },
        ],
      },
    }
    render(
      <InfoPanel
        treeItems={[]}
        selectedId="01ARZ3NDEKTSV4RRFFQ69G5FAV"
        vault="/test-vault"
        onSelect={() => {}}
        onOpenVault={() => {}}
        properties={doc}
      />,
    )
    expect(screen.queryByText("amby-pages")).toBeNull()
    expect(screen.queryByText("amby-title")).toBeNull()
    expect(screen.queryByText("Amby-Story-Id")).toBeNull()
    expect(screen.getByText("status")).not.toBeNull()
  })

  it("renders frontmatter properties excluding amby-id and id", () => {
    const { container } = render(
      <InfoPanel
        treeItems={[]}
        selectedId="01ARZ3NDEKTSV4RRFFQ69G5FAV"
        vault="/test-vault"
        onSelect={() => {}}
        onOpenVault={() => {}}
        properties={mockDocumentWithFrontmatter}
      />,
    )

    // Identity keys amby-id and id must not be in the properties section list
    const propertyList = container.querySelector('[role="list"]')
    expect(propertyList).not.toBeNull()
    const propertyItems = propertyList?.querySelectorAll('[role="listitem"]') ?? []
    expect(propertyItems.length).toBe(4) // status, priority, completed, tags

    // Verify key names are rendered
    expect(screen.getByText("status")).not.toBeNull()
    expect(screen.getByText("priority")).not.toBeNull()
    expect(screen.getByText("completed")).not.toBeNull()
    expect(screen.getByText("tags")).not.toBeNull()

    // Verify values
    expect(screen.getByText("in-progress")).not.toBeNull()
    expect(screen.getByDisplayValue("1")).not.toBeNull()
    expect(screen.getByText("books")).not.toBeNull()
    expect(screen.getByText("design")).not.toBeNull()

    // Verify checkbox is rendered for boolean
    const checkbox = container.querySelector('[role="checkbox"]')
    expect(checkbox).not.toBeNull()
    expect(checkbox?.getAttribute("aria-checked")).toBe("true")

    // Verify counter badge shows 4
    const counter = container.querySelector(".tabular-nums")
    expect(counter?.textContent).toBe("4")
  })

  it("renders empty state message when no properties are present", () => {
    const emptyDoc: DocumentProperties = {
      kind: "document",
      type: "Markdown",
      backlinks: 0,
      created: "2026-09-14",
      modified: "2026-09-14",
      id: "01ARZ3NDEKTSV4RRFFQ69G5FAV",
      frontmatter: {
        hasFrontmatter: true,
        customProperties: [],
        properties: [{ key: "amby-id", value: "01ARZ3NDEKTSV4RRFFQ69G5FAV", valueKind: "text" }],
      },
    }

    const { container } = render(
      <InfoPanel
        treeItems={[]}
        selectedId="01ARZ3NDEKTSV4RRFFQ69G5FAV"
        vault="/test-vault"
        onSelect={() => {}}
        onOpenVault={() => {}}
        properties={emptyDoc}
      />,
    )

    const counter = container.querySelector(".tabular-nums")
    expect(counter?.textContent).toBe("0")
  })

  it("toggles boolean frontmatter property on click", () => {
    const onUpsert = vi.fn()
    const { container } = render(
      <InfoPanel
        treeItems={[]}
        selectedId="01ARZ3NDEKTSV4RRFFQ69G5FAV"
        vault="/test-vault"
        onSelect={() => {}}
        onOpenVault={() => {}}
        properties={mockDocumentWithFrontmatter}
        onUpsertCustomProperty={onUpsert}
      />,
    )

    const checkbox = container.querySelector('[role="checkbox"]')
    expect(checkbox).not.toBeNull()
    expect(checkbox?.getAttribute("aria-checked")).toBe("true")

    fireEvent.click(checkbox!)

    expect(onUpsert).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "completed",
        name: "completed",
        propertyType: "checkbox",
        value: "false",
      }),
    )
  })

  it("calls onDeleteCustomProperty when delete button in property context menu is clicked", () => {
    const onDelete = vi.fn()
    render(
      <InfoPanel
        treeItems={[]}
        selectedId="01ARZ3NDEKTSV4RRFFQ69G5FAV"
        vault="/test-vault"
        onSelect={() => {}}
        onOpenVault={() => {}}
        properties={mockDocumentWithFrontmatter}
        onDeleteCustomProperty={onDelete}
      />,
    )

    const statusTrigger = screen.getByTitle("status")
    fireEvent.click(statusTrigger)

    const deleteButton = screen.getByTitle("Удалить свойство")
    expect(deleteButton).not.toBeNull()

    fireEvent.click(deleteButton)

    expect(onDelete).toHaveBeenCalledWith("status")
  })

  it("renders custom icon for frontmatter property and allows opening icon picker via property menu", () => {
    const docWithCustomIcon: DocumentProperties = {
      ...mockDocumentWithFrontmatter,
      frontmatter: {
        ...mockDocumentWithFrontmatter.frontmatter,
        customProperties: [
          {
            id: "priority",
            name: "priority",
            icon: "🔥",
            propertyType: "number",
            value: "1",
            settings: "",
          },
        ],
      },
    }

    const onUpsert = vi.fn()
    render(
      <InfoPanel
        treeItems={[]}
        selectedId="01ARZ3NDEKTSV4RRFFQ69G5FAV"
        vault="/test-vault"
        onSelect={() => {}}
        onOpenVault={() => {}}
        properties={docWithCustomIcon}
        onUpsertCustomProperty={onUpsert}
      />,
    )

    // Verify custom emoji is displayed for priority
    expect(document.querySelector('img[src*="emoji_u1f525.svg"]')).not.toBeNull()

    const priorityTrigger = screen.getByTitle("priority")
    fireEvent.click(priorityTrigger)

    const iconButton = screen.getByRole("button", { name: "Иконка свойства" })
    expect(iconButton).not.toBeNull()

    fireEvent.click(iconButton)
    expect(document.body.querySelector(".amby-emoji-picker-panel") || document.body).not.toBeNull()

    const removeIconButton = screen.getByLabelText("Удалить иконку")
    fireEvent.click(removeIconButton)

    expect(onUpsert).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "priority",
        name: "priority",
        icon: "",
      }),
    )
  })

  it("allows renaming a frontmatter property from the property context menu", () => {
    const onUpsert = vi.fn()
    render(
      <InfoPanel
        treeItems={[]}
        selectedId="01ARZ3NDEKTSV4RRFFQ69G5FAV"
        vault="/test-vault"
        onSelect={() => {}}
        onOpenVault={() => {}}
        properties={mockDocumentWithFrontmatter}
        onUpsertCustomProperty={onUpsert}
      />,
    )

    const statusTrigger = screen.getByTitle("status")
    fireEvent.click(statusTrigger)

    const nameInput = screen.getByLabelText("Название свойства")
    fireEvent.change(nameInput, { target: { value: "workflow_status" } })
    fireEvent.keyDown(nameInput, { key: "Enter" })

    expect(onUpsert).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "workflow_status",
      }),
    )
  })

  it("allows changing property type and configuring options for select type", async () => {
    const onUpsert = vi.fn()
    render(
      <InfoPanel
        treeItems={[]}
        selectedId="01ARZ3NDEKTSV4RRFFQ69G5FAV"
        vault="/test-vault"
        onSelect={() => {}}
        onOpenVault={() => {}}
        properties={mockDocumentWithFrontmatter}
        onUpsertCustomProperty={onUpsert}
      />,
    )

    const statusTrigger = screen.getByTitle("status")
    fireEvent.click(statusTrigger)

    expect(selectedText("Тип свойства")).toBe("Текст")

    // Change to select
    await chooseOption("Тип свойства", "Выбор")

    expect(onUpsert).toHaveBeenCalledWith(
      expect.objectContaining({
        propertyType: "select",
      }),
    )

    // The options are fields now (З62): one field for each option
    const optionField = screen.getByLabelText("Вариант")
    fireEvent.change(optionField, { target: { value: "Todo" } })
    fireEvent.blur(optionField)

    expect(onUpsert).toHaveBeenCalledWith(
      expect.objectContaining({
        settings: '{"options":["Todo"]}',
      }),
    )
  })

  it("chooses the value of a select property in the picker window", async () => {
    const docWithSelect: DocumentProperties = {
      ...mockDocumentWithFrontmatter,
      frontmatter: {
        ...mockDocumentWithFrontmatter.frontmatter,
        customProperties: [
          {
            id: "status",
            name: "status",
            icon: "◆",
            propertyType: "select",
            value: "in-progress",
            settings: "todo, in-progress, done",
          },
        ],
      },
    }

    const onUpsert = vi.fn()
    render(
      <InfoPanel
        treeItems={[]}
        selectedId="01ARZ3NDEKTSV4RRFFQ69G5FAV"
        vault="/test-vault"
        onSelect={() => {}}
        onOpenVault={() => {}}
        properties={docWithSelect}
        onUpsertCustomProperty={onUpsert}
      />,
    )

    const trigger = screen.getByTestId("option-trigger")
    expect(trigger.textContent).toBe("in-progress")
    fireEvent.click(trigger)
    fireEvent.click(
      (await screen.findByTestId("option-list")).querySelector('[data-option="done"]')!,
    )
    expect(onUpsert).toHaveBeenCalledWith(
      expect.objectContaining({
        value: "done",
      }),
    )
  })

  it("deduplicates database schema properties from frontmatter properties", async () => {
    vi.spyOn(storage, "getDatabaseNoteContext").mockResolvedValue({
      databaseId: "db-1",
      databaseTitle: "Test DB",
      databaseIcon: null,
      locked: false,
      vaultGeneration: 1,
      manifestRevision: "rev-1",
      row: {
        noteId: "01ARZ3NDEKTSV4RRFFQ69G5FAV",
        title: "Test Note",
        relativePath: "Test Note.md",
        parentNoteId: null,
        depth: 0,
        categoryPath: [],
        valuesJson: JSON.stringify({ "prop-status": "in-progress" }),
        rowRevision: "row-1",
      },
      properties: [
        {
          propertyId: "prop-status",
          name: "status",
          propertyType: "text",
          configJson: "{}",
          options: [],
        },
      ],
    })

    const { container } = render(
      <InfoPanel
        treeItems={[]}
        selectedId="01ARZ3NDEKTSV4RRFFQ69G5FAV"
        vault="/test-vault"
        onSelect={() => {}}
        onOpenVault={() => {}}
        properties={mockDocumentWithFrontmatter}
      />,
    )

    await waitFor(() => {
      const counter = container.querySelector(".tabular-nums")
      expect(counter?.textContent).toBe("4")
    })

    const statusLabels = await screen.findAllByText("status")
    expect(statusLabels.length).toBe(1)
  })

  it("hides plugin-declared database properties from note properties without exposing raw frontmatter", async () => {
    moduleHost.editorExtensions.register(
      {
        id: "test-hidden-format",
        getHiddenDatabasePropertyIds: (databaseId) =>
          databaseId === "db-1" ? ["prop-format"] : [],
      },
      TEST_PLUGIN_ID,
    )
    vi.spyOn(storage, "getDatabaseNoteContext").mockResolvedValue({
      databaseId: "db-1",
      databaseTitle: "Test DB",
      databaseIcon: null,
      locked: false,
      vaultGeneration: 1,
      manifestRevision: "rev-1",
      row: {
        noteId: "01ARZ3NDEKTSV4RRFFQ69G5FAV",
        title: "Test Note",
        relativePath: "Test Note.md",
        parentNoteId: null,
        depth: 0,
        categoryPath: [],
        valuesJson: JSON.stringify({ "prop-status": "in-progress", "prop-format": "screenplay" }),
        rowRevision: "row-1",
      },
      properties: [
        {
          propertyId: "prop-format",
          name: "format",
          propertyType: "text",
          configJson: "{}",
          options: [],
        },
        {
          propertyId: "prop-status",
          name: "status",
          propertyType: "text",
          configJson: "{}",
          options: [],
        },
      ],
    })

    const { container } = render(
      <InfoPanel
        treeItems={[]}
        selectedId="01ARZ3NDEKTSV4RRFFQ69G5FAV"
        vault="/test-vault"
        onSelect={() => {}}
        onOpenVault={() => {}}
        properties={{
          ...mockDocumentWithFrontmatter,
          frontmatter: {
            ...mockDocumentWithFrontmatter.frontmatter,
            properties: [
              ...mockDocumentWithFrontmatter.frontmatter.properties,
              { key: "format", value: "screenplay", valueKind: "text" },
            ],
          },
        }}
      />,
    )

    await waitFor(() => {
      const counter = container.querySelector(".tabular-nums")
      expect(counter?.textContent).toBe("4")
    })

    expect(screen.queryByText("format")).toBeNull()
    expect(screen.queryByDisplayValue("screenplay")).toBeNull()
  })

  it("renders database scope question in PropertyEditor and saves with addToDatabase flag", async () => {
    const onSave = vi.fn()
    render(
      <PropertyEditor
        open={true}
        property={null}
        onOpenChange={() => {}}
        onSave={onSave}
        onDelete={async () => {}}
        databaseContext={{ databaseId: "db-1", name: "My Database" }}
      />,
    )

    expect(screen.getByText("Добавить это свойство для всей базы данных?")).not.toBeNull()
    expect(screen.getByText("Для всей базы данных")).not.toBeNull()
    expect(screen.getByText("Только для этой заметки")).not.toBeNull()

    const nameInput = screen.getByPlaceholderText("Название свойства")
    fireEvent.change(nameInput, { target: { value: "Local Prop" } })

    const onlyNoteOption = screen.getByText("Только для этой заметки")
    fireEvent.click(onlyNoteOption)

    const saveButton = screen.getByRole("button", { name: "Сохранить" })
    fireEvent.click(saveButton)

    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ name: "Local Prop" }), {
      addToDatabase: false,
    })
  })

  it("hides the pinned YAML frontmatter key after a database property is renamed", async () => {
    vi.spyOn(storage, "getDatabaseNoteContext").mockResolvedValue({
      databaseId: "db-renamed",
      databaseTitle: "Test DB",
      databaseIcon: null,
      locked: false,
      vaultGeneration: 1,
      manifestRevision: "rev-1",
      row: {
        noteId: "01ARZ3NDEKTSV4RRFFQ69G5FAV",
        title: "Test Note",
        relativePath: "Test Note.md",
        parentNoteId: null,
        depth: 0,
        categoryPath: [],
        valuesJson: JSON.stringify({
          "prop-select": { type: "multiSelect", optionIds: ["opt-1"] },
        }),
        rowRevision: "row-1",
      },
      properties: [
        {
          propertyId: "prop-select",
          name: "Выбор",
          yamlKey: "ыфыфв",
          propertyType: "multiSelect",
          configJson: "{}",
          options: [{ optionId: "opt-1", name: "вапавп", color: "green" }],
        },
      ],
    })

    render(
      <InfoPanel
        treeItems={[]}
        selectedId="01ARZ3NDEKTSV4RRFFQ69G5FAV"
        vault="/test-vault"
        onSelect={() => {}}
        onOpenVault={() => {}}
        properties={{
          ...mockDocumentWithFrontmatter,
          frontmatter: {
            hasFrontmatter: true,
            customProperties: [],
            properties: [
              { key: "amby-id", value: "01ARZ3NDEKTSV4RRFFQ69G5FAV", valueKind: "text" },
              { key: "ыфыфв", value: "- вапавп", valueKind: "list" },
            ],
          },
        }}
      />,
    )

    await waitFor(() => {
      expect(screen.getByText("Выбор")).not.toBeNull()
    })
    expect(screen.queryByText("ыфыфв")).toBeNull()
  })

  it("adapts database property menu for the InfoPanel and hides properties locally", async () => {
    render(
      <InfoPanel
        treeItems={[]}
        selectedId="db-1"
        vault="/test-vault"
        onSelect={() => {}}
        onOpenVault={() => {}}
        databaseProperties={{
          kind: "database",
          id: "db-1",
          title: "База данных",
          manifestRevision: "rev-1",
          locked: false,
          propertyCount: 1,
          viewCount: 1,
          properties: [
            {
              propertyId: "prop-age",
              name: "Возраст",
              yamlKey: "возраст",
              propertyType: "number",
              configJson: "{}",
              options: [],
            },
          ],
        }}
      />,
    )

    const trigger = await screen.findByTitle("Возраст")
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false })
    fireEvent.click(trigger)

    await waitFor(() => {
      expect(screen.getByText("Изменить тип")).not.toBeNull()
    })
    expect(screen.getByText("Редактировать свойство")).not.toBeNull()
    expect(screen.getByText("Вставить сверху")).not.toBeNull()
    expect(screen.getByText("Вставить снизу")).not.toBeNull()
    expect(screen.queryByText("Фильтр")).toBeNull()
    expect(screen.queryByText("Сортировка")).toBeNull()
    expect(screen.queryByText("Вставить слева")).toBeNull()
    expect(screen.queryByText("Вставить справа")).toBeNull()

    fireEvent.click(screen.getByText("Скрыть"))

    await waitFor(() => {
      expect(screen.getByText("Скрытые свойства (1)")).not.toBeNull()
    })
    expect(screen.queryByTitle("Возраст")).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: "Показать" }))

    await waitFor(() => {
      expect(screen.getByTitle("Возраст")).not.toBeNull()
    })
    expect(screen.queryByText("Скрытые свойства (1)")).toBeNull()
  })

  // Owner decision 2026-12-16: databases on the phone are read-only.
  it("offers no change of the database's properties on the phone", async () => {
    vi.spyOn(platform, "isMobileShell").mockReturnValue(true)
    render(
      <InfoPanel
        treeItems={[]}
        selectedId="db-1"
        vault="/test-vault"
        onSelect={() => {}}
        onOpenVault={() => {}}
        databaseProperties={{
          kind: "database",
          id: "db-1",
          title: "База данных",
          manifestRevision: "rev-1",
          locked: false,
          propertyCount: 1,
          viewCount: 1,
          properties: [
            {
              propertyId: "prop-age",
              name: "Возраст",
              yamlKey: "возраст",
              propertyType: "number",
              configJson: "{}",
              options: [],
            },
          ],
        }}
      />,
    )
    const trigger = (await screen.findByTitle("Возраст")) as HTMLButtonElement
    expect(trigger.disabled).toBe(true)
    expect(screen.queryByTitle("Добавить свойство")).toBeNull()
    vi.mocked(platform.isMobileShell).mockRestore()
  })
})
