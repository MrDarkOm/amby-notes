import { expect } from "@playwright/test"
import { ru } from "../../src/locales/ru"
import { openInLive, seedVault, test } from "./support"

const SHOTS = process.env.AMBY_E2E_SHOTS

test("the pinned workspace is a flat row across the foot of the panel", async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 760 })
  await seedVault(page, { Plan: "# Plan\n" })
  await openInLive(page, "Plan")
  const row = page.locator("[data-workspace-switcher]")
  const button = row.getByRole("button")
  await expect(button).toHaveCSS("border-top-width", "1px")
  const framed = (await button.boundingBox())!

  await page.locator('[data-activity-button="settings"]').click()
  const dialog = page.getByRole("dialog")
  await dialog.getByRole("tab", { name: ru.settings.groups.interface }).click()
  const pin = dialog.getByRole("switch", { name: ru.settings.interface.pinWorkspace })
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/pin-settings.png` })
  await pin.click()
  await page.keyboard.press("Escape")
  await expect(dialog).toHaveCount(0)

  await expect(row).toHaveCSS("border-top-width", "1px")
  await expect(button).toHaveCSS("border-top-width", "0px")
  const flat = (await button.boundingBox())!
  expect(flat.width).toBeGreaterThan(framed.width + 16)
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/pin-on.png` })
  await button.click()
  await expect(page.getByText(ru.vaultPicker.choose)).toBeVisible()
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/pin-open.png` })
})
