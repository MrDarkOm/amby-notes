import { expect, type Page } from "@playwright/test"
import { VISUAL_BASELINE_NOTES } from "./fixtures"
import { openInLive, seedVault, test } from "./support"

const shots = process.env.AMBY_GLASS_SHOTS

async function sample(page: Page, png: Buffer, points: Record<string, [number, number]>) {
  return page.evaluate(
    async ({ data, points }) => {
      const image = new Image()
      image.src = `data:image/png;base64,${data}`
      await image.decode()
      const canvas = document.createElement("canvas")
      canvas.width = image.width
      canvas.height = image.height
      const context = canvas.getContext("2d", { willReadFrequently: true })!
      context.drawImage(image, 0, 0)
      const scale = image.width / window.innerWidth
      const out: Record<string, string> = {}
      for (const [name, [x, y]] of Object.entries(points)) {
        const [r, g, b] = context.getImageData(
          Math.round(x * scale),
          Math.round(y * scale),
          1,
          1,
        ).data
        out[name] = `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`
      }
      return out
    },
    { data: png.toString("base64"), points },
  )
}

const luminance = (hex: string) =>
  [1, 3, 5].reduce(
    (sum, i, n) => sum + parseInt(hex.slice(i, i + 2), 16) * [0.2126, 0.7152, 0.0722][n],
    0,
  )

const cases = [
  ["dark", true],
  ["dark", false],
  ["light", false],
  ["catppuccin", false],
  ["catppuccin-light", false],
  ["gruvbox", false],
  ["gruvbox-light", false],
] as const

for (const [theme, glass] of cases) {
  const isDark = !theme.endsWith("light") && theme !== "light"
  test(`three panels share one colour: ${theme}, glass ${glass}`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.addInitScript(
      (prefs) => localStorage.setItem("amby:g:settings.json", JSON.stringify({ prefs })),
      { theme, glassEffects: glass, language: "en" },
    )
    await seedVault(page, VISUAL_BASELINE_NOTES)
    await openInLive(page, "Field notes")
    await expect(page.locator(".amby-panel-host")).toHaveCount(2)
    await page.mouse.move(0, 0)
    // The right dock slides open; wait until its edge stops moving.
    let previous = -1
    await expect
      .poll(
        async () => {
          const x = (await page.locator(".amby-panel-host").last().boundingBox())?.x ?? -2
          const settled = x === previous && x >= 0
          previous = x
          return settled
        },
        { intervals: [250] },
      )
      .toBe(true)
    const png = await page.screenshot()
    const tree = page.getByRole("tree")
    const treeBox = (await tree.boundingBox())!
    const editorBox = (await page.locator(".ProseMirror").first().boundingBox())!
    const rightBox = (await page.locator(".amby-panel-host").last().boundingBox())!
    const found = await sample(page, png, {
      left: [treeBox.x + 4, 600],
      editor: [editorBox.x - 8, 600],
      right: [rightBox.x + rightBox.width - 14, 600],
      frame: [6, 6],
    })
    await tree.getByText("Field notes", { exact: true }).click({ button: "right" })
    const menu = page.getByRole("menu")
    await expect(menu).toBeVisible()
    const menuBox = (await menu.boundingBox())!
    const menuPng = await page.screenshot()
    const overlay = (
      await sample(page, menuPng, {
        overlay: [menuBox.x + menuBox.width - 4, menuBox.y + menuBox.height - 4],
      })
    ).overlay
    const label = `${theme}-glass-${glass ? "on" : "off"}`
    if (shots) {
      const { writeFileSync } = await import("node:fs")
      writeFileSync(`${shots}/${label}.png`, png)
      writeFileSync(`${shots}/${label}-menu.png`, menuPng)
      writeFileSync(`${shots}/${label}.json`, JSON.stringify({ ...found, overlay }))
    }
    expect(found.left).toBe(found.editor)
    expect(found.right).toBe(found.editor)
    const [panel, frame, top] = [found.editor, found.frame, overlay].map(luminance)
    if (isDark) expect(frame).toBeGreaterThan(panel)
    else expect(frame).toBeLessThan(panel)
    expect(top).toBeGreaterThan(Math.max(panel, frame))
  })
}
