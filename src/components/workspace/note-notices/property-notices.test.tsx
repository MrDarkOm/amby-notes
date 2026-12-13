// @vitest-environment happy-dom
// The warnings of the properties of a note are cards in the stack above the bottom bar, not blocks in
// the panel (docs/sync-plan.md, К3): the offer of the new format, the hint about a rename, what was
// carried over from an old version, the choice after an edit made in both places, the warning about
// an old version and the notes about the file of the properties.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import i18n from "@/lib/i18n"
import type { PropertyPanel, PropertyStorageStatus } from "@/lib/properties/property-groups-port"
import { useVaultStore } from "../use-vault-store"
import { useAppNoticesStore } from "../notices/use-app-notices-store"
import { usePropertyMigrationStore } from "./use-property-migration-store"

const port = vi.hoisted(() => ({
  propertyStorageStatus: vi.fn(),
  getPropertyPanel: vi.fn(),
  acceptPropertyRenameHint: vi.fn(),
  dismissPropertyRenameHint: vi.fn(),
  openVaultProperties: vi.fn(),
  takePropertyFileValue: vi.fn(),
  checkOldVersionPropertyEdits: vi.fn(),
  acknowledgeOldVersionProperties: vi.fn(),
  resolveOldVersionPropertyConflict: vi.fn(),
}))
vi.mock("@/lib/properties/property-groups-port", () => port)
const storage = vi.hoisted(() => ({ getNoteProperties: vi.fn() }))
vi.mock("@/lib/storage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/storage")>()),
  getNoteProperties: storage.getNoteProperties,
}))
import { useDocStore } from "../use-doc-store"

import { NoteNotices } from "./note-notices"
import { desktopOperationError } from "@/lib/storage/operation-error"

const panel = (overrides: Partial<PropertyPanel> = {}): PropertyPanel => ({
  unreadable: false,
  active: [],
  dormant: [],
  renameHint: null,
  warnings: [],
  ...overrides,
})
const groups: PropertyStorageStatus = { mode: "groups", oldVersionWarning: null }

function mount() {
  return render(
    <NoteNotices document={{ id: "N1", path: "/vault/Заметка.md" }} warningKey={null} />,
  )
}
/** The cards of the panel, not the line of the strip that repeats the title of the most serious one. */
const stackCards = async () => within(await screen.findByTestId("note-notices-stack"))
const open = async () => {
  fireEvent.click(await screen.findByTestId("note-notices-strip"))
}

beforeEach(async () => {
  port.openVaultProperties.mockResolvedValue({
    state: "alreadyGroups",
    reason: null,
    migrationId: null,
    diverged: [],
  })
  usePropertyMigrationStore.setState(usePropertyMigrationStore.getInitialState())
  await i18n.changeLanguage("ru")
  useVaultStore.setState({ vault: "/vault" })
  port.getPropertyPanel.mockResolvedValue(panel())
  port.checkOldVersionPropertyEdits.mockResolvedValue({
    transferred: [],
    conflicts: [],
    hintText: null,
  })
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe("the notices of the properties", () => {
  it("say nothing outside the desktop application and when all is well", async () => {
    port.propertyStorageStatus.mockResolvedValue(null)
    mount()
    await waitFor(() => expect(port.propertyStorageStatus).toHaveBeenCalled())
    expect(screen.queryByTestId("note-notices-strip")).toBeNull()
  })

  it("tell once after the migration that the properties are in the new format, with no question before it", async () => {
    port.propertyStorageStatus.mockResolvedValue(groups)
    port.openVaultProperties.mockResolvedValue({
      state: "migrated",
      reason: null,
      migrationId: "M",
      diverged: [],
    })
    mount()
    await open()
    expect(await (await stackCards()).findByText(/переведены в новый формат/)).toBeTruthy()
    expect(port.openVaultProperties).toHaveBeenCalledTimes(1)
  })

  it("list the notes whose values differed and take the value of the old file on request", async () => {
    port.propertyStorageStatus.mockResolvedValue(groups)
    port.openVaultProperties.mockResolvedValue({
      state: "migrated",
      reason: null,
      migrationId: "M",
      diverged: [{ noteId: "N7", name: "Заказчик", fileValue: "А", headerValue: "Б" }],
    })
    port.takePropertyFileValue.mockResolvedValue(undefined)
    mount()
    await open()
    expect(await (await stackCards()).findByText(/Расходились значения у 1 заметки/)).toBeTruthy()
    fireEvent.click(within(screen.getByTestId("note-notices-stack")).getByText("Отчёт"))
    fireEvent.click(await (await stackCards()).findByText("Взять значение из старого файла"))
    await waitFor(() =>
      expect(port.takePropertyFileValue).toHaveBeenCalledWith("N7", "Заказчик", "Заказчик"),
    )
  })

  it("say why the properties are read only when the vault could not be migrated", async () => {
    port.propertyStorageStatus.mockResolvedValue({ mode: "legacy", oldVersionWarning: null })
    port.openVaultProperties.mockResolvedValue({
      state: "readOnly",
      reason: "unreadableOldFile",
      migrationId: null,
      diverged: [],
    })
    mount()
    await screen.findByTestId("note-notices-stack")
    expect(await (await stackCards()).findByText(/только для чтения/)).toBeTruthy()
  })

  it("keep the differing values under the strip after the migration: a warning does not open the stack", async () => {
    port.propertyStorageStatus.mockResolvedValue(groups)
    port.openVaultProperties.mockResolvedValue({
      state: "migrated",
      reason: null,
      migrationId: "M",
      diverged: [{ noteId: "N7", name: "Заказчик", fileValue: "А", headerValue: "Б" }],
    })
    mount()
    expect(await screen.findByTestId("note-notices-strip")).toBeTruthy()
    expect(screen.queryByTestId("note-notices-stack")).toBeNull()
  })

  it("give the open notes the properties read after the migration, not the ones read before it", async () => {
    // The note of the last session opens before the first opening of the vault migrates the
    // properties: its first reading had no look and no options (docs/sync-plan.md, З62).
    const before = { hasFrontmatter: true, customProperties: [] } as never
    const after = {
      hasFrontmatter: true,
      customProperties: [
        { id: "Жанр", name: "Жанр", propertyType: "list", settings: '{"options":["а"]}' },
      ],
    } as never
    useDocStore.setState({
      openDocs: {
        N1: {
          id: "N1",
          title: "",
          content: "",
          created: "",
          modified: "",
          wordCount: 0,
          path: "/vault/Заметка.md",
          source: "",
          noteProperties: before,
        },
      },
    })
    storage.getNoteProperties.mockResolvedValue(after)
    port.propertyStorageStatus.mockResolvedValue(groups)
    port.openVaultProperties.mockResolvedValue({
      state: "migrated",
      reason: null,
      migrationId: "M",
      diverged: [],
    })
    mount()
    await waitFor(() => expect(useDocStore.getState().openDocs.N1.noteProperties).toBe(after))
    expect(storage.getNoteProperties).toHaveBeenCalledWith("/vault", "N1")
  })

  it("keep the plain «moved» notice under the strip", async () => {
    port.propertyStorageStatus.mockResolvedValue(groups)
    port.openVaultProperties.mockResolvedValue({
      state: "migrated",
      reason: null,
      migrationId: "M",
      diverged: [],
    })
    mount()
    expect(await screen.findByTestId("note-notices-strip")).toBeTruthy()
    expect(screen.queryByTestId("note-notices-stack")).toBeNull()
  })

  it("open the stack when the vault could not be migrated", async () => {
    port.propertyStorageStatus.mockResolvedValue({ mode: "legacy", oldVersionWarning: null })
    port.openVaultProperties.mockResolvedValue({
      state: "readOnly",
      reason: "waitingForSync",
      migrationId: null,
      diverged: [],
    })
    mount()
    expect(await screen.findByTestId("note-notices-stack")).toBeTruthy()
  })

  it("follow a rename: the value of the old file goes to the renamed key", async () => {
    port.propertyStorageStatus.mockResolvedValue(groups)
    port.openVaultProperties.mockResolvedValue({
      state: "migrated",
      reason: null,
      migrationId: "M",
      diverged: [{ noteId: "N7", name: "Статус", fileValue: "Идея", headerValue: "Готово" }],
    })
    port.takePropertyFileValue.mockResolvedValue(undefined)
    mount()
    await open()
    act(() => usePropertyMigrationStore.getState().rename("N7", "Статус", "Статусы"))
    fireEvent.click(within(screen.getByTestId("note-notices-stack")).getByText("Отчёт"))
    fireEvent.click(await (await stackCards()).findByText("Взять значение из старого файла"))
    await waitFor(() =>
      expect(port.takePropertyFileValue).toHaveBeenCalledWith("N7", "Статус", "Статусы"),
    )
  })

  it("say in Russian that the property is gone, with the old value and no button, and write nothing", async () => {
    port.propertyStorageStatus.mockResolvedValue(groups)
    port.openVaultProperties.mockResolvedValue({
      state: "migrated",
      reason: null,
      migrationId: "M",
      diverged: [{ noteId: "N7", name: "Статус", fileValue: "Идея", headerValue: "Готово" }],
    })
    port.takePropertyFileValue.mockRejectedValue(desktopOperationError("No such property: Статус"))
    mount()
    await open()
    fireEvent.click(within(screen.getByTestId("note-notices-stack")).getByText("Отчёт"))
    fireEvent.click(await (await stackCards()).findByText("Взять значение из старого файла"))
    expect(
      await (
        await stackCards()
      ).findByText(/Свойства «Статус» больше нет\. Значение из старого файла: «Идея»/),
    ).toBeTruthy()
    expect(
      within(screen.getByTestId("note-notices-stack")).queryByText(
        "Взять значение из старого файла",
      ),
    ).toBeNull()
    expect(
      within(screen.getByTestId("note-notices-stack")).queryByText(/No such property/),
    ).toBeNull()
  })

  it("never show the raw English text of a backend error in a card", async () => {
    port.propertyStorageStatus.mockResolvedValue(groups)
    port.getPropertyPanel.mockResolvedValue(panel({ renameHint: { oldName: "А", newName: "Б" } }))
    port.acceptPropertyRenameHint.mockRejectedValue(new Error("YAML binding key is duplicated"))
    mount()
    await open()
    fireEvent.click(await (await stackCards()).findByText("Перенести"))
    expect(await (await stackCards()).findByText(/Не удалось выполнить действие/)).toBeTruthy()
    expect(within(screen.getByTestId("note-notices-stack")).queryByText(/YAML binding/)).toBeNull()
  })

  it("ask about a rename outside Amby and store a refusal", async () => {
    port.propertyStorageStatus.mockResolvedValue(groups)
    const hint = { oldName: "Статус", newName: "Состояние" }
    port.getPropertyPanel.mockResolvedValue(panel({ renameHint: hint }))
    port.dismissPropertyRenameHint.mockResolvedValue(undefined)
    mount()
    await open()
    expect(await (await stackCards()).findByText(/«Статус» → «Состояние»/)).toBeTruthy()
    fireEvent.click(within(screen.getByTestId("note-notices-stack")).getByText("Нет"))
    await waitFor(() => expect(port.dismissPropertyRenameHint).toHaveBeenCalledWith("N1", hint))
  })

  it("carry over the edits of an old version by themselves and tell how many notes", async () => {
    port.propertyStorageStatus.mockResolvedValue({
      mode: "groups",
      oldVersionWarning: "На устройствах со старой версией Amby не меняйте свойства",
    })
    port.checkOldVersionPropertyEdits.mockResolvedValue({
      transferred: ["N1", "N2"],
      conflicts: [],
      hintText:
        "Свойства, изменённые старой версией Amby на другом устройстве, перенесены: 2 заметки",
    })
    mount()
    await open()
    expect(await (await stackCards()).findByText(/перенесены: 2 заметки/)).toBeTruthy()
    expect(
      within(screen.getByTestId("note-notices-stack")).getByText(
        /со старой версией Amby не меняйте свойства/,
      ),
    ).toBeTruthy()
  })

  it("let the owner choose after an edit made here and in an old version", async () => {
    port.propertyStorageStatus.mockResolvedValue({
      mode: "groups",
      oldVersionWarning: "Старая версия",
    })
    port.checkOldVersionPropertyEdits.mockResolvedValue({
      transferred: [],
      conflicts: ["N1", "N9"],
      hintText: null,
    })
    port.resolveOldVersionPropertyConflict.mockResolvedValue(undefined)
    mount()
    // an urgent card opens the stack by itself
    fireEvent.click(await (await stackCards()).findByText("Оставить здешнее"))
    await waitFor(() =>
      expect(port.resolveOldVersionPropertyConflict).toHaveBeenCalledWith("N1", true),
    )
    // only the conflict of this note is a card of this note
    expect(port.resolveOldVersionPropertyConflict).toHaveBeenCalledTimes(1)
  })

  it("say in one line that the file of the properties is newer or has a line that cannot be read", async () => {
    port.propertyStorageStatus.mockResolvedValue(groups)
    port.getPropertyPanel.mockResolvedValue(
      panel({ warnings: [{ kind: "formatNewer" }, { kind: "badLineInGroup" }] }),
    )
    mount()
    await open()
    expect(await (await stackCards()).findByText(/новее этой версии Amby/)).toBeTruthy()
    expect(
      within(screen.getByTestId("note-notices-stack")).getByText(/нечитаемая строка/),
    ).toBeTruthy()
  })
})

// A check that did not run is not "all is well" (docs/notices.md, section 13): the centre says it as a
// warning, once, without the words of the error; the properties are not touched by a check that failed.
describe("the checks of the properties that fail", () => {
  beforeEach(() => useAppNoticesStore.setState({ notices: [] }))
  const posted = (id: string) => useAppNoticesStore.getState().notices.find((n) => n.id === id)

  it("warn in the centre when the check of the format fails on opening the vault", async () => {
    port.propertyStorageStatus.mockResolvedValue(groups)
    port.openVaultProperties.mockRejectedValue(new Error("EIO /secret"))
    mount()
    await waitFor(() => expect(posted("properties-check-failed")).toBeDefined())
    expect(posted("properties-check-failed")?.level).toBe("warning")
    expect(JSON.stringify(posted("properties-check-failed"))).not.toContain("secret")
  })

  it("warn in the centre when the check of an old version's edits fails", async () => {
    port.propertyStorageStatus.mockResolvedValue({ mode: "groups", oldVersionWarning: "старая" })
    port.checkOldVersionPropertyEdits.mockRejectedValue(new Error("EIO /secret"))
    mount()
    await waitFor(() => expect(posted("properties-old-version-check-failed")).toBeDefined())
    expect(posted("properties-old-version-check-failed")?.level).toBe("warning")
  })
})

// The card about an old version goes away by itself once the check remembered the file, and the
// owner can answer it with one button; a conflict is never hidden by it.
describe("the card about an old version", () => {
  const warned: PropertyStorageStatus = { mode: "groups", oldVersionWarning: "Старая версия" }
  const oldCard = () => screen.queryByTestId("note-notice-properties-old-version")

  it("is gone after a check with no conflict, with no reopening of the note", async () => {
    // The status says "changed" until the check has remembered the file.
    port.propertyStorageStatus.mockResolvedValue(warned)
    port.checkOldVersionPropertyEdits.mockImplementation(async () => {
      port.propertyStorageStatus.mockResolvedValue(groups)
      return { transferred: [], conflicts: [], hintText: null }
    })
    mount()
    await open()
    await waitFor(() => expect(port.checkOldVersionPropertyEdits).toHaveBeenCalled())
    await waitFor(() => expect(oldCard()).toBeNull())
  })

  it("is answered with the button and goes away", async () => {
    port.checkOldVersionPropertyEdits.mockResolvedValue({
      transferred: [],
      conflicts: ["N9"],
      hintText: null,
    })
    port.propertyStorageStatus.mockResolvedValue(warned)
    port.acknowledgeOldVersionProperties.mockImplementation(async () => {
      port.propertyStorageStatus.mockResolvedValue(groups)
      return { transferred: [], conflicts: [], hintText: null }
    })
    mount()
    await open()
    fireEvent.click(await (await stackCards()).findByText("Понятно"))
    await waitFor(() => expect(port.acknowledgeOldVersionProperties).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(oldCard()).toBeNull())
  })

  it("stays with a count of the notes that need a choice, and keeps the conflict card", async () => {
    port.checkOldVersionPropertyEdits.mockResolvedValue({
      transferred: [],
      conflicts: [],
      hintText: null,
    })
    port.propertyStorageStatus.mockResolvedValue(warned)
    port.acknowledgeOldVersionProperties.mockResolvedValue({
      transferred: [],
      conflicts: ["N1", "N9"],
      hintText: null,
    })
    mount()
    await open()
    fireEvent.click(await (await stackCards()).findByText("Понятно"))
    expect(await (await stackCards()).findByText(/Нужен выбор у заметок: 2/)).toBeTruthy()
    expect(screen.getByTestId("note-notice-properties-old-conflict")).toBeTruthy()
    expect(oldCard()).not.toBeNull()
  })
})
