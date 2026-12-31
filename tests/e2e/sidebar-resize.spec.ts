import { expect } from "@playwright/test"
import { test } from "./support"

for (const side of ["left", "right"] as const) {
  test(`${side} sidebar tracks the pointer without changing the document width variable until release`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto("/")
    const panel = page
      .locator(`[data-help-area="${side}-panel"]`)
      .filter({ has: page.locator(".amby-resize-handle") })
    const handle = panel.locator(".amby-resize-handle")
    await expect(handle).toBeVisible()
    const box = (await handle.boundingBox())!
    const x = box.x + box.width / 2
    const y = box.y + box.height / 2
    const sign = side === "left" ? 1 : -1
    const property = `--amby-${side}-panel-width`
    const saved = () =>
      page.evaluate((key) => document.documentElement.style.getPropertyValue(key), property)
    const start = parseFloat(await saved())
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + sign * 60, y, { steps: 5 })
    await expect(panel).toHaveCSS("width", `${start + 60}px`)
    expect(await saved()).toBe(`${start}px`)
    const header = page.locator(`[data-glass-frame][data-panel-resize="${side}"]`)
    await expect(header).toHaveCSS(property, `${start + 60}px`)
    await page.mouse.up()
    await expect.poll(saved).toBe(`${start + 60}px`)
    await expect(panel).toHaveCSS("width", `${start + 60}px`)
    await page.mouse.down()
    await page.mouse.move(side === "left" ? 10 : 1430, y)
    await page.mouse.up()
    await expect(handle).toBeHidden()
    await expect.poll(saved).toBe(`${start}px`)
  })
}
