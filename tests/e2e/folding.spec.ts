import { expect, type Locator, type Page } from "@playwright/test"
import {
  liveEditor,
  openInLive,
  seedVault,
  sourceEditor,
  storedMarkdown,
  switchMode,
  test,
} from "./support"
import { caretKeys, deleteLineKey, foldKey, unfoldKey } from "./platform"

const NOTE = [
  "# Trip",
  "",
  "Packing list and route.",
  "",
  "## Day",
  "",
  "First day body.",
  "",
  "### Evening",
  "",
  "Dinner by the lake.",
  "",
  "## Day",
  "",
  "Second day body.",
  "",
  "<details>",
  "<summary>Backup plan</summary>",
  "",
  "Take the train.",
  "",
  "</details>",
  "",
  "# Notes",
  "",
  "The end.",
  "",
].join("\n")

const SHOTS = process.env.AMBY_E2E_SHOTS

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await seedVault(page, { Trip: NOTE })
  await openInLive(page, "Trip")
})

const text = (page: Page, value: string) => liveEditor(page).getByText(value, { exact: true })
const outline = (page: Page) => page.locator("[data-note-outline] nav button")

/** The toggle of a block appears under the pointer. */
async function pressToggle(page: Page, block: Locator) {
  await block.hover()
  await liveEditor(page).locator(".amby-fold-toggle").first().waitFor()
  const toggle = block.locator(".amby-fold-toggle")
  if (await toggle.count()) await toggle.click()
  else await liveEditor(page).locator(".amby-fold-anchor .amby-fold-toggle").last().click()
}
const html = (page: Page) => liveEditor(page).locator(".amby-opaque-html").first()

/** The dashes at the edge of the note open into the list under the pointer. */
async function showOutline(page: Page) {
  await page.locator("[data-note-outline]").hover()
  await expect(outline(page)).toHaveCount(5)
}

test("the outline stands in the note: dashes, a list on hover, the current heading", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 420 })
  const rail = page.locator("[data-note-area] [data-note-outline]")
  await expect(rail.locator("[data-outline-dash]")).toHaveCount(5)
  await expect(rail.locator("[data-outline-dash][data-current]")).toHaveCount(1)
  await expect(outline(page)).toHaveCount(0)
  await showOutline(page)
  await expect(outline(page).first()).toHaveAttribute("aria-current", "location")
  await outline(page).last().click()
  await expect(outline(page).last()).toHaveAttribute("aria-current", "location")
  await page.mouse.move(400, 200)
  await expect(outline(page)).toHaveCount(0)
  await page.mouse.wheel(0, -5000)
  await expect(rail.locator("[data-outline-dash]").first()).toHaveAttribute("data-current")

  // From the keyboard: Enter opens the list, arrows walk it, Escape goes back to the dashes.
  await rail.locator("> button").focus()
  await page.keyboard.press("Enter")
  await expect(outline(page).first()).toBeFocused()
  await page.keyboard.press("ArrowDown")
  await expect(outline(page).nth(1)).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(outline(page)).toHaveCount(0)
  await expect(rail.locator("> button")).toBeFocused()
})

test("Live: a section folds by button and by keys without touching the note", async ({ page }) => {
  const heading = liveEditor(page).locator("h2").first()
  await pressToggle(page, heading)
  await expect(text(page, "First day body.")).toBeHidden()
  await expect(text(page, "Dinner by the lake.")).toBeHidden()
  await expect(text(page, "Second day body.")).toBeVisible()
  await heading.locator(".amby-fold-toggle").click()
  await expect(text(page, "First day body.")).toBeVisible()

  await text(page, "Dinner by the lake.").click()
  await page.keyboard.press(foldKey)
  await expect(text(page, "Dinner by the lake.")).toBeHidden()

  await pressToggle(page, html(page))
  await expect(text(page, "Take the train.")).toBeHidden()
  await showOutline(page)
  await page.waitForTimeout(800)
  expect(await storedMarkdown(page, "Trip")).toBe(NOTE)
})

test("Live: the outline goes to the second of two equal headings and opens it", async ({
  page,
}) => {
  await pressToggle(page, liveEditor(page).locator("h1").first())
  await expect(text(page, "Second day body.")).toBeHidden()
  await showOutline(page)
  await outline(page).nth(3).focus()
  await page.keyboard.press("Enter")
  await expect(text(page, "Second day body.")).toBeVisible()
  await page.keyboard.type("!")
  await expect
    .poll(() => storedMarkdown(page, "Trip"))
    .toBe(
      NOTE.replace("Second day body.\n\n<details>", "Second day body.\n\n<details>").replace(
        "## Day\n\nSecond",
        "## Day!\n\nSecond",
      ),
    )
})

test("Live: find in note opens a folded section", async ({ page }) => {
  const heading = liveEditor(page).locator("h2").first()
  await pressToggle(page, heading)
  await text(page, "The end.").click()
  await page.keyboard.press("ControlOrMeta+f")
  await page.keyboard.type("lake")
  await expect(text(page, "Dinner by the lake.")).toBeVisible()
})

test("Source: folding, deletion guard and the outline", async ({ page }) => {
  await switchMode(page, "source")
  const source = sourceEditor(page)
  const line = (value: string) => source.locator(".cm-line", { hasText: value })
  await line("## Day").first().click()
  await page.keyboard.press(foldKey)
  await expect(line("First day body.")).toHaveCount(0)
  await expect(source.locator(".cm-foldPlaceholder")).toHaveCount(1)
  await showOutline(page)
  await outline(page).nth(2).click()
  await expect(line("Dinner by the lake.")).toBeVisible()
  await page.waitForTimeout(400)
  expect(await storedMarkdown(page, "Trip")).toBe(NOTE)
  await switchMode(page, "live")
  await showOutline(page)
  await outline(page).nth(4).click()
  await expect(text(page, "The end.")).toBeVisible()
  await page.keyboard.press(caretKeys.documentEnd)
  expect(await storedMarkdown(page, "Trip")).toBe(NOTE)
})

test("Source: a key or a triple click on a folded heading never takes the hidden text", async ({
  page,
}) => {
  await switchMode(page, "source")
  const source = sourceEditor(page)
  const heading = source.locator(".cm-line", { hasText: "## Day" }).first()
  await heading.click()
  await page.keyboard.press(foldKey)
  await expect(source.locator(".cm-foldPlaceholder")).toHaveCount(1)
  // The placeholder at the end of the line belongs to the fold.
  await heading.click({ clickCount: 3, position: { x: 20, y: 8 } })
  await page.keyboard.type("## Friday")
  await expect(source.locator(".cm-foldPlaceholder")).toHaveCount(1)
  const renamed = NOTE.replace("## Day", "## Friday")
  await expect.poll(() => storedMarkdown(page, "Trip")).toBe(renamed)

  await page.keyboard.press("ArrowLeft")
  await page.keyboard.press(deleteLineKey)
  await expect(source.locator(".cm-foldPlaceholder")).toHaveCount(0)
  await expect(source.locator(".cm-line", { hasText: "First day body." })).toBeVisible()
  await page.waitForTimeout(600)
  expect(await storedMarkdown(page, "Trip")).toBe(renamed)
})

test("Live: Backspace after a fold shows it first, and the fold keys open and close", async ({
  page,
}) => {
  const heading = liveEditor(page).locator("h2").first()
  await pressToggle(page, heading)
  await liveEditor(page).locator("h2").nth(1).click()
  await page.keyboard.press(caretKeys.lineStart)
  await page.keyboard.press("Backspace")
  await expect(text(page, "Dinner by the lake.")).toBeVisible()
  await text(page, "First day body.").click()
  await page.keyboard.press(foldKey)
  await expect(text(page, "First day body.")).toBeHidden()
  await page.keyboard.press(unfoldKey)
  await expect(text(page, "First day body.")).toBeVisible()
  await page.waitForTimeout(800)
  expect(await storedMarkdown(page, "Trip")).toBe(NOTE)
})

test("a CRLF note with a BOM keeps its bytes through folding and both modes", async ({ page }) => {
  const source = "\uFEFF" + NOTE.split("\n").join("\r\n")
  await page.evaluate((value) => localStorage.setItem("amby:file:web-vault/Trip.md", value), source)
  await page.reload()
  await openInLive(page, "Trip")
  await pressToggle(page, liveEditor(page).locator("h2").first())
  await switchMode(page, "source")
  await sourceEditor(page).locator(".cm-line", { hasText: "## Day" }).first().click()
  await page.keyboard.press(foldKey)
  await page.keyboard.press(unfoldKey)
  await switchMode(page, "live")
  await expect(text(page, "First day body.")).toBeVisible()
  await page.waitForTimeout(800)
  expect(await storedMarkdown(page, "Trip")).toBe(source)
})

for (const theme of ["light", "dark"]) {
  test(`screenshots in the ${theme} theme`, async ({ page }) => {
    test.skip(!SHOTS, "only on request")
    await page.addInitScript((theme) => {
      localStorage.setItem("amby:g:settings.json", JSON.stringify({ prefs: { theme } }))
    }, theme)
    await page.reload()
    await openInLive(page, "Trip")
    await pressToggle(page, liveEditor(page).locator("h2").first())
    await pressToggle(page, html(page))
    await showOutline(page)
    await page.screenshot({ path: `${SHOTS}/live-folded-${theme}.png`, animations: "disabled" })
    await switchMode(page, "source")
    await sourceEditor(page).locator(".cm-line", { hasText: "## Day" }).first().click()
    await page.keyboard.press(foldKey)
    await showOutline(page)
    await page.screenshot({ path: `${SHOTS}/source-folded-${theme}.png`, animations: "disabled" })
  })
}
