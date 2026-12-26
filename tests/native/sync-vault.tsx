// Native check of the sync of a vault (docs/sync-plan.md, Э4): two real windows of the application,
// two computers, one server. Each process plays one role (A or B): real React screen, real IPC, real
// Rust (engine, session, SQLite state, watcher), a real server. The roles talk only through the
// synchronisation itself: a file that B creates in its vault is what tells A that B got the vault.
// Not part of `npm run verify`: it needs a server (see scripts/run-native-sync-vault.mjs).
import React from "react"
import ReactDOM from "react-dom/client"
import { listen } from "@tauri-apps/api/event"
import "@/lib/i18n"
import "@/themes/index.css"
import { DesktopAdapter } from "../../src/lib/storage/desktop-adapter"
import { joinStoragePath } from "../../src/lib/storage/storage-path"
import { SyncSettings } from "@/components/workspace/sync/sync-settings"
import { createDesktopSyncPort } from "@/lib/sync/sync-port"
import { commands } from "@/lib/bindings"
import { ConfirmDialogHost } from "@/components/confirm-dialog-host"
import { waitUntil, waitForUpload } from "./sync-wait"

interface Config {
  url: string | null
  username: string | null
  enrollCode: string | null
  role: string | null
  password: string | null
  spaceName: string | null
}
const root = (window as unknown as { __AMBY_NATIVE_TEST_ROOT__: string }).__AMBY_NATIVE_TEST_ROOT__
const config = (window as unknown as { __AMBY_NATIVE_SYNC__: Config }).__AMBY_NATIVE_SYNC__
if (!root || !("__TAURI_INTERNALS__" in window))
  throw new Error("A real native test runtime is required")

const results: Array<{ name: string; passed: boolean; error?: string }> = []
const port = createDesktopSyncPort()
const adapter = new DesktopAdapter()
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const text = () => document.body.innerText

// What the notes say: Russian, a long enough text. (The commands that write and read a file in the
// application normalise line endings, so byte-exact CRLF and BOM are checked by the Rust tests of
// the ports, not here.)
const ONE = "# Первая заметка\nТекст первой заметки, которая идёт между компьютерами.\n"
const TWO = "Вторая заметка, которую потом удалят\n"
const EDITED = "# Первая заметка\nПравка на втором компьютере\n"

// Deadlines are monotonic (sync-wait.ts): a sleep or a wall-clock step cannot expire a wait.
function waitFor<T>(what: string, find: () => T | null | undefined | false, ms = 90000) {
  return waitUntil(what, find, {
    ms,
    intervalMs: 100,
    context: () => `Page text: ${text().slice(0, 700)}`,
  })
}

function waitForAsync<T>(
  what: string,
  find: () => Promise<T | null | undefined | false>,
  ms = 90000,
): Promise<T> {
  return waitUntil(what, find, { ms, intervalMs: 150, retryErrors: true })
}

function button(name: string): HTMLButtonElement | null {
  return (
    ([...document.querySelectorAll("button")].find(
      (b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === name,
    ) as HTMLButtonElement | undefined) ?? null
  )
}

async function press(name: string) {
  const target = await waitFor(`button "${name}"`, () => {
    const found = button(name)
    return found && !found.disabled ? found : null
  })
  target.click()
}

function radio(label: RegExp): HTMLInputElement | null {
  const found = [...document.querySelectorAll("label")].find((l) => label.test(l.textContent ?? ""))
  return (found?.querySelector('input[type="radio"]') as HTMLInputElement | null) ?? null
}

/** What the sync of this vault says now: shown with a failure, so that it can be understood. */
async function diagnose(): Promise<string> {
  try {
    return JSON.stringify(await port.vaultStatus())
  } catch (error) {
    return `no status: ${String(error)}`
  }
}

async function step(name: string, run: () => Promise<void>) {
  try {
    await run()
    results.push({ name, passed: true })
  } catch (error) {
    results.push({ name, passed: false, error: `${String(error)}\nstatus: ${await diagnose()}` })
    throw error
  }
}

/** Waits until the file holds `expected`; a different content is told in full. */
async function expectFile(path: string, expected: string, what: string) {
  let last: string | null = null
  await waitUntil(
    what,
    async () => {
      last = await readOrNull(path)
      return last === expected
    },
    {
      intervalMs: 150,
      context: () =>
        `expected ${JSON.stringify(expected)}, found ${last === null ? "nothing" : JSON.stringify(last)}`,
    },
  )
}

const readOrNull = async (path: string) => {
  try {
    return await adapter.readFile(path)
  } catch {
    return null
  }
}

async function connect(isFirst: boolean) {
  const base = { url: config.url!, allowHttp: true }
  await port.checkServer(base)
  if (isFirst) {
    const view = await port.prepareAccount({
      ...base,
      username: config.username!,
      enrollCode: config.enrollCode!,
      password: config.password!,
      deviceName: "Компьютер A",
    })
    const groups = view.recoveryCode.split("-")
    await port.confirmRecoveryCode(view.confirmGroups.map((position) => groups[position - 1]))
  } else {
    await port.signIn({
      ...base,
      username: config.username!,
      password: config.password!,
      deviceName: "Компьютер B",
    })
  }
}

const heard: string[] = []

// Files can already be readable while AppHooks is still holding the notification batch.
async function expectNotified(...paths: string[]) {
  await waitUntil(
    "watcher notifications for " + paths.join(", "),
    () => paths.every((path) => heard.some((item) => item.endsWith("/" + path))),
    { ms: 10_000, context: () => `events=${heard.length}` },
  )
}

async function openVault(name: string): Promise<string> {
  await adapter.loadVaultData(root)
  const vault = await adapter.createFolder(root, name)
  await adapter.loadVaultData(vault)
  // The watcher is what starts the sync of a vault that was switched on (as the workspace does).
  await adapter.startVaultWatcher(vault)
  return vault
}

function mountSettings() {
  ReactDOM.createRoot(document.getElementById("root")!).render(
    <React.StrictMode>
      <div style={{ maxWidth: 640, margin: "0 auto", padding: 24 }}>
        <SyncSettings port={port} />
      </div>
      <ConfirmDialogHost />
    </React.StrictMode>,
  )
}

async function untilIdle(what: string) {
  await waitForAsync(what, async () => {
    const status = await port.vaultStatus()
    return status.enabled && status.phase === "idle" && status.lastSyncMs !== null
  })
}

async function run() {
  const first = config.role === "a"
  const unlisten = await listen<{ kind: string; path: string }>("vault-file-changed", (event) => {
    heard.push(event.payload.path.replace(/\\/g, "/"))
  })
  void unlisten
  await step("this computer signs in to the account", () => connect(first))

  let vault = ""
  await step("a vault is opened and, on A, filled with notes", async () => {
    vault = await openVault(first ? "vault-a" : "vault-b")
    if (first) {
      await adapter.createFolder(vault, "Notes")
      await adapter.writeFile(joinStoragePath(vault, "Notes/one.md"), ONE)
      await adapter.writeFile(joinStoragePath(vault, "Notes/two.md"), TWO)
    }
  })

  mountSettings()
  await waitFor("the section of the vault", () =>
    document.querySelector('[data-testid="sync-vault"]'),
  )

  await step("the vault can be enabled without a legacy mark", async () => {
    const enable = await waitFor("the enable button", () => button("Включить синхронизацию"))
    if (enable.disabled) throw new Error("the enable button is unexpectedly disabled")
    if (
      document.querySelector('[data-testid="sync-test-warning"], [data-testid="sync-test-vault"]')
    ) {
      throw new Error("obsolete controls are still shown")
    }
  })

  if (!first) {
    await step("B finds the space of A on the server by its name", async () => {
      await waitForAsync("the shared space", async () => {
        const spaces = await port.listSpaces()
        return spaces.some((space) => space.name === config.spaceName)
      })
      const choice = await waitFor("the option to connect", () => radio(/Подключить существующее/))
      choice.click()
      const space = await waitFor("the space in the list", () =>
        radio(new RegExp((config.spaceName ?? "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))),
      )
      space.click()
    })
  } else {
    await step("A names the new space", async () => {
      const label = [...document.querySelectorAll("label")].find(
        (l) => l.textContent?.trim() === "Название",
      )
      const input = document.getElementById(label!.htmlFor) as HTMLInputElement
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!
      setter.call(input, config.spaceName!)
      input.dispatchEvent(new Event("input", { bubbles: true }))
    })
  }

  await step("the vault is switched on after its backup", async () => {
    await press("Включить синхронизацию")
    await waitFor("the status", () => document.querySelector('[data-testid="sync-status"]'))
    await untilIdle("the first pass")
    const status = await port.vaultStatus()
    if (!status.backupPath) throw new Error("the pre-sync backup is missing")
    if (status.spaceName !== config.spaceName) throw new Error(`name: ${status.spaceName}`)
  })

  // Opening a vault gives a note without an identity its `amby-id` (the index does that on every
  // open); that header is not a change made by the deletion.
  const withoutId = (body: string | null) =>
    body?.replace(/^---\namby-id: [0-9A-Z]+\n---\n/, "") ?? null

  // The upload summary cannot identify the written file. Require its exact contents on A.
  const expectPeerNote = (name: string, expected: string) =>
    waitForAsync(
      name,
      async () => withoutId(await readOrNull(joinStoragePath(vault, name))) === expected,
    )

  if (first) {
    await step("the first pass uploaded the notes of A", async () => {
      // The vault has two notes; the pass that follows switching on must have sent them.
      await waitForAsync("two uploads", async () => {
        const status = await port.vaultStatus()
        return (status.last?.uploaded ?? 0) >= 2 || status.itemErrors > 0 ? status : null
      })
      const status = await port.vaultStatus()
      if ((status.last?.uploaded ?? 0) < 2) throw new Error(`uploaded ${status.last?.uploaded}`)
    })
  }

  if (first) {
    await step("what B edits and creates arrives; the arrival is an external change", async () => {
      await expectPeerNote("from-b.md", "B has the vault\n")
      await expectFile(joinStoragePath(vault, "Notes/one.md"), EDITED, "the edit of B")
      await expectNotified("from-b.md", "Notes/one.md")
    })

    await step("the version replaced by the edit of B is in the history", async () => {
      const snapshots = await adapter.listSnapshots(joinStoragePath(vault, "Notes/one.md"))
      const replaced = snapshots.find((entry) => entry.reason === "sync-overwrite")
      if (!replaced) throw new Error(`no sync-overwrite snapshot: ${JSON.stringify(snapshots)}`)
      const body = await adapter.readSnapshotText(replaced.id)
      if (body.content !== ONE) throw new Error("the snapshot is not the replaced version")
    })

    await step("a note deleted here goes to the trash of the other computer", async () => {
      await adapter.deleteItem(vault, joinStoragePath(vault, "Notes/two.md"), "permanent")
      await expectPeerNote("b-saw-delete.md", "seen\n")
    })
  } else {
    await step("the vault of A arrives with the same text", async () => {
      await expectFile(joinStoragePath(vault, "Notes/one.md"), ONE, "one.md")
      await expectFile(joinStoragePath(vault, "Notes/two.md"), TWO, "two.md")
      await expectNotified("Notes/one.md")
    })

    await step("an edit and a new note go to A without a button", async () => {
      await waitForUpload(port, "the pass after the edit", async () => {
        await adapter.writeFile(joinStoragePath(vault, "Notes/one.md"), EDITED)
        await adapter.writeFile(joinStoragePath(vault, "from-b.md"), "B has the vault\n")
      })
    })

    await step("a deletion from A reaches B and goes to a trash", async () => {
      await waitForAsync(
        "the deletion",
        async () => (await readOrNull(joinStoragePath(vault, "Notes/two.md"))) === null,
      )
      // A deletion from another computer goes to the system trash when it takes the file, otherwise
      // to the trash of the vault (vault_fs.rs); the Rust tests check where. Here: gone, nothing lost.
      const trash = await adapter.listTrash()
      if (trash.some((entry) => entry.originalPath !== "Notes/two.md"))
        throw new Error(`unexpected trash entries: ${JSON.stringify(trash)}`)
      await waitForUpload(port, "the last pass", () =>
        adapter.writeFile(joinStoragePath(vault, "b-saw-delete.md"), "seen\n"),
      )
    })
  }

  await step("the screen ends calm: synchronised, nothing in the lists", async () => {
    await waitFor("synchronised", () => /Всё синхронизировано/.test(text()))
    const status = await port.vaultStatus()
    if (status.conflicts.length > 0)
      throw new Error(`conflicts: ${JSON.stringify(status.conflicts)}`)
    if (status.stop) throw new Error(`a stop: ${JSON.stringify(status.stop)}`)
  })

  // Appendix Л: deleting the server copy from the application keeps every local file on both
  // computers. A draft of recovery and a note stand for what must survive.
  // An unsaved text of an open note, kept by the same command the editor uses.
  const DRAFT = "# Первая заметка\nТекст, который ещё не сохранён\n"
  const readDraft = async () => {
    const found = await commands.readRecovery("native-draft", null, null, null)
    return found.status === "ok" ? (found.data?.content ?? null) : null
  }
  const notePath = joinStoragePath(vault, "Notes/one.md")
  let before: Record<string, string | null> = {}
  const keep = async () => {
    const saved = await commands.saveRecovery(
      "native-draft",
      "markdown",
      "Notes/one.md",
      DRAFT,
      null,
      null,
      null,
      null,
    )
    if (saved.status !== "ok") throw new Error(`the draft was not kept: ${saved.error}`)
    before = {
      note: withoutId(await readOrNull(notePath)),
      draft: await readDraft(),
      fromB: withoutId(await readOrNull(joinStoragePath(vault, "from-b.md"))),
    }
    if (before.note !== EDITED) throw new Error(`the note before deletion: ${before.note}`)
  }
  const kept = async () => {
    const after = {
      note: withoutId(await readOrNull(notePath)),
      draft: await readDraft(),
      fromB: withoutId(await readOrNull(joinStoragePath(vault, "from-b.md"))),
    }
    if (JSON.stringify(after) !== JSON.stringify(before))
      throw new Error(`local files changed: ${JSON.stringify({ before, after })}`)
  }
  /** Opening the vault again (as after a restart) must not switch the exchange back on. */
  const reopened = async () => {
    await adapter.stopVaultWatcher()
    await adapter.loadVaultData(vault)
    // Starting the watcher is what activates the sync of an open vault (as at start-up).
    await adapter.startVaultWatcher(vault)
    await sleep(3000)
    const status = await port.vaultStatus()
    if (status.enabled || status.phase !== "off")
      throw new Error(`the exchange came back: ${JSON.stringify(status)}`)
  }

  if (first) {
    await step("A waits until B is calm before deleting the server copy", async () => {
      await expectPeerNote("b-ready.md", "ready\n")
      await keep()
    })

    await step("A deletes the server copy with the exact name and current password", async () => {
      const row = await waitFor("the row of the space", () =>
        [...document.querySelectorAll('[data-testid="storage-row"]')].find(
          (candidate) =>
            candidate.querySelector('[data-testid="storage-name"]')?.textContent ===
            config.spaceName,
        ),
      )
      const trigger = row.querySelector("button")!
      trigger.dispatchEvent(
        new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerType: "mouse" }),
      )
      const item = await waitFor("the menu item", () =>
        [...document.querySelectorAll('[role="menuitem"]')].find(
          (candidate) => candidate.textContent?.trim() === "Удалить с сервера…",
        ),
      )
      ;(item as HTMLElement).click()
      const box = await waitFor("the confirmation", () =>
        document.querySelector('[role="alertdialog"]'),
      )
      if (!/Локальные файлы на устройствах останутся/.test(box.textContent ?? ""))
        throw new Error(`the confirmation does not promise local files: ${box.textContent}`)
      const action = await waitFor("the delete button", () => button("Удалить с сервера"))
      if (!action.disabled) throw new Error("the delete button works before the name is typed")
      const input = box.querySelector<HTMLInputElement>('input:not([type="password"])')
      const password = box.querySelector<HTMLInputElement>('input[type="password"]')
      if (!input || !password) throw new Error("the confirmation needs both name and password")
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!
      setter.call(input, config.spaceName!)
      input.dispatchEvent(new Event("input", { bubbles: true }))
      await sleep(0)
      if (!action.disabled) throw new Error("the name alone allowed deletion")
      setter.call(password, config.password!)
      password.dispatchEvent(new Event("input", { bubbles: true }))
      await press("Удалить с сервера")
      await waitFor("the result line", () =>
        /Копия на сервере удалена. Локальные файлы остались/.test(text()),
      )
      const spaces = await port.listSpaces()
      if (spaces.some((space) => space.name === config.spaceName))
        throw new Error("the space is still on the server")
      const status = await port.vaultStatus()
      if (status.enabled || status.linked || status.phase !== "off")
        throw new Error(`the vault is still linked: ${JSON.stringify(status)}`)
    })
  } else {
    await step("B is calm and tells A so", async () => {
      await keep()
      await waitForUpload(port, "the ready note", () =>
        adapter.writeFile(joinStoragePath(vault, "b-ready.md"), "ready\n"),
      )
    })

    await step("B finds its space gone and switches the exchange off by itself", async () => {
      await waitForAsync(
        "the deleted space",
        async () => {
          await port.runNow().catch(() => undefined)
          const status = await port.vaultStatus()
          return !status.enabled && status.errorCode === "space_deleted" ? status : null
        },
        120000,
      )
    })
  }

  await step("every local file stays byte for byte after the deletion", kept)
  await step("opening the vault again does not resume the exchange", async () => {
    await reopened()
    await kept()
  })
}

try {
  if (!config?.url || !config.username || !config.role || !config.password)
    throw new Error("The server, the user, the role and the password come from the environment")
  await run()
} catch (error) {
  if (results.every((r) => r.passed))
    results.push({ name: "harness", passed: false, error: String(error) })
}

const report = JSON.stringify({
  role: config?.role,
  passed: results.every((r) => r.passed),
  results,
})
document.getElementById("result")!.textContent = report
await adapter.loadVaultData(root)
await adapter.writeFile(joinStoragePath(root, "result.json"), report)
