import { expect } from "@playwright/test"
import { localeResources } from "../../src/locales/resources"
import { seedVault, test } from "./support"

const { settings, whatsNew } = localeResources.ru.translation
const SHOTS = process.env.AMBY_E2E_SHOTS

test("the page about the version opens from Settings in one tab and fits any width", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await seedVault(page, { Note: "Text\n" })
  const openFromSettings = async () => {
    await page.locator("[data-activity-button='settings']").first().click()
    await page.getByRole("tab", { name: settings.tabs.about }).click()
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/settings.png` })
    await page.getByRole("button", { name: whatsNew.tab, exact: true }).click()
  }
  await openFromSettings()
  const article = page.getByRole("article", { name: whatsNew.title })
  await expect(article).toBeVisible()
  await expect(page.getByRole("dialog")).toHaveCount(0)

  // Asked again, the open page is shown instead of a second one.
  await openFromSettings()
  await expect(page.getByRole("tab", { name: whatsNew.tab })).toHaveCount(1)

  // The keyboard reaches the text itself, and a closed release opens with it.
  await article.focus()
  await page.keyboard.press("End")
  await expect.poll(() => article.evaluate((element) => element.scrollTop)).toBeGreaterThan(300)
  const older = article.locator("details").first()
  await older.locator("summary").focus()
  await page.keyboard.press("Enter")
  await expect(older).toHaveAttribute("open", "")

  for (const scheme of ["light", "dark"] as const) {
    await page.evaluate((dark) => {
      document.documentElement.classList.toggle("dark", dark)
    }, scheme === "dark")
    for (const width of [1440, 760, 420]) {
      await page.setViewportSize({ width, height: 900 })
      await article.evaluate((element) => element.scrollTo(0, 0))
      expect(
        await article.evaluate((element) => element.scrollWidth - element.clientWidth),
        `${scheme} ${width}`,
      ).toBeLessThanOrEqual(0)
      if (!SHOTS) continue
      await page.screenshot({ path: `${SHOTS}/${scheme}-${width}.png` })
      if (width === 420) continue
      const height = await article.evaluate((element) => element.scrollHeight)
      await page.setViewportSize({ width, height: height + 80 })
      await page.screenshot({ path: `${SHOTS}/${scheme}-${width}-full.png` })
    }
  }
})
