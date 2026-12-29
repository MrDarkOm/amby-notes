import { expect, type Page } from "@playwright/test"
import { localeResources } from "../../src/locales/resources"
import { seedVault, test } from "./support"

const { activityBar, search, settings } = localeResources.en.translation
const settingsChunk =
  /\/(?:settings-dialog|settings-plugins|settings-plugin-store|log-viewer-dialog)(?:-[^/?]+)?\.[jt]sx?(?:\?|$)/
const pluginId = "example.settings-startup"
const pluginFixture =
  process.env.AMBY_E2E_DEV === "1" &&
  (process.env.AMBY_DEV_PLUGINS ?? "").includes("settings-startup-plugin")

function trackScripts(page: Page) {
  const scripts: string[] = []
  page.on("request", (request) => scripts.push(request.url()))
  return scripts
}

test("applies saved preferences before loading Settings and opens at a dock target", async ({
  page,
}) => {
  const scripts = trackScripts(page)
  await page.addInitScript(
    ({ plugin, withPlugin }) => {
      if (localStorage.getItem("amby:g:settings.json")) return
      localStorage.setItem(
        "amby:g:settings.json",
        JSON.stringify({
          prefs: {
            theme: "catppuccin-light",
            density: "compact",
            language: "en",
            shortcuts: { quickOpen: "Mod+Shift+K" },
            thirdPartyPluginsEnabled: withPlugin,
          },
        }),
      )
      if (withPlugin) {
        localStorage.setItem(
          "amby:vmeta:workspace.json",
          JSON.stringify({ enabledModules: ["amby.tags", plugin] }),
        )
      }
    },
    { plugin: pluginId, withPlugin: pluginFixture },
  )
  // Settings are loaded ahead only in a pause of work; a person who keeps working sees no pause.
  await page.addInitScript(() => {
    window.setInterval(
      () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Shift" })),
      300,
    )
  })
  await seedVault(page, { Draft: "# Startup fixture\n" })

  const root = page.locator("html")
  const tags = page.locator('[data-activity-button="tags"]').first()
  await expect(tags).toBeVisible()
  await expect(root).toHaveAttribute("lang", "en")
  await expect(root).toHaveAttribute("data-amby-theme", "catppuccin-light")
  await expect(root).toHaveAttribute("data-density", "compact")
  if (pluginFixture) await expect(root).toHaveAttribute("data-settings-startup-plugin", "active")

  await page.keyboard.press("ControlOrMeta+Shift+K")
  const quickOpen = page.getByRole("dialog", { name: search.title })
  await expect(quickOpen).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(quickOpen).toBeHidden()
  expect(scripts.filter((url) => settingsChunk.test(url))).toEqual([])

  await tags.click({ button: "right" })
  await page.getByRole("menuitem", { name: activityBar.tagsSettings }).click()
  const dialog = page.getByRole("dialog", { name: settings.window.title })
  await expect(dialog.getByRole("tab", { name: settings.tabs.modules })).toHaveAttribute(
    "aria-selected",
    "true",
  )
  await expect(dialog.getByText(settings.modules.noSettings, { exact: true })).toBeVisible()
  expect(scripts.some((url) => /\/settings-dialog(?:-[^/?]+)?\.[jt]sx?(?:\?|$)/.test(url))).toBe(
    true,
  )
  expect(scripts.some((url) => url.includes("/settings-plugin-store"))).toBe(false)

  await dialog.getByRole("tab", { name: settings.tabs.plugins }).click()
  await dialog.getByRole("button", { name: settings.plugins.store, exact: true }).click()
  await expect(dialog.getByRole("region", { name: settings.plugins.store })).toBeVisible()
  await expect(
    dialog.getByRole("button", { name: settings.plugins.storeBack, exact: true }),
  ).toBeVisible()
  expect(scripts.some((url) => url.includes("/settings-plugin-store"))).toBe(true)
})
