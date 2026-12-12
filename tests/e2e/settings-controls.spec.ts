import { expect } from "@playwright/test"
import { loadLocale } from "../../src/locales/resources"
import { seedVault, test } from "./support"

for (const language of ["de", "ru", "fr", "pl"] as const) {
  test(`editor settings controls fit their content (${language})`, async ({ page }) => {
    const t = (await loadLocale(language)) as typeof import("../../src/locales/ru").ru
    await page.setViewportSize({ width: 1024, height: 720 })
    await page.addInitScript(
      (prefs) => localStorage.setItem("amby:g:settings.json", JSON.stringify({ prefs })),
      { language },
    )
    await seedVault(page, { Note: "Text\n" })
    await page.goto("/?ambyView=settings")
    await page.getByRole("tab", { name: t.settings.tabs.editor, exact: true }).click()

    // The note-pages select shows its whole value, not a truncated one.
    const value = page.locator('[data-slot="select-value"]').last()
    await expect(value).toHaveText(t.settings.editor.notePagesFlagged)
    const clipped = await value.evaluate((el) => el.scrollWidth - el.clientWidth)
    expect(clipped, "select value is clipped").toBeLessThanOrEqual(0)
    const trigger = await page.locator('[data-slot="select-trigger"]').last().boundingBox()
    expect(trigger!.width).toBeLessThanOrEqual(288)

    // The number stepper sits in padding of its own, clear of the digits.
    const input = page.locator('input[type="number"]').first()
    const padding = await input.evaluate((el) => parseFloat(getComputedStyle(el).paddingRight))
    expect(padding).toBeGreaterThanOrEqual(24)
  })
}
