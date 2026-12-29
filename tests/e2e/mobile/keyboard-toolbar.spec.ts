import { expect } from "@playwright/test"
import { seedVault, test } from "../support"

const NOTES = { Plan: "# Release plan\n\nFirst paragraph.\n" }
const LONG_NOTE = `# Long note\n\n${Array.from(
  { length: 60 },
  (_, i) => `Paragraph ${i} has a few words so it takes some room on the phone screen.`,
).join("\n\n")}\n`

test("the keyboard toolbar replaces the bottom islands while the keyboard is open", async ({
  page,
}) => {
  await seedVault(page, NOTES)
  await page.locator("[data-mobile-action='create']").tap()
  await page.getByRole("dialog").getByRole("button", { name: "Новая заметка" }).tap()
  const editor = page.locator(".ProseMirror[contenteditable=true]:visible")
  await editor.tap()
  await page.keyboard.type("Ink")
  await expect(page.locator("[data-mobile-bottom-islands]")).toBeVisible()
  await expect(page.locator("[data-keyboard-toolbar]")).toHaveCount(0)

  // The IME pads the page, so the window gets shorter: simulate it.
  await page.setViewportSize({ width: 390, height: 480 })
  const toolbar = page.locator("[data-keyboard-toolbar]")
  await expect(toolbar).toBeVisible()
  await expect(page.locator("[data-mobile-bottom-islands]")).toHaveCount(0)
  const order = await toolbar
    .locator("[data-keyboard-action]")
    .evaluateAll((nodes) => nodes.map((n) => n.getAttribute("data-keyboard-action")))
  expect(order).toEqual(["attach", "commands", "link", "undo", "redo", "format", "gamepad", "hide"])

  // "Aa" puts the formatting panel where the keyboard was; the window grows back as it leaves.
  await page.keyboard.press("ControlOrMeta+A")
  await toolbar.locator('[data-keyboard-action="format"]').tap()
  await page.setViewportSize({ width: 390, height: 844 })
  const panel = toolbar.locator('[data-keyboard-panel="format"]')
  await expect(panel).toBeVisible()
  await panel.locator('[data-keyboard-key="bold"]').tap()
  await expect(editor.locator("strong")).toContainText("Ink")
  await expect(panel.locator('[data-keyboard-key="bold"]')).toHaveAttribute("aria-pressed", "true")
  await expect(editor).toBeFocused()
  await expect(editor).toHaveAttribute("inputmode", "none")
  await toolbar.locator('[data-keyboard-action="gamepad"]').tap()
  await expect(toolbar.locator('[data-keyboard-panel="gamepad"]')).toBeVisible()
  await toolbar.locator('[data-keyboard-action="hide"]').tap()
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.locator("[data-keyboard-toolbar]")).toHaveCount(0)
  await expect(page.locator("[data-mobile-bottom-islands]")).toBeVisible()
})

test("in a short landscape window with the keyboard open only the text and the toolbar remain", async ({
  page,
}) => {
  await page.addInitScript(() => {
    ;(window as { AmbyAndroid?: unknown }).AmbyAndroid = { insets: () => "32,0" }
  })
  await seedVault(page, NOTES)
  await page.locator("[data-mobile-action='create']").tap()
  await page.getByRole("dialog").getByRole("button", { name: "Новая заметка" }).tap()
  await page.setViewportSize({ width: 640, height: 360 })
  const editor = page.locator(".ProseMirror[contenteditable=true]:visible")
  await editor.tap()
  await page.keyboard.type("Ink")
  await page.setViewportSize({ width: 640, height: 200 })
  const toolbar = page.locator("[data-keyboard-toolbar]")
  await expect(toolbar).toBeVisible()
  await expect(page.locator("[data-mobile-header-islands]")).toHaveCount(0)
  await expect(page.locator("[data-mobile-bottom-islands]")).toHaveCount(0)
  await expect(editor).toContainText("Ink")
  const text = await editor.locator("p").first().boundingBox()
  const bar = await toolbar.boundingBox()
  expect(text).not.toBeNull()
  await expect(page.locator(".amby-editor-scroll:visible").first()).toHaveCSS(
    "scroll-padding-top",
    "32px",
  )
  expect(text!.y).toBeGreaterThanOrEqual(32)
  expect(text!.y + text!.height).toBeLessThanOrEqual(bar!.y + 1)
  await page.setViewportSize({ width: 640, height: 360 })
  await expect(page.locator("[data-mobile-header-islands]")).toBeVisible()
})

test("caret auto-scroll hides islands while typing, dismissal restores both, and slow scroll hides them again", async ({
  page,
}) => {
  await seedVault(page, { Long: LONG_NOTE })
  await page.locator('[data-mobile-action="search"]').tap()
  const search = page.locator("[data-mobile-search]")
  await search.getByRole("searchbox").fill("Long")
  await search.getByText("Long", { exact: true }).first().tap()
  await expect(search).toHaveCount(0)

  const editor = page.locator(".ProseMirror[contenteditable=true]:visible")
  const scroller = page.locator(".amby-editor-scroll:visible").first()
  const header = page.locator("[data-mobile-header-islands]")
  const bottom = page.locator("[data-mobile-bottom-islands]")
  const toolbar = page.locator("[data-keyboard-toolbar]")

  await expect(editor).toContainText("Paragraph 3")
  await editor.locator("p").nth(4).tap()
  await page.setViewportSize({ width: 390, height: 480 })
  await expect(toolbar).toBeVisible()
  await expect(bottom).toHaveCount(0)

  for (let i = 0; i < 16; i++) {
    await page.keyboard.press("Enter")
    const hidden = await header.getAttribute("data-hidden")
    const top = await scroller.evaluate((el) => el.scrollTop)
    if (hidden === "true" && top > 32) break
  }
  await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(32)
  await expect(header).toHaveAttribute("data-hidden", "true")

  await toolbar.locator('[data-keyboard-action="hide"]').tap()
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(toolbar).toHaveCount(0)
  for (const island of [header, bottom]) {
    await expect(island).toBeVisible()
    await expect(island).toHaveAttribute("data-hidden", "false")
    await expect(island).toHaveCSS("opacity", "1")
  }

  await page.locator(".amby-mobile-content").dispatchEvent("pointerdown")
  await scroller.evaluate(async (element) => {
    for (let frame = 0; frame < 16; frame++) {
      await new Promise(requestAnimationFrame)
      element.scrollBy(0, 4)
    }
  })
  for (const island of [header, bottom]) {
    await expect(island).toHaveAttribute("data-hidden", "true")
    await expect(island).toHaveCSS("opacity", "0")
  }
})
