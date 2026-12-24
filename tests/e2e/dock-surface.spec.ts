import { expect, type Page } from "@playwright/test"
import { VISUAL_BASELINE_NOTES } from "./fixtures"
import { openInLive, seedVault, test } from "./support"

// The dock's open section and its panel are one surface with one outline, in every dock view.

async function start(page: Page, theme: string, prefs: Record<string, string> = {}) {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.addInitScript(
    (prefs) => localStorage.setItem("amby:g:settings.json", JSON.stringify({ prefs })),
    { theme, language: "en", ...prefs },
  )
  await seedVault(page, VISUAL_BASELINE_NOTES)
  await openInLive(page, "Field notes")
}

const strip = (page: Page) => page.locator("[data-dock-strip='left']").first()
const panel = (page: Page) => page.locator(".amby-panel-shell[data-panel-side='left']").first()

/** Colours along one row, across the edge between the strip and its panel. */
async function acrossTheEdge(page: Page) {
  const stripBox = (await strip(page).boundingBox())!
  const png = await page.screenshot()
  return page.evaluate(
    async ({ data, xs, y }) => {
      const image = new Image()
      image.src = `data:image/png;base64,${data}`
      await image.decode()
      const canvas = document.createElement("canvas")
      canvas.width = image.width
      canvas.height = image.height
      const context = canvas.getContext("2d", { willReadFrequently: true })!
      context.drawImage(image, 0, 0)
      const scale = image.width / window.innerWidth
      return xs.map((x) =>
        context.getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1).data.join(),
      )
    },
    {
      data: png.toString("base64"),
      // Left of the buttons, between them and the edge, on both sides of the edge, in the panel.
      xs: [2, 39, 42, 43, 44, 45, 49].map((dx) => stripBox.x + dx),
      // The gap under the first button.
      y: stripBox.y + 48,
    },
  )
}

const expectOneColour = (page: Page) =>
  expect.poll(async () => new Set(await acrossTheEdge(page)).size).toBe(1)

const borderColour = (page: Page, selector: string, pseudo?: string) =>
  page
    .locator(selector)
    .first()
    .evaluate((element, pseudo) => getComputedStyle(element, pseudo).borderTopColor, pseudo ?? null)

/** The widths of the lines around the left panel; the side by the strip has none. */
const panelOutline = (page: Page) =>
  panel(page)
    .locator(".amby-panel-host")
    .evaluate((element) => {
      const style = getComputedStyle(element)
      return [style.borderTopWidth, style.borderBottomWidth, style.borderLeftWidth]
    })

test("compact: a floating panel and a panel beside split notes have the strip's outline", async ({
  page,
}) => {
  await start(page, "light", { density: "compact" })
  await expect(page.locator("html")).toHaveAttribute("data-density", "compact")
  await page.setViewportSize({ width: 800, height: 753 })
  await expect(strip(page)).not.toHaveAttribute("data-dock-strip-joined")
  await page.locator("[data-activity-button='files']").first().click()
  await expect(strip(page)).toHaveAttribute("data-dock-strip-joined", "true")
  expect(await panelOutline(page)).toEqual(["1px", "1px", "1px"])
  await expectOneColour(page)

  await page.setViewportSize({ width: 1280, height: 800 })
  await page.evaluate(() =>
    document.querySelector(".amby-workspace-frame")!.setAttribute("data-split", "true"),
  )
  await expect(strip(page)).toHaveAttribute("data-dock-strip-joined", "true")
  await expect.poll(() => panelOutline(page)).toEqual(["1px", "1px", "1px"])
  await expectOneColour(page)
})

for (const theme of ["light", "dark"]) {
  test(`side panels and the joined strip take the note outline: ${theme}`, async ({ page }) => {
    await start(page, theme)
    await expect(strip(page)).toHaveAttribute("data-dock-strip-joined", "true")
    const alpha = (colour: string) => colour.replace(/\s/g, "").match(/(\/0|,0)\)$/) === null
    const note = await borderColour(page, ".amby-workspace-surface")
    expect(alpha(note)).toBe(true)
    const sidePanel = await borderColour(page, ".amby-panel-host")
    expect(alpha(sidePanel)).toBe(true)
    const outline = await strip(page).evaluate((element) => {
      const style = getComputedStyle(element, "::before")
      return [style.borderTopWidth, style.borderLeftWidth, style.borderRightWidth]
    })
    expect(outline).toEqual(["1px", "1px", "0px"])
    await expectOneColour(page)
  })

  test(`a floating panel in a narrow window casts no shadow on the strip: ${theme}`, async ({
    page,
  }) => {
    await start(page, theme)
    await page.setViewportSize({ width: 800, height: 753 })
    // The narrow layout starts with the panel closed.
    await expect(strip(page)).not.toHaveAttribute("data-dock-strip-joined")
    await page.locator("[data-activity-button='files']").first().click()
    await expect(strip(page)).toHaveAttribute("data-dock-strip-joined", "true")
    // Over the panel: a floating panel stays while the pointer is on it.
    await page.mouse.move(150, 500)
    await expectOneColour(page)
  })

  test(`under native glass a floating panel does not show the page through: ${theme}`, async ({
    page,
  }) => {
    await start(page, theme, { glassEffects: "true" })
    // Set by the desktop window; the browser build has no window material.
    await page.evaluate(() => {
      document.documentElement.dataset.nativeGlass = "true"
      document.documentElement.dataset.glassEffects = "true"
    })
    await page.setViewportSize({ width: 800, height: 753 })
    for (const side of ["left", "right"]) {
      const view = side === "left" ? "files" : "history"
      await page.locator(`[data-activity-button='${view}']`).first().click()
      const surface = page.locator(`.amby-panel-shell[data-panel-side='${side}'] .amby-panel-host`)
      const style = await surface.first().evaluate((element) => {
        const computed = getComputedStyle(element)
        return {
          background: computed.backgroundColor,
          panel: computed.getPropertyValue("--color-panel-bg"),
          filter:
            computed.getPropertyValue("backdrop-filter") ||
            computed.getPropertyValue("-webkit-backdrop-filter"),
        }
      })
      expect(Number(/\/\s*([\d.]+)\)$/.exec(style.background)?.[1] ?? 1)).toBeGreaterThan(0.9)
      expect(style.filter).toContain("blur")
      const rail = page.locator(`[data-dock-strip='${side}']`).first()
      await expect(rail).toHaveAttribute("data-dock-strip-joined", "true")
      expect(
        await rail.evaluate((element) =>
          getComputedStyle(element).getPropertyValue("--color-panel-bg"),
        ),
      ).toBe(style.panel)
    }
  })

  test(`the slide-out sheet is one surface with its strip: ${theme}`, async ({ page }) => {
    await start(page, theme)
    await page
      .locator("[data-activity-bar='left']")
      .first()
      .click({ button: "right", position: { x: 20, y: 500 } })
    await page.getByRole("menuitemcheckbox").first().click()
    await page.mouse.move(700, 400)
    await expect(page.locator(".amby-sidebar-overlay--left")).toHaveCount(0)
    await page.mouse.move(1, 400, { steps: 5 })
    await expect(panel(page)).toBeVisible()
    await page.mouse.move(150, 500)
    await expectOneColour(page)
  })
}
