import { expect, type Page } from "@playwright/test"
import { seedVault, test } from "../support"

// 200x80, large enough to tap between its resize handles.
const PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAMgAAABQCAIAAADTD63nAAAA6UlEQVR4nO3SQQkAIADAQPsnM4RdtIRDkIMLsMfGXBuuG88L+JKxSBiLhLFIGIuEsUgYi4SxSBiLhLFIGIuEsUgYi4SxSBiLhLFIGIuEsUgYi4SxSBiLhLFIGIuEsUgYi4SxSBiLhLFIGIuEsUgYi4SxSBiLhLFIGIuEsUgYi4SxSBiLhLFIGIuEsUgYi4SxSBiLhLFIGIuEsUgYi4SxSBiLhLFIGIuEsUgYi4SxSBiLhLFIGIuEsUgYi4SxSBiLhLFIGIuEsUgYi4SxSBiLhLFIGIuEsUgYi4SxSBiLhLFIGIuEsUgYi8QBL8zVHbpv2WkAAAAASUVORK5CYII="

const editor = (page: Page) => page.locator(".ProseMirror:visible")
const panel = (page: Page) => page.locator("[data-mobile-panel]")

async function openWithPicture(page: Page) {
  await seedVault(page, { Photo: `First paragraph.\n\n![](${PNG})\n\nLast paragraph.\n` })
  await page.locator('[data-mobile-action="search"]').tap()
  const search = page.locator("[data-mobile-search]")
  await search.getByRole("searchbox").fill("Photo")
  await search.getByText("Photo", { exact: true }).first().tap()
  await expect(search).toHaveCount(0)
  await expect(editor(page)).toContainText("Last paragraph.")
}

async function swipe(page: Page) {
  await page.locator(".amby-mobile-content").evaluate((main) => {
    for (const [type, clientX] of [
      ["touchstart", 100],
      ["touchend", 260],
    ] as const) {
      const touches = [{ identifier: 1, clientX, clientY: 180 }]
      main.dispatchEvent(
        Object.assign(new Event(type, { bubbles: true }), {
          touches: type === "touchstart" ? touches : [],
          changedTouches: touches,
        }),
      )
    }
  })
}

const selectionCollapsed = (page: Page) => page.evaluate(() => getSelection()?.isCollapsed)

// A photo stays selected after it is added, so this is the usual state right after adding one.
test("a selected picture does not take the panel swipe away", async ({ page }) => {
  await openWithPicture(page)
  await editor(page).locator("img:not(.ProseMirror-separator)").first().click()
  await expect(editor(page).locator(".ProseMirror-selectednode")).toHaveCount(1)
  expect(await selectionCollapsed(page)).toBe(false)

  await swipe(page)
  await expect(panel(page)).toHaveCount(1)
})

test("selected text keeps the gesture for its handles", async ({ page }) => {
  await openWithPicture(page)
  await editor(page).getByText("First paragraph.").dblclick()
  expect(await selectionCollapsed(page)).toBe(false)

  await swipe(page)
  await page.waitForTimeout(300)
  await expect(panel(page)).toHaveCount(0)
})

// Android draws the handles of selected text above the page, so they stayed on top of the settings.
test("a screen over the note leaves no text selected behind it", async ({ page }) => {
  await openWithPicture(page)
  await editor(page).getByText("First paragraph.").dblclick()
  expect(await selectionCollapsed(page)).toBe(false)
  await page.locator('[data-mobile-action="tabs"]').tap()
  await expect(page.locator("[data-mobile-tabs-overview]")).toBeVisible()
  expect(await page.evaluate(() => getSelection()?.toString())).toBe("")
})
