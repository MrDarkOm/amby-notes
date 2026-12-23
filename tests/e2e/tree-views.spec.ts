import { expect, type Page } from "@playwright/test"
import { localeResources } from "../../src/locales/resources"
import { seedVault, test } from "./support"

const text = localeResources.ru.translation.filesPanel
const NOTES = Object.fromEntries(
  Array.from({ length: 18 }, (_, index) => [`Note ${index + 1}`, `Body ${index + 1}\n`]),
)

/** One bookmark above the files, so the tree sits below another section of the column. */
async function seed(page: Page) {
  await page.addInitScript(() => {
    if (localStorage.getItem("amby:e2e-seeded")) return
    localStorage.setItem(
      "amby:vmeta:session.json",
      JSON.stringify({
        schemaVersion: 1,
        tabs: [],
        activeFileId: "",
        favorites: ["web-vault/Note 10.md"],
        viewModes: {},
        primaryLayers: {},
        contentWidths: {},
        databaseTitleLabels: {},
        nestedNotesPlacements: {},
        locked: [],
        icons: {},
        closedTreeIds: [],
      }),
    )
  })
  await seedVault(page, NOTES)
}

const column = (page: Page) =>
  page.locator(".amby-tree-scroll").filter({ has: page.getByRole("tree") })
const rowAt = (page: Page, index: number) =>
  page.locator(`[role=tree] .amby-tree-virtual-row[data-index="${index}"]`)
const toBookmarks = (page: Page) =>
  page.getByRole("button", { name: text.viewFavorites, exact: true })
const toFiles = (page: Page) => page.getByRole("button", { name: text.viewFiles, exact: true })

/** Shows another view for `hiddenMs`, then the files again, and lets the tree settle. */
async function leaveAndReturn(page: Page, hiddenMs: number) {
  await toBookmarks(page).click()
  await expect(toFiles(page)).toBeVisible()
  await page.waitForTimeout(hiddenMs)
  await toFiles(page).click()
  await page.waitForTimeout(500)
}

/**
 * Every part of the files the column shows is drawn: the rows cover the part of the tree inside
 * the column's view, with no gap.
 */
async function expectNoGap(page: Page) {
  const gap = await page.evaluate(() => {
    const scroller = document.querySelector(".amby-tree-scroll") as HTMLElement
    const tree = document.querySelector("[role=tree]") as HTMLElement
    const view = scroller.getBoundingClientRect()
    const box = tree.getBoundingClientRect()
    const rows = Array.from(tree.querySelectorAll(".amby-tree-virtual-row")).map((row) =>
      row.getBoundingClientRect(),
    )
    const from = Math.max(view.top, box.top) + 6
    // The last row ends before the box's own padding does.
    const to = Math.min(view.bottom, box.bottom - 40)
    let missing = 0
    for (let y = from; y < to; y += 4) {
      if (!rows.some((rect) => rect.top <= y && rect.bottom > y)) missing += 4
    }
    return missing
  })
  expect(gap, "pixels of the column's view where no row is drawn").toBe(0)
}

test("the files stay where they were after another view is shown and left", async ({ page }) => {
  await seed(page)
  await page.setViewportSize({ width: 1100, height: 500 })
  await expect(rowAt(page, 0)).toBeVisible()
  const scroller = column(page)
  const before = await scroller.evaluate((element) => element.scrollTop)
  expect(before).toBe(0)

  // Short stays and long ones: the tree's own measuring settles in between or not.
  for (const hiddenMs of [0, 30, 90, 250, 600]) {
    await leaveAndReturn(page, hiddenMs)
    expect(await scroller.evaluate((element) => element.scrollTop), `after ${hiddenMs} ms`).toBe(0)
    await expect(rowAt(page, 0)).toBeInViewport()
    await expect(rowAt(page, 1)).toBeInViewport()
    await expectNoGap(page)
  }
})

test("a scrolled column keeps its place and its rows when its view is left and shown again", async ({
  page,
}) => {
  await seed(page)
  await page.setViewportSize({ width: 1100, height: 500 })
  await expect(rowAt(page, 0)).toBeVisible()
  const scroller = column(page)
  await page.mouse.move(100, 300)
  await page.mouse.wheel(0, 220)
  await page.waitForTimeout(300)
  const before = await scroller.evaluate((element) => element.scrollTop)
  expect(before).toBeGreaterThan(150)
  await expectNoGap(page)

  for (const hiddenMs of [0, 90, 400]) {
    await leaveAndReturn(page, hiddenMs)
    expect(await scroller.evaluate((element) => element.scrollTop), `after ${hiddenMs} ms`).toBe(
      before,
    )
    await expectNoGap(page)
  }
})
