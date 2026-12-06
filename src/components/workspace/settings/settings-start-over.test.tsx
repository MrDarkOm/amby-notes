// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import i18n from "@/lib/i18n"
import { ConfirmDialogHost } from "@/components/confirm-dialog-host"
import { useConfirmStore } from "@/lib/confirm"
import {
  StartOverRefusalError,
  type StartOverOptions,
  type StartOverPort,
  type StartOverReport,
} from "@/lib/storage/start-over-port"
import { StartOverSettings } from "./settings-start-over"

const okReport: StartOverReport = {
  items: [{ item: "settings", status: "removed" }],
  hadFailures: false,
  isolatedProfile: false,
}

function makePort(
  impl: (options: StartOverOptions) => Promise<StartOverReport> = async () => okReport,
): StartOverPort & { startOver: ReturnType<typeof vi.fn> } {
  return {
    available: true,
    startOver: vi.fn(impl),
  }
}

beforeEach(async () => {
  localStorage.clear()
  useConfirmStore.setState({ queue: [] })
  await i18n.changeLanguage("en")
})

afterEach(() => {
  cleanup()
  useConfirmStore.setState({ queue: [] })
})

describe("Settings → About → Start over", () => {
  it("opens one in-app confirmation with expected defaults and preserves vaults note", async () => {
    const port = makePort()
    const relaunch = vi.fn(async () => {})
    render(
      <>
        <StartOverSettings port={port} flushToDisk={async () => true} relaunchApp={relaunch} />
        <ConfirmDialogHost />
      </>,
    )

    fireEvent.click(screen.getByRole("button", { name: "Start over" }))

    const dialog = await screen.findByRole("alertdialog")
    expect(dialog.getAttribute("data-destructive")).toBe("true")
    expect(dialog.textContent).toMatch(/vaults.*stay|notes and vaults/i)

    const syncBox = screen.getByLabelText(/Sync account on this device/i) as HTMLInputElement
    const aiBox = screen.getByLabelText(/AI connections/i) as HTMLInputElement
    const historyBox = screen.getByLabelText(/Chat history/i) as HTMLInputElement
    const backupsBox = screen.getByLabelText(
      /Backups made before the first sync/i,
    ) as HTMLInputElement

    expect(syncBox.checked).toBe(true)
    expect(aiBox.checked).toBe(true)
    expect(historyBox.checked).toBe(true)
    expect(historyBox.disabled).toBe(false)
    expect(backupsBox.checked).toBe(false)

    // Cancel does nothing
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    expect(port.startOver).not.toHaveBeenCalled()
    expect(relaunch).not.toHaveBeenCalled()
  })

  it("unchecking AI connections disables and unchecks Chat history, and passes exact options", async () => {
    const port = makePort()
    const relaunch = vi.fn(async () => {})
    localStorage.setItem("amby:theme-mode", "dark")
    localStorage.setItem("amby:module-version-history", '{"x":["1.0.0"]}')

    render(
      <>
        <StartOverSettings port={port} flushToDisk={async () => true} relaunchApp={relaunch} />
        <ConfirmDialogHost />
      </>,
    )

    fireEvent.click(screen.getByRole("button", { name: "Start over" }))
    await screen.findByRole("alertdialog")

    const aiBox = screen.getByLabelText(/AI connections/i) as HTMLInputElement
    const historyBox = screen.getByLabelText(/Chat history/i) as HTMLInputElement
    const backupsBox = screen.getByLabelText(
      /Backups made before the first sync/i,
    ) as HTMLInputElement

    // Unchecking parent disables and unchecks child
    fireEvent.click(aiBox)
    expect(aiBox.checked).toBe(false)
    expect(historyBox.checked).toBe(false)
    expect(historyBox.disabled).toBe(true)

    // Re-checking parent enables child (stays unchecked unless checked)
    fireEvent.click(aiBox)
    expect(aiBox.checked).toBe(true)
    expect(historyBox.disabled).toBe(false)
    expect(historyBox.checked).toBe(false)

    // Check backups ON
    fireEvent.click(backupsBox)
    expect(backupsBox.checked).toBe(true)

    fireEvent.click(screen.getByRole("button", { name: "Remove and restart" }))

    await waitFor(() => expect(port.startOver).toHaveBeenCalledTimes(1))
    expect(port.startOver).toHaveBeenCalledWith({
      removeSyncAccount: true,
      removeAiConnections: true,
      removeAiChatHistory: false,
      removePreSyncBackups: true,
    })
    await waitFor(() => expect(relaunch).toHaveBeenCalledTimes(1))
    expect(localStorage.getItem("amby:theme-mode")).toBeNull()
    expect(localStorage.getItem("amby:module-version-history")).toBe('{"x":["1.0.0"]}')
  })

  it("refuses when WebView localStorage contains a recovery draft without calling backend", async () => {
    localStorage.setItem("amby:recovery-draft:%2Fvault%2FNote.md", '{"content":"x","savedAt":1}')
    const port = makePort()
    const relaunch = vi.fn(async () => {})
    render(
      <>
        <StartOverSettings port={port} flushToDisk={async () => true} relaunchApp={relaunch} />
        <ConfirmDialogHost />
      </>,
    )

    fireEvent.click(screen.getByRole("button", { name: "Start over" }))
    await screen.findByRole("alertdialog")
    fireEvent.click(screen.getByRole("button", { name: "Remove and restart" }))

    const notice = await screen.findByTestId("notice-line")
    expect(notice.textContent).toMatch(/recovery|draft/i)
    expect(port.startOver).not.toHaveBeenCalled()
    expect(relaunch).not.toHaveBeenCalled()
    expect(localStorage.getItem("amby:recovery-draft:%2Fvault%2FNote.md")).not.toBeNull()
  })

  it("refuses when editing windows fail to save to disk before calling backend", async () => {
    const port = makePort()
    const relaunch = vi.fn(async () => {})
    render(
      <>
        <StartOverSettings port={port} flushToDisk={async () => false} relaunchApp={relaunch} />
        <ConfirmDialogHost />
      </>,
    )

    fireEvent.click(screen.getByRole("button", { name: "Start over" }))
    await screen.findByRole("alertdialog")
    fireEvent.click(screen.getByRole("button", { name: "Remove and restart" }))

    const notice = await screen.findByTestId("notice-line")
    expect(notice.textContent).toMatch(/unsaved|save/i)
    expect(port.startOver).not.toHaveBeenCalled()
    expect(relaunch).not.toHaveBeenCalled()
  })

  it("shows a single localized notice when backend refuses as busy or syncInProgress", async () => {
    const port = makePort(async () => {
      throw new StartOverRefusalError("syncInProgress")
    })
    const relaunch = vi.fn(async () => {})
    render(
      <>
        <StartOverSettings port={port} flushToDisk={async () => true} relaunchApp={relaunch} />
        <ConfirmDialogHost />
      </>,
    )

    fireEvent.click(screen.getByRole("button", { name: "Start over" }))
    await screen.findByRole("alertdialog")
    fireEvent.click(screen.getByRole("button", { name: "Remove and restart" }))

    const notice = await screen.findByTestId("notice-line")
    expect(notice.textContent).toMatch(/sync/i)
    expect(notice.textContent).not.toContain("syncInProgress")
    expect(relaunch).not.toHaveBeenCalled()
  })

  it("shows a single notice instead of silently restarting when some items failed to remove", async () => {
    const port = makePort(async () => ({
      items: [
        { item: "settings", status: "removed" },
        { item: "syncKeychain", status: "failed" },
        { item: "mcpCursor", status: "failed" },
      ],
      hadFailures: true,
      isolatedProfile: false,
    }))
    const relaunch = vi.fn(async () => {})
    render(
      <>
        <StartOverSettings port={port} flushToDisk={async () => true} relaunchApp={relaunch} />
        <ConfirmDialogHost />
      </>,
    )

    fireEvent.click(screen.getByRole("button", { name: "Start over" }))
    await screen.findByRole("alertdialog")
    fireEvent.click(screen.getByRole("button", { name: "Remove and restart" }))

    const notice = await screen.findByTestId("notice-line")
    expect(notice.textContent).toMatch(/could not be removed/i)
    expect(relaunch).not.toHaveBeenCalled()

    // Explicit restart button still lets the user restart after reading the notice
    fireEvent.click(screen.getByRole("button", { name: "Restart now" }))
    await waitFor(() => expect(relaunch).toHaveBeenCalledTimes(1))
  })

  it("renders Russian strings when the interface language is Russian", async () => {
    await i18n.changeLanguage("ru")
    const port = makePort()
    render(
      <>
        <StartOverSettings
          port={port}
          flushToDisk={async () => true}
          relaunchApp={async () => {}}
        />
        <ConfirmDialogHost />
      </>,
    )
    fireEvent.click(screen.getByRole("button", { name: "Начать заново" }))
    const dialog = await screen.findByRole("alertdialog")
    expect(dialog.textContent).toContain("Начать заново?")
    expect(screen.getByRole("button", { name: "Удалить и перезапустить" })).toBeTruthy()
  })
})

describe("Start over in an isolated profile", () => {
  it.each([
    {
      language: "en",
      failure: "Some test profile items could not be removed: debug logs.",
      start: "Start over",
      confirm: "Remove and restart",
      skipped: "Skipped in this test profile",
      items:
        "sync keys in OS keychain, AI keys in OS keychain, amby command on PATH, Claude Code MCP entry, Codex MCP entry, Cursor MCP entry, Antigravity MCP entry",
      manual: "reopen this same test profile",
      restart: "Restart now",
    },
    {
      language: "ru",
      start: "Начать заново",
      confirm: "Удалить и перезапустить",
      skipped: "Пропущено в тестовом профиле",
      items:
        "ключи синхронизации в хранилище системы, ключи ИИ в хранилище системы, команда amby в PATH, запись MCP в Claude Code, запись MCP в Codex, запись MCP в Cursor, запись MCP в Antigravity",
      manual: "снова откройте этот же тестовый профиль",
      restart: "Перезапустить сейчас",
    },
  ])("lists skipped system items and asks for a manual restart in $language", async (copy) => {
    await i18n.changeLanguage(copy.language)
    localStorage.setItem("amby:theme-mode", "dark")
    const port = makePort(async () => ({
      items: [
        { item: "settings", status: "removed" },
        { item: "logs", status: copy.failure ? "failed" : "removed" },
        { item: "syncKeychain", status: "skippedIsolated" },
        { item: "aiKeychain", status: "skippedIsolated" },
        { item: "cliPath", status: "skippedIsolated" },
        { item: "mcpClaudeCode", status: "skippedIsolated" },
        { item: "mcpCodex", status: "skippedIsolated" },
        { item: "mcpCursor", status: "skippedIsolated" },
        { item: "mcpAntigravity", status: "skippedIsolated" },
        { item: "preSyncBackups", status: "skipped" },
      ],
      hadFailures: Boolean(copy.failure),
      isolatedProfile: true,
    }))
    const relaunch = vi.fn(async () => {})
    render(
      <>
        <StartOverSettings port={port} flushToDisk={async () => true} relaunchApp={relaunch} />
        <ConfirmDialogHost />
      </>,
    )

    fireEvent.click(screen.getByRole("button", { name: copy.start }))
    await screen.findByRole("alertdialog")
    fireEvent.click(screen.getByRole("button", { name: copy.confirm }))

    const notice = await screen.findByTestId("notice-line")
    expect(notice.textContent).toContain(copy.skipped)
    expect(notice.textContent).toContain(copy.items)
    expect(notice.textContent).toContain(copy.manual)
    if (copy.failure) expect(notice.textContent).toContain(copy.failure)
    expect(localStorage.getItem("amby:theme-mode")).toBe("dark")
    expect(screen.getAllByTestId("notice-line")).toHaveLength(1)
    expect(relaunch).not.toHaveBeenCalled()
    expect(screen.queryByRole("button", { name: copy.restart })).toBeNull()
  })
})
