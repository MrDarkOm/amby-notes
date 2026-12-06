import { expect, type Page } from "@playwright/test"
import { localeResources } from "../../src/locales/resources"
import { seedVault, storedMarkdown, test } from "./support"

const { confirmations, settings } = localeResources.ru.translation
const workshop = settings.modules.creative
const dock = (page: Page, id: string) => page.locator(`[data-activity-button="${id}"]`).first()

test("installs and removes the Workshop in Plugins while preserving the vault", async ({
  page,
}) => {
  const markdown = "# Draft\n\nWorkshop content\n"
  await seedVault(page, { Draft: markdown })
  await expect(dock(page, "tags")).toBeVisible()
  await expect(dock(page, "creative")).toHaveCount(0)

  const plugins = page.getByRole("tab", { name: settings.tabs.plugins, exact: true })
  const storeButton = page.getByRole("button", { name: settings.plugins.store, exact: true })
  const store = page.getByRole("dialog", { name: settings.plugins.store, exact: true })
  const toggle = page.getByRole("switch", { name: workshop, exact: true })
  const closeSettings = page.getByRole("button", { name: settings.window.close, exact: true })
  await dock(page, "settings").click()
  await page.getByRole("tab", { name: settings.tabs.modules, exact: true }).click()
  await expect(toggle).toHaveCount(0)
  await plugins.click()
  await expect(page.getByText(settings.plugins.empty)).toBeVisible()

  await storeButton.click()
  await expect(store.getByText(workshop)).toBeVisible()
  await store.getByRole("button", { name: settings.plugins.install, exact: true }).click()
  await expect(store.getByRole("button", { name: settings.plugins.installed })).toBeDisabled()
  await page.keyboard.press("Escape")
  await expect(toggle).toBeChecked()
  await closeSettings.click()
  await expect(dock(page, "creative")).toBeVisible()

  await dock(page, "creative").click({ button: "right" })
  await page
    .getByRole("menuitem", {
      name: localeResources.ru.translation.activityBar.creativeSettings,
    })
    .click()
  await expect(plugins).toHaveAttribute("aria-selected", "true")
  const remove = page.getByRole("button", { name: settings.plugins.remove, exact: true })
  await remove.click()
  const confirmation = page.getByRole("alertdialog")
  await expect(confirmation.getByText(confirmations.removePlugin.description)).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(toggle).toBeChecked()
  await remove.click()
  await confirmation.getByRole("button", { name: confirmations.removePlugin.confirm }).click()
  await expect(page.getByText(settings.plugins.empty)).toBeVisible()
  await closeSettings.click()
  await expect(dock(page, "creative")).toHaveCount(0)
  expect(await storedMarkdown(page, "Draft")).toBe(markdown)

  await page.reload()
  await dock(page, "settings").click()
  await plugins.click()
  await expect(page.getByText(settings.plugins.empty)).toBeVisible()
  await storeButton.click()
  await store.getByRole("button", { name: settings.plugins.install, exact: true }).click()
  await expect(store.getByRole("button", { name: settings.plugins.installed })).toBeDisabled()
  await page.keyboard.press("Escape")
  await expect(toggle).toBeChecked()
  expect(await storedMarkdown(page, "Draft")).toBe(markdown)
})
