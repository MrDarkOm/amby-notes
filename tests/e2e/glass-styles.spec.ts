import { expect, type Page } from "@playwright/test"
import { VISUAL_BASELINE_NOTES } from "./fixtures"
import { openInLive, seedVault, test } from "./support"

const shots = process.env.AMBY_GLASS_SHOTS

// Stands in for the native window material behind the transparent page.
const BACKDROP = `html[data-native-glass="true"] { background: linear-gradient(120deg, #e4572e, #29b6f6 45%, #7cb342 70%, #ab47bc) !important; }`

async function forceGlass(page: Page, theme: string, style: string) {
  await page.addInitScript(
    (prefs) => localStorage.setItem("amby:g:settings.json", JSON.stringify({ prefs })),
    { theme, glassEffects: true, glassStyle: style, language: "en" },
  )
}

async function markNativeGlass(page: Page) {
  await page.addStyleTag({ content: BACKDROP })
  await page.evaluate(() => {
    document.documentElement.dataset.nativeGlass = "true"
  })
}

const alpha = (page: Page, selector: string) =>
  page
    .locator(selector)
    .first()
    .evaluate((element) => {
      const canvas = document.createElement("canvas")
      canvas.width = canvas.height = 1
      const context = canvas.getContext("2d", { willReadFrequently: true })!
      context.fillStyle = getComputedStyle(element).backgroundColor
      context.fillRect(0, 0, 1, 1)
      return context.getImageData(0, 0, 1, 1).data[3]
    })

for (const theme of ["dark", "light"]) {
  for (const style of ["liquid", "frosted", "clear"]) {
    test(`glass style ${style} (${theme}) keeps control fills and paints floating layers`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1440, height: 900 })
      await forceGlass(page, theme, style)
      await seedVault(page, VISUAL_BASELINE_NOTES)
      await openInLive(page, "Field notes")
      await markNativeGlass(page)
      await expect(page.locator("html")).toHaveAttribute("data-glass-style", style)

      await page
        .getByRole("tree")
        .getByText("Field notes", { exact: true })
        .click({ button: "right" })
      await expect(page.getByRole("menu")).toBeVisible()
      if (shots) await page.screenshot({ path: `${shots}/${theme}-${style}-menu.png` })
      await page.keyboard.press("Escape")

      await page.keyboard.press("ControlOrMeta+p")
      await expect(page.getByRole("dialog")).toBeVisible()
      if (shots) await page.screenshot({ path: `${shots}/${theme}-${style}-dialog.png` })
      await page.keyboard.press("Escape")

      // Settings content, where switches, selects and cards live.
      const settings = await page.context().newPage()
      await settings.setViewportSize({ width: 1024, height: 720 })
      await settings.goto("/?ambyView=settings")
      await markNativeGlass(settings)
      await settings.getByRole("tab", { name: /appearance/i }).click()
      const thumb = '[data-slot="switch-thumb"]'
      await expect(settings.locator(thumb).first()).toBeVisible()
      expect(await alpha(settings, thumb)).toBeGreaterThan(200)
      if (shots) await settings.screenshot({ path: `${shots}/${theme}-${style}-settings.png` })
      await settings.getByRole("combobox").first().click()
      if (shots) await settings.screenshot({ path: `${shots}/${theme}-${style}-select.png` })
      await settings.close()
    })
  }
}

// "Clear" keeps panels and the frame see-through, but a menu or dialog must hide the page text under it.
for (const theme of ["dark", "light"]) {
  test(`glass style clear (${theme}) floating menus hide the text underneath`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await forceGlass(page, theme, "clear")
    await seedVault(page, VISUAL_BASELINE_NOTES)
    await openInLive(page, "Field notes")
    await markNativeGlass(page)
    await page
      .getByRole("tree")
      .getByText("Field notes", { exact: true })
      .click({ button: "right" })
    await expect(page.getByRole("menu")).toBeVisible()
    expect(await alpha(page, '[role="menu"]')).toBeGreaterThanOrEqual(Math.round(0.88 * 255))
    const filter = await page
      .locator('[role="menu"]')
      .first()
      .evaluate((element) => getComputedStyle(element).backdropFilter || "")
    expect(Number(/blur\((\d+(?:\.\d+)?)px\)/.exec(filter)?.[1])).toBeGreaterThanOrEqual(14)
  })
}
