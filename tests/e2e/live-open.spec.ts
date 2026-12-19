import { expect } from "@playwright/test"
import {
  FOOTNOTE,
  HEAVY_TABLE,
  HEAVY_TABLE_CELLS,
  ODD_SPELLINGS,
  TITLED_IMAGE_LINKS,
} from "./fixtures"
import {
  expectResponsive,
  liveEditor,
  openInLive,
  openNote,
  seedVault,
  storedMarkdown,
  waitForAutosaveWindow,
  test,
} from "./support"

const NOTES = {
  Links: TITLED_IMAGE_LINKS,
  Table: HEAVY_TABLE,
  Odd: ODD_SPELLINGS,
  Footnote: FOOTNOTE,
}

test.beforeEach(async ({ page }) => {
  await seedVault(page, NOTES)
})

test("two titled links around images open in Live without freezing the window", async ({
  page,
}) => {
  await openInLive(page, "Links")
  const links = liveEditor(page).locator("a[href]")
  await expect(links).toHaveCount(2)
  // The title stays on the link the editor drew; taking it off started the endless redraw.
  await expect(links.first()).toHaveAttribute("title", "A")
  await expect(links.last()).toHaveAttribute("title", "B")
  await expect(liveEditor(page).locator("img[src]")).toHaveCount(2)
})

test("a table of about 2000 cells opens in Live", async ({ page }) => {
  await openInLive(page, "Table")
  await expect(liveEditor(page).locator("th, td")).toHaveCount(HEAVY_TABLE_CELLS)
})

test("web-clipper escapes, sparse lists, rules, setext headings, callouts and nested emphasis open in Live", async ({
  page,
}) => {
  await openInLive(page, "Odd")
  const editor = liveEditor(page)
  await expect(editor.locator("h1")).toHaveText("Setext title")
  await expect(editor.locator("h2")).toHaveText("Second level")
  await expect(editor.locator("hr")).toHaveCount(1)
  await expect(editor.getByText("1. A web clipper escaped this number.")).toBeVisible()
  await expect(editor.getByText("Italic around bold: word. and a b c here.")).toBeVisible()
  await expect(editor.locator("pre.amby-opaque-markdown")).toHaveCount(0)
})

test("a note with footnotes opens in Live with footnotes as its own elements", async ({ page }) => {
  await openInLive(page, "Footnote")
  const editor = liveEditor(page)
  await expect(editor.locator("sup.amby-footnote-ref")).toHaveText("1")
  await expect(editor.locator(".amby-footnote-def")).toHaveText("The note itself.")
  await expect(editor.locator("pre.amby-opaque-markdown")).toHaveCount(0)
  await expect(editor.getByText("Closing paragraph.")).toBeVisible()
})

test("the first active tab joins a newly opened page without a border or rounded corner", async ({
  page,
}) => {
  await openInLive(page, "Links")
  await expect(page.locator("[data-mobile-shell]")).toHaveCount(0)
  const tab = page.locator("header [data-active-tab]")
  const card = page.locator("main .amby-workspace-surface:has(.ProseMirror)")
  await expect(card).toHaveCSS("border-top-left-radius", "0px")
  const tabBox = (await tab.boundingBox())!
  const cardBox = (await card.boundingBox())!
  expect(tabBox.x).toBe(cardBox.x)
  expect(tabBox.y + tabBox.height).toBe(cardBox.y)

  // Sample from the tab fill through the card's top border and inset highlight.
  const strip = await page.screenshot({
    clip: { x: Math.floor(tabBox.x + tabBox.width / 2), y: cardBox.y - 2, width: 1, height: 6 },
  })
  const colors = await page.evaluate(async (png) => {
    const image = new Image()
    image.src = `data:image/png;base64,${png}`
    await image.decode()
    const canvas = document.createElement("canvas")
    canvas.width = image.naturalWidth
    canvas.height = image.naturalHeight
    const context = canvas.getContext("2d")!
    context.drawImage(image, 0, 0)
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data
    const colors = new Set<string>()
    for (let offset = 0; offset < pixels.length; offset += 4) {
      colors.add(pixels.slice(offset, offset + 4).join(","))
    }
    return [...colors]
  }, strip.toString("base64"))
  expect(colors).toHaveLength(1)
})

test("opening notes and saving nothing leaves every stored note byte-identical", async ({
  page,
}) => {
  for (const name of Object.keys(NOTES)) {
    await openNote(page, name)
    await expectResponsive(page)
    await expect(liveEditor(page)).toBeVisible()
    // Focusing the text without typing must not count as an edit either.
    await liveEditor(page).locator("p, h1").first().click()
  }
  await waitForAutosaveWindow(page)
  for (const [name, source] of Object.entries(NOTES)) {
    expect(await storedMarkdown(page, name), name).toBe(source)
  }
})
