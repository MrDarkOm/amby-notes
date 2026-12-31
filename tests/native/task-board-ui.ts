// Native check of the task board (docs/native-ui-smoke.md): the real application in a real window,
// driven by a fixed list of steps. Each step is plain DOM and storage code written here; nothing is
// read from a file and run. The runner (scripts/run-native-task-board.mjs) takes the screenshots and
// makes the one change from the command line, and talks to this page only through two files in the
// disposable vault: `shot-state.json` (written here) and `shot-ack.json` (written by the runner).
import "../../src/main"
import { getCurrentWindow, LogicalSize } from "@tauri-apps/api/window"
import i18n from "@/lib/i18n"
import { readFile, writeFile } from "@/lib/storage"
import { useVaultStore } from "@/components/workspace/use-vault-store"
import { useOverlaysStore } from "@/components/workspace/use-overlays-store"
import { useSettingsStore } from "@/components/workspace/use-settings-store"

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const vault = () => useVaultStore.getState().vault
const file = (relative: string) => `${vault()}/${relative}`

async function waitFor<T>(what: string, find: () => T | null | undefined | false, ms = 30000) {
  const started = Date.now()
  for (;;) {
    const found = find()
    if (found) return found as T
    if (Date.now() - started > ms)
      throw new Error(
        `Timed out waiting for ${what}. Page text: ${document.body.innerText.slice(0, 500)}`,
      )
    await sleep(100)
  }
}

async function waitForAsync<T>(
  what: string,
  find: () => Promise<T | null | undefined | false>,
  ms = 30000,
) {
  const started = Date.now()
  for (;;) {
    const found = await find().catch(() => null)
    if (found) return found as T
    if (Date.now() - started > ms) throw new Error(`Timed out waiting for ${what}`)
    await sleep(150)
  }
}

const query = <T extends Element>(selector: string, within: ParentNode = document) =>
  within.querySelector<T>(selector)

function click(element: Element) {
  ;(element as HTMLElement).click()
}

function type(input: HTMLInputElement, text: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set
  setter?.call(input, text)
  input.dispatchEvent(new Event("input", { bubbles: true }))
}

/** A menu button opens on a pointer press or a key, not on `click()`. */
function openMenu(trigger: HTMLElement) {
  trigger.focus()
  trigger.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
  )
}

let step = 0
/** Tells the runner to take a screenshot (and maybe do its part), and waits for its answer. */
async function shot(name: string) {
  step += 1
  await writeFile(file("shot-state.json"), JSON.stringify({ step, name }))
  await waitForAsync(
    `the runner to answer ${name}`,
    async () => {
      const ack = JSON.parse(await readFile(file("shot-ack.json"))) as { step: number }
      return ack.step >= step
    },
    120000,
  )
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`Failed: ${message}`)
}

const lane = (label: string) =>
  Array.from(document.querySelectorAll<HTMLElement>("[data-lane-drop]")).find((element) =>
    element.getAttribute("aria-label")?.startsWith(label),
  )

/** A press, a move and a release on the card, as a mouse does it. */
async function dragCard(card: HTMLElement, target: HTMLElement) {
  const from = card.getBoundingClientRect()
  const to = target.getBoundingClientRect()
  const start = { clientX: from.left + 20, clientY: from.top + 10 }
  const base = { bubbles: true, button: 0, isPrimary: true, pointerId: 1, pointerType: "mouse" }
  card.dispatchEvent(new PointerEvent("pointerdown", { ...base, ...start }))
  for (const fraction of [0.2, 0.5, 1]) {
    window.dispatchEvent(
      new PointerEvent("pointermove", {
        ...base,
        clientX: start.clientX + (to.left + 40 - start.clientX) * fraction,
        clientY: start.clientY + (to.top + 60 - start.clientY) * fraction,
      }),
    )
    await sleep(60)
  }
  window.dispatchEvent(
    new PointerEvent("pointerup", { ...base, clientX: to.left + 40, clientY: to.top + 60 }),
  )
}

async function scenario() {
  await waitFor("the open vault", () => vault())
  const config = JSON.parse(await readFile(file("director-config.json"))) as { language: string }
  await useSettingsStore
    .getState()
    .setPrefs({ language: config.language === "ru" ? "ru" : "en", theme: "light" })
  await i18n.changeLanguage(config.language)
  const t = i18n.getFixedT(config.language)
  const names = ["todo", "inProgress", "review", "done"].map((key) =>
    t(`databaseKinds.labels.status:${key}`, { nsSeparator: false }),
  )

  assert(
    names.join("|") ===
      (config.language === "ru"
        ? "К выполнению|В работе|На проверке|Готово"
        : "To Do|In Progress|Review|Done"),
    `the column names are real words, not ${names.join("|")}`,
  )
  openMenu(
    await waitFor("the Create button", () => query<HTMLElement>('[data-help-target="create"]')),
  )
  await waitFor("the Create menu", () => query('[role="menu"] [data-new-item="database"]'))
  await shot("new-dialog")
  click(query('[data-new-item="database"]')!)
  const kinds = await waitFor("the kind list", () => query('[role="radiogroup"]'))
  assert(kinds.querySelectorAll('[role="radio"]').length === 2, "two kinds are offered")
  assert(
    kinds.querySelector('[role="radio"]')?.getAttribute("data-database-kind") === "empty",
    "Empty is first",
  )
  await shot("kind-list")
  click(query('[data-database-kind="taskBoard"]')!)
  const name = await waitFor("the name field", () =>
    query<HTMLInputElement>("#global-new-database-name"),
  )
  await waitFor("the board chosen", () => name.value === t("databaseKinds.defaultName"))
  await shot("board-chosen")
  click(query('[role="dialog"] button[type="submit"]')!)

  // Four named columns, and the Board is the view that opens.
  await waitFor("the four columns", () => names.every((label) => lane(label)))
  const board = JSON.parse(
    await readFile(
      file(`${t("databaseKinds.defaultName")}/${t("databaseKinds.defaultName")}.json`),
    ),
  )
  assert(
    board.views[0].layout === "board" && board.defaultViewId === board.views[0].viewId,
    "Board first",
  )
  assert(board.views[1].layout === "table", "Table second")
  // A Status is never empty: exactly the four columns, no fifth "No value" column.
  assert(
    document.querySelectorAll("[data-lane-drop]").length === 4,
    `exactly four lanes on a new board, not ${document.querySelectorAll("[data-lane-drop]").length}`,
  )
  await shot("board")

  // A card in a column.
  const title = "Fix the helmet"
  click(await waitFor("the card button", () => query("button", lane(names[0])!)))
  const input = await waitFor("the card dialog", () =>
    query<HTMLInputElement>('[role="dialog"] input'),
  )
  type(input, title)
  await sleep(150)
  const create = Array.from(
    document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button'),
  ).find((button) => button.textContent === t("common.create"))
  click(create!)
  await waitFor("the card in the first column", () => lane(names[0])?.textContent?.includes(title))
  const folder = t("databaseKinds.defaultName")
  const rowPath = file(`${folder}/${title}.md`)
  const before = await readFile(rowPath)
  const manifestBefore = await readFile(file(`${folder}/${folder}.json`))
  // The column's "+" starts from the default template: its headings are there, and the column's
  // status is written exactly once.
  for (const key of ["description", "criteria", "notes"]) {
    const heading = t(`databaseKinds.labels.heading:${key}`, { nsSeparator: false })
    assert(before.includes(heading), `the card has the template heading "${heading}"`)
  }
  const criterion = t("databaseKinds.labels.item:criterion", { nsSeparator: false })
  assert(
    before.split("\n").includes(`- [ ] ${criterion}`),
    `the card has the checklist line "- [ ] ${criterion}"`,
  )
  const statusLines = before.split("\n").filter((line) => line.includes(names[0]))
  assert(
    statusLines.length === 1,
    `the first column's status is written exactly once, not ${statusLines.length} times`,
  )
  // The open card shows a real checkbox for that item, not a bullet with the text "[ ]".
  const box = await waitFor("the checkbox of the checklist item", () =>
    query<HTMLInputElement>('li[data-checked] input[type="checkbox"]'),
  )
  assert(!box.checked, "the checklist item is unchecked")
  assert(
    !Array.from(document.querySelectorAll(".ProseMirror li")).some((item) =>
      item.textContent?.includes("[ ]"),
    ),
    'no list item shows the literal text "[ ]"',
  )
  await shot("card-added")

  // The new card opens on top of the board: close it, so that the board itself is checked and shot.
  document.activeElement?.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
  )
  await waitFor("the closed card", () => !query('[role="dialog"]'))
  await sleep(400)
  await shot("board-with-card")

  // Move it: one line of one file changes.
  const card = query<HTMLElement>("[data-index]", lane(names[0])!)?.firstElementChild
  assert(card, "the card is in the first column")
  await dragCard(card as HTMLElement, lane(names[1])!)
  const after = await waitForAsync("the moved row", async () => {
    const text = await readFile(rowPath)
    return text !== before && text
  })
  const was = before.split("\n")
  const now = after.split("\n")
  const changed = now.filter((line, index) => line !== was[index]).length
  assert(was.length === now.length && changed === 1, `exactly one line changed, not ${changed}`)
  assert(after.includes(names[1]), "the row names the new column")
  assert(
    (await readFile(file(`${folder}/${folder}.json`))) === manifestBefore,
    "the manifest is untouched",
  )
  await waitFor("the card in the second column", () => lane(names[1])?.textContent?.includes(title))
  await shot("card-moved")

  // The command line changes it (the runner runs `amby db set`); the open board follows.
  await shot("cli-set")
  await waitFor("the card in Review", () => lane(names[2])?.textContent?.includes(title), 20000)
  await shot("after-cli")

  // A page file without a status line appears from outside (the runner writes it): it shows in the
  // first column as the default, no fifth column appears, and its bytes stay exactly as written.
  const outsideName = "Outside row"
  await shot("outside-row")
  await waitFor("the outside row in the first column", () =>
    lane(names[0])?.textContent?.includes(outsideName),
  )
  assert(
    document.querySelectorAll("[data-lane-drop]").length === 4,
    "still four lanes after a row without a status arrives",
  )
  // The bytes are compared by the runner: reading through the application may unify line ends.
  await shot("outside-row-shown")

  // A card made through the "+" of the second column: its status once, and the template body.
  const second = "Check the visor"
  click(await waitFor("the second column's card button", () => query("button", lane(names[1])!)))
  const secondInput = await waitFor("the second card dialog", () =>
    query<HTMLInputElement>('[role="dialog"] input'),
  )
  type(secondInput, second)
  await sleep(150)
  click(
    Array.from(document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')).find(
      (button) => button.textContent === t("common.create"),
    )!,
  )
  await waitFor("the second card in the second column", () =>
    lane(names[1])?.textContent?.includes(second),
  )
  const secondFile = await waitForAsync("the second card's file", async () =>
    readFile(file(`${folder}/${second}.md`)),
  )
  const secondLines = secondFile.split("\n")
  assert(
    secondLines.filter((line) => line.includes(names[1])).length === 1,
    "the second column's status is written exactly once",
  )
  assert(
    !secondLines.some((line) => line.includes(names[0])),
    "the template's own status is replaced by the column's",
  )
  for (const key of ["description", "criteria", "notes"]) {
    const heading = t(`databaseKinds.labels.heading:${key}`, { nsSeparator: false })
    assert(secondFile.includes(heading), `the second card has the template heading "${heading}"`)
  }
  assert(secondLines.includes(`- [ ] ${criterion}`), "the second card has the checklist line")
  document.activeElement?.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
  )
  await waitFor("the second card closed", () => !query('[role="dialog"]'))
  await sleep(400)
  await shot("second-card")

  // Undo removes the second card (its file, restorably) and leaves the first card's file byte for
  // byte as it was; Redo puts the same bytes back. The removal goes to the system trash here,
  // which is fine for a throwaway file of a disposable vault.
  const secondPath = file(`${folder}/${second}.md`)
  const firstBytes = await readFile(rowPath)
  const floating = (word: string) =>
    // The page's own bar has the same two buttons for its text; the database's are the ones without
    // `data-help-target` after it.
    Array.from(
      document.querySelectorAll<HTMLButtonElement>(
        `button[aria-label^="${t(word, { shortcut: "@@" }).split("@@")[0].trim()}"]`,
      ),
    )
      .filter((button) => !button.hasAttribute("data-help-target") && !button.disabled)
      .pop()
  click(await waitFor("the enabled Undo button", () => floating("docEditor.undo")))
  await waitFor(
    "the second card gone from its column",
    () => !lane(names[1])?.textContent?.includes(second),
  )
  await waitForAsync("the second card's file removed", async () =>
    readFile(secondPath).then(
      () => false,
      () => true,
    ),
  )
  assert(
    (await readFile(rowPath)) === firstBytes,
    "the first card's file is byte for byte as it was",
  )
  await shot("undone")
  click(await waitFor("the enabled Redo button", () => floating("docEditor.redo")))
  await waitFor("the second card back", () => lane(names[1])?.textContent?.includes(second))
  assert((await readFile(secondPath)) === secondFile, "Redo restored the same bytes")
  assert((await readFile(rowPath)) === firstBytes, "the first card's file is still untouched")
  await shot("redone")

  // The page menu copies the instructions for an agent. The runner compares the clipboard with what
  // `amby db guide` prints. The page's click carries no user gesture, so this is stricter than a person's.
  const trigger = await waitFor("the page menu button", () =>
    query<HTMLElement>(`button[aria-label="${t("docEditor.moreActions")}"]`),
  )
  openMenu(trigger)
  const guideItem = await waitFor("the menu item", () =>
    Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]')).find(
      (item) => item.textContent?.trim() === t("docEditor.copyAgentGuide"),
    ),
  )
  guideItem.scrollIntoView({ block: "nearest" })
  await sleep(300)
  await shot("database-menu")
  click(guideItem)
  await sleep(1500)
  await shot("guide-copied")

  // Dark, then the smallest window the application allows.
  await useSettingsStore.getState().setPrefs({ theme: "dark" })
  await sleep(500)
  await shot("dark")
  await getCurrentWindow().setSize(new LogicalSize(720, 480))
  await sleep(600)
  await shot("smallest-dark")
  await useSettingsStore.getState().setPrefs({ theme: "light" })
  await sleep(500)
  await shot("smallest-light")

  // Search opened from a row of the tree: after another page is chosen the focus is not on that row,
  // whose Delete and F2 would act on the previous page; after Escape it is back on it.
  await getCurrentWindow().setSize(new LogicalSize(1280, 800))
  await sleep(800)
  const row = () => query<HTMLElement>('[data-tree-item-id][tabindex="0"]')
  const openSearch = async () => {
    const focused = await waitFor("a row of the tree", row)
    focused.focus()
    assert(document.activeElement === focused, "the row has the focus")
    useOverlaysStore.getState().setSearchOpen(true)
    const field = await waitFor("the search field", () =>
      query<HTMLInputElement>('[role="dialog"] input'),
    )
    return { focused, field }
  }
  const dismissed = await openSearch()
  dismissed.field.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
  )
  await waitFor("the dismissed search", () => !query('[role="dialog"]'))
  await sleep(600)
  assert(document.activeElement === dismissed.focused, "Escape gives the focus back to the row")
  const chosen = await openSearch()
  type(chosen.field, "Lifecycle")
  await sleep(1500)
  chosen.field.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
  )
  await waitFor("the closed search", () => !query('[role="dialog"]'))
  await sleep(800)
  assert(
    !document.activeElement?.closest('[role="tree"]'),
    "after a choice the focus is not on a row of the tree",
  )
  await shot("search-chosen")
  await writeFile(file("shot-state.json"), JSON.stringify({ step: 999, name: "done" }))
}

if ("__TAURI_INTERNALS__" in window) {
  void scenario().catch(async (error) => {
    const message = error instanceof Error ? error.message : String(error)
    try {
      await writeFile(
        file("shot-state.json"),
        JSON.stringify({ step: -1, name: "failed", message }),
      )
    } catch {
      // The runner also gives up when the state file never changes.
    }
  })
}
