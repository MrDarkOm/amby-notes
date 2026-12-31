import { expect } from "@playwright/test"
import { liveEditor, openInLive, openNote, seedVault, storedMarkdown, test } from "./support"

// Card D06: underline used to take the bold and the link of a text away on save.
test("bold and underline typed with the keys survive switching notes", async ({ page }) => {
  await seedVault(page, { Styled: "word end\n", Other: "Another note\n" })
  await openInLive(page, "Styled")
  const editor = liveEditor(page)
  // Selected with the keys: a double click takes the space after the word on Windows.
  // At the left edge of the text; Home does not move the caret on a Mac.
  await editor.getByText("word end").click({ position: { x: 1, y: 8 } })
  for (let i = 0; i < "word".length; i++) await page.keyboard.press("Shift+ArrowRight")
  await page.keyboard.press("ControlOrMeta+b")
  await page.keyboard.press("ControlOrMeta+u")
  await expect.poll(() => storedMarkdown(page, "Styled")).toContain("**<u>word</u>** end")

  await openNote(page, "Other")
  await expect(liveEditor(page)).toContainText("Another note")
  await openNote(page, "Styled")
  await expect(liveEditor(page).locator("strong")).toHaveText("word")
  await expect(liveEditor(page).locator("u")).toHaveText("word")
})

test("a pasted underlined link keeps its address after switching notes", async ({ page }) => {
  await seedVault(page, { Styled: "start\n", Other: "Another note\n" })
  await openInLive(page, "Styled")
  await liveEditor(page).click()
  await page.evaluate(() => {
    const data = new DataTransfer()
    data.setData(
      "text/html",
      '<p>See <a href="https://example.com/a"><u><span style="color:#0563c1">the page</span></u></a>.</p>',
    )
    data.setData("text/plain", "See the page.")
    document
      .querySelector(".ProseMirror")!
      .dispatchEvent(
        new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
      )
  })
  await expect.poll(() => storedMarkdown(page, "Styled")).toContain("](https://example.com/a)")
  await openNote(page, "Other")
  await expect(liveEditor(page)).toContainText("Another note")
  await openNote(page, "Styled")
  await expect(liveEditor(page).locator('a[href="https://example.com/a"]')).toHaveText("the page")
})
