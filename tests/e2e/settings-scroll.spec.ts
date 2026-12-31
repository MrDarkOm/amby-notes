import { expect, type Page } from "@playwright/test"
import { localeResources } from "../../src/locales/resources"
import { openInLive, seedVault, switchMode, test } from "./support"

const { settings } = localeResources.ru.translation
const note = [
  "# Long note",
  "",
  ...Array.from({ length: 80 }, (_, index) => `Paragraph ${index + 1} with steady prose.`),
  "",
].join("\n\n")

const scroller = (page: Page) => page.locator(".amby-editor-scroll:visible").first()
const scrollTop = (page: Page) => scroller(page).evaluate((element) => element.scrollTop)

async function openScrolledAway(page: Page) {
  await seedVault(page, { Long: note })
  await openInLive(page, "Long")
  await page.getByText("Paragraph 2 with steady prose.", { exact: true }).click()
  await scroller(page).evaluate((element) => (element.scrollTop = element.scrollHeight))
  return scrollTop(page)
}

for (const way of ["the shortcut and Escape", "the shortcut and the close button"]) {
  test(`closing Settings (${way}) keeps the scroll and focuses the note`, async ({ page }) => {
    const before = await openScrolledAway(page)
    expect(before).toBeGreaterThan(500)
    await page.keyboard.press("ControlOrMeta+Comma")
    const dialog = page.getByRole("dialog", { name: settings.window.title })
    await expect(dialog).toBeVisible()
    if (way.endsWith("Escape")) await page.keyboard.press("Escape")
    else await dialog.getByRole("button", { name: settings.window.close }).click()
    await expect(dialog).toHaveCount(0)
    await page.waitForTimeout(500)
    await expect(page.locator(".ProseMirror:visible")).toBeFocused()
    expect(await scrollTop(page)).toBe(before)
  })
}

test("closing Settings opened from the dock gives typing back to the note", async ({ page }) => {
  const before = await openScrolledAway(page)
  await page.locator("[data-activity-button='settings']").first().click()
  const dialog = page.getByRole("dialog", { name: settings.window.title })
  await expect(dialog).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(dialog).toHaveCount(0)
  await page.waitForTimeout(500)
  await expect(page.locator(".ProseMirror:visible")).toBeFocused()
  expect(await scrollTop(page)).toBe(before)
})

test("closing Settings keeps the scroll of the source editor", async ({ page }) => {
  await seedVault(page, { Long: note })
  await openInLive(page, "Long")
  await switchMode(page, "source")
  const source = page.locator(".cm-content:visible")
  const sourceScroll = () =>
    source.evaluate((element) => {
      let parent: Element | null = element
      while (parent && !parent.scrollTop) parent = parent.parentElement
      return parent?.scrollTop ?? 0
    })
  await source.getByText("Paragraph 2 with steady prose.").click()
  await source.evaluate((element) => {
    let parent: Element | null = element
    while (parent && parent.scrollHeight <= parent.clientHeight) parent = parent.parentElement
    parent?.scrollTo({ top: 600 })
  })
  await expect.poll(sourceScroll).toBeGreaterThan(500)
  const before = await sourceScroll()
  await page.keyboard.press("ControlOrMeta+Comma")
  const dialog = page.getByRole("dialog", { name: settings.window.title })
  await expect(dialog).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(dialog).toHaveCount(0)
  await page.waitForTimeout(500)
  await expect(source).toBeFocused()
  expect(await sourceScroll()).toBe(before)
})
