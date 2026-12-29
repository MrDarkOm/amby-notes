import { expect, type Locator, type Page } from "@playwright/test"
import { localeResources } from "../../src/locales/resources"
import { openWideDatabase } from "./database-desktop-mock"
import { seedVault, test } from "./support"

// Regressions found by the desktop visual review: narrow windows, long labels, focus and Escape.

const ru = localeResources.ru.translation
const NARROW = { width: 700, height: 620 }

async function openSettings(page: Page, tab: keyof typeof ru.settings.tabs) {
  await page.emulateMedia({ colorScheme: "light" })
  await page.addInitScript(() => {
    localStorage.setItem(
      "amby:g:settings.json",
      JSON.stringify({ prefs: { theme: "light", language: "ru" } }),
    )
  })
  await seedVault(page, { Note: "# Note\n" })
  await page.locator('[data-activity-button="settings"]').first().click()
  const dialog = page.getByRole("dialog", { name: ru.settings.window.title })
  await dialog.getByRole("tab", { name: ru.settings.tabs[tab], exact: true }).click()
  return dialog
}

const isCut = (label: Locator) =>
  label.evaluate((element) => element.scrollWidth > element.clientWidth + 1)

const right = (locator: Locator) =>
  locator.boundingBox().then((box) => (box ? box.x + box.width : Number.NaN))

test("a settings row in a narrow window keeps its text readable beside wide controls", async ({
  page,
}) => {
  await page.setViewportSize(NARROW)
  const dialog = await openSettings(page, "appearance")
  const row = dialog.getByRole("group", {
    name: ru.settings.appearance.themeEditor.rowLabel,
  })
  await expect(row).toBeVisible()
  const label = await row
    .getByText(ru.settings.appearance.themeEditor.rowLabel, { exact: true })
    .boundingBox()
  const button = await row
    .getByRole("button", { name: ru.settings.appearance.themeEditor.newTheme })
    .boundingBox()
  // One line, not a column of broken words.
  expect(label!.height).toBeLessThanOrEqual(24)
  // The buttons sit beside the text or below it, never over it.
  const apart = button!.y >= label!.y + label!.height || button!.x >= label!.x + label!.width
  expect(apart).toBe(true)
})

test("long plugin and module names are shown whole", async ({ page }) => {
  const dialog = await openSettings(page, "plugins")
  const autoUpdate = dialog.getByText(ru.settings.plugins.autoUpdate, { exact: true })
  await expect(autoUpdate).toBeVisible()
  expect(await isCut(autoUpdate)).toBe(false)

  await dialog.getByRole("tab", { name: ru.settings.tabs.modules, exact: true }).click()
  const daily = dialog.getByText("Ежедневные заметки", { exact: true }).first()
  await expect(daily).toBeVisible()
  expect(await isCut(daily)).toBe(false)
})

test("plugin details fit a narrow window", async ({ page }) => {
  await page.setViewportSize(NARROW)
  const dialog = await openSettings(page, "plugins")
  await dialog.getByRole("button", { name: ru.settings.plugins.store, exact: true }).click()
  const store = page.getByRole("region", { name: ru.settings.plugins.store, exact: true })
  const share = store.getByRole("button", { name: ru.settings.plugins.shareLink })
  await expect(share).toBeVisible()
  expect(await right(share)).toBeLessThanOrEqual((await right(store)) - 4)
})

test("a tab pressed with the mouse gets no focus border after a key was used", async ({ page }) => {
  const dialog = await openSettings(page, "appearance")
  await dialog.getByRole("combobox").first().click()
  await page.keyboard.press("Escape")
  const tab = dialog.getByRole("tab", { name: ru.settings.tabs.interface, exact: true })
  await tab.click()
  await expect(tab).toHaveAttribute("aria-selected", "true")
  await expect(tab).toHaveCSS("border-top-color", "rgba(0, 0, 0, 0)")
})

test("Escape closes the icon picker of a database row", async ({ page }) => {
  await openWideDatabase(page)
  await page.getByRole("grid").first().waitFor()
  const trigger = page.getByRole("button", { name: "Сменить иконку страницы" }).first()
  await trigger.click()
  await expect(trigger).toHaveAttribute("aria-expanded", "true")
  await expect(page.locator(".amby-emoji-picker-panel")).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(page.locator(".amby-emoji-picker-panel")).toHaveCount(0)
  await expect(trigger).toHaveAttribute("aria-expanded", "false")
})
