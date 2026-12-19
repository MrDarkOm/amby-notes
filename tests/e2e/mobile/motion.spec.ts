import { expect, type Page } from "@playwright/test"
import { seedVault, test } from "../support"

const NOTES = { Plan: "# Release plan\n\nFirst paragraph.\n" }

interface Frame {
  at: number
  present: boolean
  opacity: number
  top: number
  width: number
}

// Starts sampling a selector on every animation frame; `read` stops it and returns the frames. A
// transition that jumps to its end state shows one value, a tween shows intermediate ones.
async function record(page: Page, selector: string) {
  await page.evaluate((sel) => {
    const frames: Frame[] = []
    const w = window as unknown as { __frames: Frame[]; __stop: boolean }
    w.__frames = frames
    w.__stop = false
    const start = performance.now()
    const tick = () => {
      const el = document.querySelector(sel)
      const style = el ? getComputedStyle(el) : null
      frames.push({
        at: performance.now() - start,
        present: Boolean(el),
        opacity: style ? Number(style.opacity) : 0,
        top: el ? el.getBoundingClientRect().top : 0,
        width: el ? el.getBoundingClientRect().width : 0,
      })
      if (!w.__stop) requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  }, selector)
  return async (): Promise<Frame[]> =>
    page.evaluate(() => {
      const w = window as unknown as { __frames: Frame[]; __stop: boolean }
      w.__stop = true
      return w.__frames
    })
}

const spread = (values: number[]) => Math.max(...values) - Math.min(...values)

test.describe("mobile motion", () => {
  test("the create sheet slides up on open and away on close", async ({ page }) => {
    await seedVault(page, NOTES)
    const stop = await record(page, ".amby-mobile-sheet")
    await page.locator("[data-mobile-action='create']").tap()
    await expect(page.getByRole("dialog")).toBeVisible()
    await page.waitForTimeout(500)
    // The sheet has no close button: tapping the backdrop above it dismisses it.
    await page.locator(".amby-mobile-sheet-backdrop").tap({ position: { x: 20, y: 20 } })
    await expect(page.getByRole("dialog")).toHaveCount(0)
    const frames = await stop()

    const present = frames.filter((f) => f.present)
    const settled = present[Math.floor(present.length / 2)]?.top ?? 0
    // On the way in the sheet starts well below its resting place, and several frames are between.
    expect(Math.max(...present.map((f) => f.top)) - settled).toBeGreaterThan(40)
    const between = present.filter((f) => f.top > settled + 4 && f.top < settled + 200)
    expect(between.length).toBeGreaterThan(0)
    // It is still in the document, moving, after the close until the exit has finished.
    expect(spread(present.map((f) => f.top))).toBeGreaterThan(100)
  })

  test("the search screen fades in and out", async ({ page }) => {
    await seedVault(page, NOTES)
    const stop = await record(page, "[data-mobile-search]")
    await page.locator("[data-mobile-action='search']").tap()
    await expect(page.locator("[data-mobile-search]")).toBeVisible()
    await page.waitForTimeout(500)
    const search = page.locator("[data-mobile-search]")
    await search.getByRole("button", { name: /Закрыть|Close/ }).tap()
    await expect(search).toHaveCount(0)
    const frames = await stop()

    const present = frames.filter((f) => f.present)
    const partial = present.filter((f) => f.opacity > 0.02 && f.opacity < 0.98)
    // Fading both in and out: partial opacities show up in the first and in the last frames.
    expect(partial.some((f) => f.at < present[0]!.at + 400)).toBe(true)
    expect(partial.some((f) => f.at > present[present.length - 1]!.at - 400)).toBe(true)
    expect(partial.length).toBeGreaterThan(4)
  })

  test("the title island expands and collapses smoothly on breadcrumb toggle", async ({ page }) => {
    await seedVault(page, NOTES)
    await page.locator("[data-mobile-start]").getByRole("button", { name: "Plan" }).tap()
    const expandTrigger = page.locator("[data-mobile-action='expand-path']")
    await expect(expandTrigger).toBeVisible()
    await page.waitForTimeout(300)

    const titleIsland = page.locator("[data-mobile-title-island]")
    const collapsedWidth = (await titleIsland.boundingBox())!.width

    const stopExpand = await record(page, "[data-mobile-title-island]")
    await expandTrigger.tap()
    await expect(page.locator("[data-mobile-path-bar]")).toBeVisible()
    await page.waitForTimeout(400)
    const expandFrames = await stopExpand()

    const expandedWidth = (await titleIsland.boundingBox())!.width
    expect(expandedWidth - collapsedWidth).toBeGreaterThan(40)
    const expandBetween = expandFrames.filter(
      (f) => f.present && f.width > collapsedWidth + 4 && f.width < expandedWidth - 4,
    )
    expect(expandBetween.length).toBeGreaterThan(0)

    const stopCollapse = await record(page, "[data-mobile-title-island]")
    await page.locator("[data-mobile-action='collapse-path']").tap()
    await expect(expandTrigger).toBeVisible()
    await page.waitForTimeout(400)
    const collapseFrames = await stopCollapse()

    const settledWidth = (await titleIsland.boundingBox())!.width
    expect(Math.abs(settledWidth - collapsedWidth)).toBeLessThan(2)
    const collapseBetween = collapseFrames.filter(
      (f) => f.present && f.width > settledWidth + 4 && f.width < expandedWidth - 4,
    )
    expect(collapseBetween.length).toBeGreaterThan(0)
  })

  test("the title island jumps between widths with reduced motion", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" })
    await seedVault(page, NOTES)
    await page.locator("[data-mobile-start]").getByRole("button", { name: "Plan" }).tap()
    const expandTrigger = page.locator("[data-mobile-action='expand-path']")
    await expect(expandTrigger).toBeVisible()
    await page.waitForTimeout(300)

    const titleIsland = page.locator("[data-mobile-title-island]")
    const collapsedWidth = (await titleIsland.boundingBox())!.width

    const stopExpand = await record(page, "[data-mobile-title-island]")
    await expandTrigger.tap()
    await expect(page.locator("[data-mobile-path-bar]")).toBeVisible()
    await page.waitForTimeout(400)
    const expandFrames = await stopExpand()

    const expandedWidth = (await titleIsland.boundingBox())!.width
    expect(expandedWidth - collapsedWidth).toBeGreaterThan(40)

    const stopCollapse = await record(page, "[data-mobile-title-island]")
    await page.locator("[data-mobile-action='collapse-path']").tap()
    await expect(expandTrigger).toBeVisible()
    await page.waitForTimeout(400)
    const collapseFrames = await stopCollapse()

    const settledWidth = (await titleIsland.boundingBox())!.width
    expect(Math.abs(settledWidth - collapsedWidth)).toBeLessThan(2)

    // Every sampled frame shows one of the two end states, never a width between them.
    const frames = [...expandFrames, ...collapseFrames]
    expect(frames.length).toBeGreaterThan(0)
    const between = frames.filter(
      (f) => f.present && f.width > collapsedWidth + 4 && f.width < expandedWidth - 4,
    )
    expect(between).toEqual([])
  })
})
