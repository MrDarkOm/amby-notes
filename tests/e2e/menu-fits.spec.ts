import { expect, type Locator, type Page } from "@playwright/test"
import { ru } from "../../src/locales/ru"
import { openInLive, seedVault, test } from "./support"

/** Set to a directory to save what the test sees, for looking at the design. */
const SHOTS = process.env.AMBY_E2E_SHOTS

async function expectInside(page: Page, panel: Locator) {
  await expect(panel).toBeVisible()
  const box = (await panel.boundingBox())!
  const size = page.viewportSize()!
  expect(box.y).toBeGreaterThanOrEqual(0)
  expect(box.x).toBeGreaterThanOrEqual(0)
  expect(box.y + box.height).toBeLessThanOrEqual(size.height)
  expect(box.x + box.width).toBeLessThanOrEqual(size.width)
  return box
}

test("the menus of the text toolbar open where there is room", async ({ page }) => {
  const lines = Array.from({ length: 40 }, (_, index) => `Line${index} words`)
  await seedVault(page, { Plan: lines.join("\n\n") })
  await openInLive(page, "Plan")
  const toolbar = page.locator(".amby-floating-menu")
  const ai = toolbar.getByRole("button", { name: ru.editorToolbar.ai, exact: true })
  const panel = toolbar.locator("[data-side]")

  // High in the window: under the toolbar.
  await page.getByText("Line2 words", { exact: true }).dblclick({ position: { x: 10, y: 8 } })
  await ai.click()
  const under = await expectInside(page, panel)
  expect(under.y).toBeGreaterThan((await toolbar.boundingBox())!.y)
  await ai.click()

  // The last line in sight: over the toolbar.
  const height = page.viewportSize()!.height
  const low = await page
    .locator(".ProseMirror p")
    .evaluateAll(
      (all, limit) => all.filter((p) => p.getBoundingClientRect().bottom < limit).length - 1,
      height - 80,
    )
  await page
    .locator(".ProseMirror p")
    .nth(low)
    .dblclick({ position: { x: 10, y: 8 } })
  await ai.click()
  const over = await expectInside(page, panel)
  expect(over.y).toBeLessThan((await toolbar.boundingBox())!.y)
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/menu-fits.png` })
})
