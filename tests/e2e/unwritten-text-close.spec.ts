import { expect, type Page } from "@playwright/test"
import { localeResources } from "../../src/locales/resources"
import { liveEditor, openInLive, openNote, seedVault, storedMarkdown, test } from "./support"

// D14: text the editor cannot write as Markdown must stay on screen. Closing the tab used to
// unmount the editor, and with it the only copy of the text.
const text = localeResources.ru.translation
const note = "Unwritten"
const initial = "Original text\n"

/** Types a word and, before it is serialized, makes the serializer throw on a document with it. */
async function typeAndBreakSerializer(page: Page) {
  await liveEditor(page).click()
  await page.evaluate(() => {
    interface Doc {
      type: { name: string }
      textContent: string
      forEach(visit: unknown): void
    }
    interface Transaction {
      insertText(text: string, position: number): Transaction
      setMeta(key: string, value: string): Transaction
    }
    const { editor } = document.querySelector(".ProseMirror") as unknown as {
      editor: {
        state: { doc: Doc; tr: Transaction }
        view: { dispatch(transaction: Transaction): void }
      }
    }
    const node = Object.getPrototypeOf(editor.state.doc) as Doc
    const forEach = node.forEach
    // Extensions walk the document too, while a transaction is applied. Only the serializer, which
    // runs outside of one, must fail.
    const view = Object.getPrototypeOf(editor.view) as typeof editor.view
    const dispatch = view.dispatch
    let applying = 0
    view.dispatch = function (transaction) {
      applying += 1
      try {
        dispatch.call(this, transaction)
      } finally {
        applying -= 1
      }
    }
    const flags = window as unknown as { __serializerBroken: boolean }
    node.forEach = function (this: Doc, visit) {
      if (
        flags.__serializerBroken &&
        applying === 0 &&
        this.type.name === "doc" &&
        this.textContent.includes("Precious")
      ) {
        throw new Error("cannot be written")
      }
      return forEach.call(this, visit)
    }
    editor.view.dispatch(editor.state.tr.insertText("Precious ", 1).setMeta("uiEvent", "paste"))
    flags.__serializerBroken = true
  })
  await expect(page.getByTestId("note-notice-save-failed")).toHaveCount(1)
}

const repairSerializer = (page: Page) =>
  page.evaluate(() => {
    ;(window as unknown as { __serializerBroken: boolean }).__serializerBroken = false
  })

const drafts = (page: Page) =>
  page.evaluate(() =>
    Object.keys(localStorage)
      .filter((key) => key.startsWith("amby:recovery-draft:"))
      .map((key) => localStorage.getItem(key) ?? ""),
  )

const tabs = (page: Page) => page.getByRole("tab").filter({ hasText: /Unwritten|Second/ })

async function tabMenu(page: Page, item: string) {
  await tabs(page).filter({ hasText: note }).click({ button: "right" })
  await page.getByRole("menuitem", { name: item, exact: true }).click()
}

async function expectKept(page: Page) {
  await expect(liveEditor(page)).toBeVisible()
  await expect(liveEditor(page)).toContainText("Precious Original text")
  expect(await storedMarkdown(page, note)).toBe(initial)
  // No draft can hold this text, so none may claim to: the editor is its only copy.
  expect((await drafts(page)).join()).not.toContain("Precious")
}

for (const [name, item] of [
  ["the last tab", text.tabs.closeTab],
  ["all tabs", text.tabs.closeAll],
] as const) {
  test(`closing ${name} keeps text that cannot be written, and a retry saves it`, async ({
    page,
  }) => {
    await seedVault(page, { [note]: initial })
    await openInLive(page, note)
    await typeAndBreakSerializer(page)

    await tabMenu(page, item)
    await expect(tabs(page)).toHaveCount(1)
    await expectKept(page)

    await repairSerializer(page)
    await tabMenu(page, item)
    await expect(tabs(page)).toHaveCount(0)
    await expect.poll(() => storedMarkdown(page, note)).toBe("Precious Original text\n")
    await expect.poll(() => drafts(page)).toEqual([])
    await openNote(page, note)
    await expect(liveEditor(page)).toContainText("Precious Original text")
  })
}

test("navigation, Source and focus mode keep text that cannot be written", async ({ page }) => {
  await seedVault(page, { [note]: initial, Second: "Second text\n" })
  await openInLive(page, note)
  await typeAndBreakSerializer(page)

  await page.getByRole("button", { name: text.docEditor.moreActions, exact: true }).click()
  await page.getByRole("menuitem", { name: text.docEditor.viewSource }).click()
  await expect(page.locator(".cm-editor")).toHaveCount(0)
  await expectKept(page)

  await openNote(page, "Second")
  await expect(page.locator(".ProseMirror:visible")).toContainText("Second text")
  await expect(tabs(page)).toHaveCount(2)
  await tabs(page).filter({ hasText: note }).getByText(note, { exact: true }).click()
  await expectKept(page)

  // Focus mode builds the editor again: it takes over the text.
  await page.getByRole("button", { name: text.docEditor.focusModeEnter }).first().click()
  await expectKept(page)

  await repairSerializer(page)
  await page.evaluate(() => window.dispatchEvent(new Event("amby:manual-save")))
  await expect.poll(() => storedMarkdown(page, note)).toBe("Precious Original text\n")
  await expect.poll(() => drafts(page)).toEqual([])
  await expect(page.getByTestId("note-notice-save-failed")).toHaveCount(0)
})
