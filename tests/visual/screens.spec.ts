import { expect, type Page } from "@playwright/test"
import { localeResources } from "../../src/locales/resources"
import { VISUAL_BASELINE_NOTES } from "../e2e/fixtures"
import { labels, liveEditor, openInLive, seedVault, test } from "../e2e/support"

const ru = localeResources.ru.translation
const movePointerAway = (page: Page) => page.mouse.move(0, 0)
const variants = [
  { name: "light", theme: "light", density: "comfortable" },
  { name: "dark", theme: "dark", density: "comfortable" },
  { name: "compact", theme: "light", density: "compact" },
  { name: "catppuccin", theme: "catppuccin", density: "comfortable" },
] as const

async function capture(page: Page, variant: string, screen: string) {
  await page.evaluate(() => document.fonts.ready.then(() => undefined))
  await expect(page).toHaveScreenshot([variant, `${screen}.png`], {
    animations: "disabled",
    caret: "hide",
    mask: [page.locator("time"), page.getByText(ru.time.justNow, { exact: true })],
    maskColor: "#808080",
  })
}

for (const { name, theme, density } of variants) {
  test.describe(name, () => {
    test.beforeEach(async ({ page }) => {
      await page.clock.setFixedTime(new Date("2026-01-15T12:00:00Z"))
      await page.addInitScript(
        (prefs) => localStorage.setItem("amby:g:settings.json", JSON.stringify({ prefs })),
        { theme, density, language: "ru" },
      )
      await seedVault(page, VISUAL_BASELINE_NOTES)
      await expect(page.locator("html")).toHaveAttribute("data-amby-theme", theme)
      await expect(page.locator("html")).toHaveAttribute("data-density", density)
    })

    test("workspace, sidebar and menus", async ({ page }) => {
      await openInLive(page, "Field notes")
      const editor = liveEditor(page)
      for (const selector of [
        "h1",
        "h2",
        "ul:not([data-type])",
        "ol",
        'ul[data-type="taskList"]',
        "table",
        "pre code",
        "blockquote",
        "p code",
        "a",
        ".amby-live-wikilink-button",
        ".amby-live-tag",
      ]) {
        await expect(editor.locator(selector).first()).toBeVisible()
      }
      await expect(editor.locator("pre code")).toBeInViewport({ ratio: 1 })
      const tree = page.getByRole("tree")
      await expect(tree.getByText("Reference", { exact: true })).toBeVisible()
      await movePointerAway(page)
      await capture(page, name, "workspace")
      await expect(tree).toHaveScreenshot([name, "file-tree.png"], { animations: "disabled" })

      await tree.getByText("Field notes", { exact: true }).click({ button: "right" })
      const menu = page.getByRole("menu")
      await expect(menu.getByRole("menuitem").first()).toBeVisible()
      await capture(page, name, "file-context-menu")
      await page.keyboard.press("Escape")
      await expect(menu).toBeHidden()

      await page.getByRole("button", { name: labels.moreActions, exact: true }).click()
      await expect(menu.getByRole("menuitem", { name: labels.viewSource })).toBeVisible()
      await capture(page, name, "document-dropdown")
    })

    test("slash menu", async ({ page }) => {
      await openInLive(page, "Draft")
      await liveEditor(page).click()
      await page.keyboard.type("/")
      const panel = page.locator(".amby-block-panel--insert")
      await expect(panel.getByRole("option").first()).toBeVisible()
      await expect(panel).toHaveCSS("opacity", "1")
      await capture(page, name, "editor-slash-menu")
    })

    test("settings", async ({ page }) => {
      await page.locator('[data-activity-button="settings"]').click()
      const dialog = page.getByRole("dialog")
      for (const section of ["appearance", "plugins"] as const) {
        const tab = dialog.getByRole("tab", { name: ru.settings.tabs[section], exact: true })
        await tab.click()
        await expect(tab).toHaveAttribute("aria-selected", "true")
        await expect(dialog.getByRole("tabpanel")).toBeVisible()
        await movePointerAway(page)
        await capture(page, name, `settings-${section}`)
      }
    })

    test("quick switcher and help", async ({ page }) => {
      await openInLive(page, "Field notes")
      await page.keyboard.press("ControlOrMeta+p")
      const dialog = page.getByRole("dialog")
      await expect(dialog.getByText("Reference", { exact: true })).toBeVisible()
      await movePointerAway(page)
      await capture(page, name, "quick-switcher")
      await page.keyboard.press("Escape")
      await expect(dialog).toBeHidden()

      await page.locator('[data-activity-button="help"]').click()
      const help = page.locator("[data-help-screen]")
      await expect(help).toHaveCSS("opacity", "1")
      await expect(help.locator("[data-help-tip]").first()).toBeVisible()
      await movePointerAway(page)
      await capture(page, name, "help")
    })
  })
}
