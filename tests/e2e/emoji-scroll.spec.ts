import { expect, type Page } from "@playwright/test"
import { ru } from "../../src/locales/ru"
import { openInLive, seedVault, test } from "./support"

/** The wheel over the grid moves it, wherever the picker was opened from. */
async function expectWheelScrolls(page: Page) {
  const picker = page.locator(".amby-emoji-picker-panel [data-amby-emoji-picker]")
  await expect(picker).toBeVisible()
  await page.waitForTimeout(500)
  const box = (await picker.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.wheel(0, 400)
  await expect
    .poll(() => picker.evaluate((el) => el.shadowRoot!.querySelector(".scroll")!.scrollTop))
    .toBeGreaterThan(100)
}

test.beforeEach(async ({ page }) => {
  await seedVault(page, { Plan: "> [!NOTE] 💡\n> Body.\n\nText.\n" })
  await openInLive(page, "Plan")
})

test("from the title of a note", async ({ page }) => {
  await page.getByRole("button", { name: ru.docEditor.changeIcon, exact: true }).click()
  await expectWheelScrolls(page)
})

test("from the context menu of the tree", async ({ page }) => {
  await page.getByRole("treeitem", { name: "Plan" }).click({ button: "right" })
  await page.getByRole("menuitem", { name: ru.tree.fileAppearance, exact: true }).click()
  await expectWheelScrolls(page)
})
