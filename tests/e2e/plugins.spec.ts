import { existsSync } from "node:fs"
import path from "node:path"
import { expect, type Page } from "@playwright/test"
import { localeResources } from "../../src/locales/resources"
import { seedVault, storedMarkdown, test } from "./support"

const { confirmations, settings } = localeResources.ru.translation
const workshop = settings.modules.creative
const dock = (page: Page, id: string) => page.locator(`[data-activity-button="${id}"]`).first()

function hasDevWorkshopRuntime(): boolean {
  if (process.env.AMBY_E2E_DEV !== "1") return false
  const envDir = (process.env.AMBY_CREATIVE_DIR ?? "").trim()
  const creativeDir = envDir
    ? path.resolve(process.cwd(), envDir)
    : path.resolve(process.cwd(), "../AmbyNotes-CreativeWorkshop")
  return existsSync(path.join(creativeDir, "src/creative-module.tsx"))
}

test("installs and removes the Workshop in Plugins while preserving the vault", async ({
  page,
}) => {
  const workshopRuntimeLoaded = hasDevWorkshopRuntime()
  const workshopStyle = page.locator('style[data-amby-module-style="amby.creative"]')
  const markdown = "# Draft\n\nWorkshop content\n"
  await seedVault(page, { Draft: markdown })
  await expect(dock(page, "tags")).toBeVisible()
  await expect(dock(page, "creative")).toHaveCount(0)

  const plugins = page.getByRole("tab", { name: settings.tabs.plugins, exact: true })
  const storeButton = page.getByRole("button", { name: settings.plugins.store, exact: true })
  const store = page.getByRole("region", { name: settings.plugins.store, exact: true })
  const toggle = page.getByRole("switch", { name: workshop, exact: true })
  const closeSettings = page.getByRole("button", { name: settings.window.close, exact: true })
  await dock(page, "settings").click()
  await page.getByRole("tab", { name: settings.tabs.modules, exact: true }).click()
  await expect(toggle).toHaveCount(0)
  await plugins.click()
  await expect(page.getByText(settings.plugins.empty)).toBeVisible()

  const safeModeSwitch = page.getByRole("switch", { name: settings.plugins.safeMode })
  await expect(safeModeSwitch).toHaveAccessibleDescription(settings.plugins.safeModeHint)
  await expect(safeModeSwitch).not.toBeChecked()
  await expect(page.getByRole("switch", { name: settings.plugins.autoUpdate })).not.toBeChecked()
  await page.getByRole("button", { name: settings.plugins.checkUpdates }).click()
  await expect(
    page.getByRole("status").filter({ hasText: settings.plugins.upToDate }),
  ).toBeVisible()

  await storeButton.click()
  await expect(store.getByRole("heading", { name: workshop })).toBeVisible()
  await expect(
    store.getByText(settings.plugins.officialBadge, { exact: true }).first(),
  ).toBeVisible()
  await store.getByRole("button", { name: settings.plugins.officialOnly, exact: true }).click()
  await expect(
    store.getByRole("button", { name: settings.plugins.officialOnly, exact: true }),
  ).toHaveAttribute("aria-pressed", "true")
  const search = store.getByRole("searchbox", { name: settings.plugins.search })
  await search.fill("missing-plugin")
  await expect(store.getByText(settings.plugins.noSearchResults)).toBeVisible()
  await search.fill(workshop)

  await store.getByRole("button", { name: settings.plugins.install, exact: true }).click()
  await expect(store.getByRole("button", { name: settings.plugins.installed })).toBeDisabled()
  await page.getByRole("button", { name: settings.plugins.storeBack }).click()
  await expect(toggle).toBeChecked()
  await closeSettings.click()

  if (workshopRuntimeLoaded) {
    await expect(dock(page, "creative")).toBeVisible()
    await expect(workshopStyle).toHaveCount(1)
    expect(await workshopStyle.textContent()).toContain("grid-template-columns: repeat(auto-fill")
    await dock(page, "creative").click({ button: "right" })
    await page
      .getByRole("menuitem", {
        name: localeResources.ru.translation.activityBar.creativeSettings,
      })
      .click()
  } else {
    await expect(dock(page, "creative")).toHaveCount(0)
    await dock(page, "settings").click()
    await plugins.click()
  }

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
  await expect(workshopStyle).toHaveCount(0)
  expect(await storedMarkdown(page, "Draft")).toBe(markdown)

  await page.reload()
  await dock(page, "settings").click()
  await plugins.click()
  await expect(page.getByText(settings.plugins.empty)).toBeVisible()
  await storeButton.click()
  await store.getByRole("button", { name: settings.plugins.install, exact: true }).click()
  await expect(store.getByRole("button", { name: settings.plugins.installed })).toBeDisabled()
  await page.getByRole("button", { name: settings.plugins.storeBack }).click()
  await expect(toggle).toBeChecked()
  expect(await storedMarkdown(page, "Draft")).toBe(markdown)
})
