import { expect, type Page } from "@playwright/test"
import { seedVault, test } from "../support"

const LONG = `# Long note\n\n${Array.from(
  { length: 120 },
  (_, i) => `Paragraph ${i} has a few words so it takes some room on the phone screen.`,
).join("\n\n")}\n`
const NOTES = { Long: LONG, Other: "# Other\n\nShort note.\n" }

const scroller = (page: Page) => page.locator(".amby-editor-scroll:visible").first()
const scrollTop = (page: Page) => scroller(page).evaluate((el) => el.scrollTop)
// The editor's own selection: the DOM one only follows it while the editor has focus.
const caretText = (page: Page) =>
  page.evaluate(() => {
    const dom = document.querySelector(".ProseMirror") as
      | (HTMLElement & {
          editor?: { state: { selection: { $from: { parent: { textContent: string } } } } }
        })
      | null
    return dom?.editor?.state.selection.$from.parent.textContent
  })

async function openNoteFromSearch(page: Page, name: string) {
  await page.locator('[data-mobile-action="search"]').tap()
  const search = page.locator("[data-mobile-search]")
  await search.getByRole("searchbox").fill(name)
  await search.getByText(name, { exact: true }).first().tap()
  await expect(search).toHaveCount(0)
}

async function placeCaretNearTop(page: Page) {
  const target = page.locator(".ProseMirror:visible p").filter({ hasText: /^Paragraph \d+ / })
  const count = await target.count()
  for (let i = 0; i < count; i++) {
    const box = await target.nth(i).boundingBox()
    if (box && box.y > 200 && box.y < 500) {
      await target.nth(i).tap({ position: { x: 60, y: 8 } })
      return
    }
  }
  throw new Error("no paragraph in the middle of the screen")
}

test("scroll and caret survive a tab switch, a panel and a relaunch", async ({ page }) => {
  await seedVault(page, NOTES)
  await openNoteFromSearch(page, "Long")
  await expect(page.locator(".ProseMirror:visible")).toContainText("Paragraph 3")
  await scroller(page).evaluate((el) => el.scrollTo(0, 3000))
  await expect.poll(() => scrollTop(page)).toBeGreaterThan(2500)
  // Scrolling down hides the islands; a small step up brings them back for the taps below.
  await scroller(page).evaluate((el) => el.scrollBy(0, -24))
  await placeCaretNearTop(page)
  const caret = await caretText(page)
  expect(caret).toMatch(/^Paragraph \d+ /)
  const top = await scrollTop(page)

  // Another tab and back: the editor of the first note is still where it was.
  await openNoteFromSearch(page, "Other")
  await expect(page.locator(".ProseMirror:visible")).toContainText("Short note.")
  await openNoteFromSearch(page, "Long")
  await expect(page.locator(".ProseMirror:visible")).toContainText("Paragraph")
  await expect.poll(() => scrollTop(page)).toBeGreaterThan(top - 4)
  expect(Math.abs((await scrollTop(page)) - top)).toBeLessThanOrEqual(4)

  // A side panel opened and closed again changes nothing.
  await page.locator('[data-mobile-action="menu"]').tap()
  await page.locator('[data-mobile-action="open-left"]').tap()
  await expect(page.locator('[data-mobile-panel="left"]')).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(page.locator('[data-mobile-panel="left"]')).toHaveCount(0)
  expect(Math.abs((await scrollTop(page)) - top)).toBeLessThanOrEqual(4)

  // The process dies and the app starts again: the last note opens at the saved place.
  await expect
    .poll(() =>
      page.evaluate(() => {
        const raw = Object.entries(localStorage).find(([key]) => key.includes("session.json"))
        return raw ? raw[1].includes("viewPositions") : false
      }),
    )
    .toBe(true)
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")))
  await page.reload()
  await expect(page.locator(".ProseMirror:visible")).toContainText("Paragraph")
  await expect.poll(() => scrollTop(page), { timeout: 5000 }).toBeGreaterThan(top - 8)
  expect(Math.abs((await scrollTop(page)) - top)).toBeLessThanOrEqual(8)
  expect(await caretText(page)).toBe(caret)
  // Reapplying the saved offset is not a request to hide the controls.
  const islands = page.locator("[data-mobile-bottom-islands]")
  await expect(islands).toHaveAttribute("data-hidden", "false")
  await page.locator('[data-mobile-action="menu"]').tap()
  await expect(page.locator('[data-mobile-action="open-left"]')).toBeVisible()
})

test("rotating the phone keeps the same share of the note in view", async ({ page }) => {
  await seedVault(page, NOTES)
  await openNoteFromSearch(page, "Long")
  await expect(page.locator(".ProseMirror:visible")).toContainText("Paragraph 3")
  const ratio = () =>
    scroller(page).evaluate((el) => el.scrollTop / (el.scrollHeight - el.clientHeight))
  await scroller(page).evaluate((el) => el.scrollTo(0, (el.scrollHeight - el.clientHeight) * 0.5))
  await expect.poll(ratio).toBeGreaterThan(0.45)
  await page.waitForTimeout(150)
  await page.setViewportSize({ width: 844, height: 390 })
  await expect
    .poll(async () => Math.abs((await ratio()) - 0.5), { timeout: 3000 })
    .toBeLessThan(0.05)
  await page.setViewportSize({ width: 390, height: 844 })
  await expect
    .poll(async () => Math.abs((await ratio()) - 0.5), { timeout: 3000 })
    .toBeLessThan(0.05)
})
