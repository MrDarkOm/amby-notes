import { expect, type Page } from "@playwright/test"
import { localeResources } from "../../src/locales/resources"
import { seedVault, test } from "./support"

const { settings, common } = localeResources.ru.translation
const editor = settings.appearance.themeEditor
const copyTitle = editor.copyName.replace("{{name}}", settings.appearance.themeDark)
const dock = (page: Page, id: string) => page.locator(`[data-activity-button="${id}"]`).first()
const accent = (page: Page) =>
  page.evaluate(() => document.documentElement.style.getPropertyValue("--color-accent"))
const field = (page: Page) =>
  page.getByRole("textbox", {
    name: editor.valueFor.replace("{{name}}", editor.tokens["color-accent"]),
    exact: true,
  })

async function openEditor(page: Page, button: string) {
  await dock(page, "settings").click()
  await page.getByRole("tab", { name: settings.tabs.appearance, exact: true }).click()
  await page.getByRole("button", { name: button, exact: true }).click()
  await expect(page.getByRole("dialog", { name: copyTitle, exact: true })).toBeVisible()
}

test("edits a theme live, restores it on cancel and keeps it after save and reload", async ({
  page,
}) => {
  await seedVault(page, { "Theme editor": "Check the theme editor" })
  await openEditor(page, editor.duplicate)
  const before = await accent(page)

  await field(page).fill("#12ab34")
  await expect.poll(() => accent(page)).toBe("#12ab34")

  // Cancel asks once, and discarding restores exactly the previous theme.
  await page.getByRole("button", { name: common.cancel, exact: true }).click()
  await page.getByRole("alertdialog").getByRole("button", { name: editor.discardConfirm }).click()
  await expect(page.getByRole("dialog", { name: copyTitle, exact: true })).toHaveCount(0)
  expect(await accent(page)).toBe(before)
  const stored = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem("amby:g:settings.json") ?? "{}"))
  expect((await stored()).themeLibrary?.themes ?? []).toEqual([])

  // Save writes the theme into the library and applies it.
  await page.getByRole("button", { name: editor.duplicate, exact: true }).click()
  await field(page).fill("#12ab34")
  await page.getByRole("button", { name: editor.save, exact: true }).click()
  await expect(page.getByRole("dialog", { name: copyTitle, exact: true })).toHaveCount(0)
  await expect.poll(() => accent(page)).toBe("#12ab34")
  const saved = (await stored()).themeLibrary.themes
  expect(saved).toHaveLength(1)
  expect(saved[0].tokens["--color-accent"]).toBe("#12ab34")
  expect((await stored()).themes).toBeUndefined()

  await page.reload()
  await expect(page.locator("html")).toHaveAttribute("data-amby-theme", saved[0].id)
  await expect.poll(() => accent(page)).toBe("#12ab34")
})
