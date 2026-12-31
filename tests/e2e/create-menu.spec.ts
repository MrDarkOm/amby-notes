import { expect, type Page } from "@playwright/test"
import { ru } from "../../src/locales/ru"
import { liveEditor, openInLive, seedVault, showCreateButton, test } from "./support"

const SHOTS = process.env.AMBY_E2E_SHOTS

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 760 })
  await showCreateButton(page)
  await seedVault(page, { Plan: "# Plan\n" })
  await openInLive(page, "Plan")
})

const menu = (page: Page) => page.getByRole("menu").first()
const panelButton = (page: Page) =>
  page
    .locator('[data-panel-side="left"]')
    .getByRole("button", { name: ru.filesPanel.create, exact: true })
/** The one in the window header. */
const headerButton = (page: Page) => page.locator('[data-help-target="create"]')

for (const [place, button] of [
  ["file panel", panelButton],
  ["window header", headerButton],
] as const) {
  test(`Create in the ${place} opens a menu, and the new note keeps the cursor`, async ({
    page,
  }) => {
    await button(page).click()
    await expect(menu(page)).toBeVisible()
    await expect(menu(page).locator('[data-new-item="web"]')).toHaveCount(0)
    await expect(page.getByRole("dialog")).toHaveCount(0)
    if (SHOTS)
      await page.screenshot({ path: `${SHOTS}/create-${place}.png`, animations: "disabled" })
    await menu(page).locator('[data-new-item="note"]').click()
    await expect(page.getByRole("menu")).toHaveCount(0)
    await expect(liveEditor(page)).toBeVisible()
    await expect(button(page)).not.toBeFocused()
  })
}

for (const [place, button] of [
  ["file panel", panelButton],
  ["window header", headerButton],
] as const) {
  test(`the menu of the ${place} works from the keyboard`, async ({ page }) => {
    await button(page).focus()
    await page.keyboard.press("Enter")
    await expect(menu(page).locator('[data-new-item="note"]')).toBeFocused()
    await page.keyboard.press("Escape")
    await expect(button(page)).toBeFocused()
    await page.keyboard.press("Enter")
    await menu(page).locator('[data-new-item="database"]').click()
    await expect(page.getByRole("dialog")).toBeVisible()
    await expect
      .poll(() => page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]'))))
      .toBe(true)
  })
}
