import { expect, type Page } from "@playwright/test"
import { localeResources } from "../../src/locales/resources"
import { openInLive, seedVault, storedMarkdown, switchMode, test } from "./support"

const notes = Array.from({ length: 8 }, (_, index) => `Retention ${index + 1}`)
const first = notes[0]
const initial = "Original note text\n"

async function openInNewTab(page: Page, name: string) {
  await page
    .getByRole("tree")
    .getByRole("treeitem")
    .getByText(name, { exact: true })
    .click({ button: "right" })
  await page
    .getByRole("menuitem", {
      name: localeResources.ru.translation.tree.openInNewTab,
      exact: true,
    })
    .click()
}

for (const mode of ["source", "live"] as const) {
  test(`revisits an evicted ${mode} tab with its saved text and caret`, async ({ page }) => {
    await seedVault(page, Object.fromEntries(notes.map((name) => [name, initial])))
    await openInLive(page, first)
    if (mode === "source") await switchMode(page, "source")
    const activeEditor = page.locator(
      mode === "source" ? ".cm-content:visible" : ".ProseMirror:visible",
    )
    await activeEditor.getByText("Original note text", { exact: true }).click()
    // WebKit on macOS ignores Home in a contenteditable; Cmd+Left moves to the line start there.
    await page.keyboard.press(process.platform === "darwin" ? "Meta+ArrowLeft" : "Home")
    await page.keyboard.press("ArrowRight")
    await page.keyboard.type("X")
    const originalElement = await activeEditor.elementHandle()

    for (const note of notes.slice(1)) {
      await openInNewTab(page, note)
      await expect(page.locator(".ProseMirror:visible")).toContainText("Original note text")
    }
    await expect(page.getByRole("tab").filter({ hasText: /Retention [1-8]/ })).toHaveCount(8)
    await expect.poll(() => storedMarkdown(page, first)).toContain("OXriginal note text")
    await expect.poll(() => originalElement?.evaluate((element) => element.isConnected)).toBe(false)
    await expect(page.locator(".ProseMirror, .cm-editor")).toHaveCount(5)

    // Narrow tabs put the close button in the middle: click the title.
    await page.getByRole("tab").filter({ hasText: first }).getByText(first, { exact: true }).click()
    await expect(activeEditor).toContainText("OXriginal note text")
    await activeEditor.focus()
    await expect
      .poll(() =>
        activeEditor.evaluate((element) => {
          const selection = element.ownerDocument.getSelection()
          return selection && element.contains(selection.anchorNode) ? selection.anchorOffset : null
        }),
      )
      .toBe(2)

    if (mode === "source") {
      await page.locator('[data-help-target="undo"]:visible').click()
      await expect(activeEditor).toContainText("Original note text")
      await expect.poll(() => storedMarkdown(page, first)).toBe(initial)
    }
  })
}
