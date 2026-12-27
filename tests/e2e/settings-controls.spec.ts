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
    await page.locator('[data-activity-button="settings"]').first().click()
    const dialog = page.getByRole("dialog", { name: t.settings.window.title })
    await dialog.getByRole("tab", { name: t.settings.tabs.editor, exact: true }).click()

    // The note-pages select shows its whole value, not a truncated one.
    const value = dialog.locator('[data-slot="select-value"]').last()
    await expect(value).toHaveText(t.settings.editor.notePagesFlagged)
    const clipped = await value.evaluate((el) => el.scrollWidth - el.clientWidth)
    expect(clipped, "select value is clipped").toBeLessThanOrEqual(0)
    const trigger = await dialog.locator('[data-slot="select-trigger"]').last().boundingBox()
    expect(trigger!.width).toBeLessThanOrEqual(288)

    // No native stepper beside the digits, and the arrow keys still step the value.
    const input = dialog.locator('input[type="number"]').first()
    expect(await input.evaluate((el) => getComputedStyle(el).appearance)).toBe("textfield")
    const before = Number(await input.inputValue())
    await input.focus()
    await page.keyboard.press("ArrowUp")
    expect(Number(await input.inputValue())).toBeGreaterThan(before)
  })
}

test("each settings section opens scrolled to the top", async ({ page }) => {
  const t = (await loadLocale("en")) as typeof import("../../src/locales/en").en
  await page.setViewportSize({ width: 1024, height: 400 })
  await page.addInitScript(() =>
    localStorage.setItem("amby:g:settings.json", JSON.stringify({ prefs: { language: "en" } })),
  )
  await seedVault(page, { Note: "Text\n" })
  // The activity bar still moves its buttons while the app starts, so a click right away can land on
  // the neighbour of Settings.
  await expect(page.getByRole("tree").getByRole("treeitem").first()).toBeVisible()
  await page.locator('[data-activity-button="settings"]').first().click()
  const dialog = page.getByRole("dialog", { name: t.settings.window.title })
  const panel = dialog.locator(".settings-section-panel")
  await dialog.getByRole("tab", { name: t.settings.tabs.appearance, exact: true }).click()
  await expect
    .poll(() => panel.evaluate((el) => el.scrollHeight - el.clientHeight))
    .toBeGreaterThan(100)
  await panel.evaluate((el) => el.scrollTo(0, el.scrollHeight))
  expect(await panel.evaluate((el) => el.scrollTop)).toBeGreaterThan(100)

  await dialog.getByRole("tab", { name: t.settings.tabs.general, exact: true }).click()
  await expect.poll(() => panel.evaluate((el) => el.scrollTop)).toBe(0)
})

test("the app icon section keeps the side padding of the other settings", async ({ page }) => {
  const t = (await loadLocale("en")) as typeof import("../../src/locales/en").en
  await page.addInitScript(() =>
    localStorage.setItem("amby:g:settings.json", JSON.stringify({ prefs: { language: "en" } })),
  )
  await seedVault(page, { Note: "Text\n" })
  await expect(page.getByRole("tree").getByRole("treeitem").first()).toBeVisible()
  await page.locator('[data-activity-button="settings"]').first().click()
  const dialog = page.getByRole("dialog", { name: t.settings.window.title })
  await dialog.getByRole("tab", { name: t.settings.tabs.appearance, exact: true }).click()
  const left = async (text: string) =>
    (await dialog.getByText(text, { exact: true }).last().boundingBox())!.x
  expect(await left(t.settings.appearance.appIconToneLabel)).toBeCloseTo(
    await left(t.settings.appearance.glassStyle),
    0,
  )
})
