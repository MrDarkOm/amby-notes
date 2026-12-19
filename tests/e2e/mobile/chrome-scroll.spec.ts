import { expect, type Page } from "@playwright/test"
import { seedVault, test } from "../support"

const LONG = `# Long note\n\n${Array.from(
  { length: 120 },
  (_, i) => `Paragraph ${i} has a few words so it takes some room on the phone screen.`,
).join("\n\n")}\n`

const scroller = (page: Page) => page.locator(".amby-editor-scroll:visible").first()
const header = (page: Page) => page.locator("[data-mobile-header-islands]")
const bottom = (page: Page) => page.locator("[data-mobile-bottom-islands]")

async function openLong(page: Page) {
  await seedVault(page, { Long: LONG })
  await page.locator('[data-mobile-action="search"]').tap()
  const search = page.locator("[data-mobile-search]")
  await search.getByRole("searchbox").fill("Long")
  await search.getByText("Long", { exact: true }).first().tap()
  await expect(search).toHaveCount(0)
  await expect(page.locator(".ProseMirror:visible")).toContainText("Paragraph 3")
}

test("the islands float over the note: no band, text passes under them", async ({ page }) => {
  await openLong(page)
  const geometry = await page.evaluate(() => {
    const content = document.querySelector(".amby-mobile-content") as HTMLElement
    const scroll = document.querySelector(".amby-editor-scroll") as HTMLElement
    const cs = getComputedStyle(content)
    return {
      containerPad: [cs.paddingTop, cs.paddingBottom],
      scrollTop: scroll.getBoundingClientRect().top,
      scrollBottom: scroll.getBoundingClientRect().bottom,
      shellTop: content.getBoundingClientRect().top,
      shellBottom: content.getBoundingClientRect().bottom,
      scrollPad: parseFloat(getComputedStyle(scroll).paddingTop),
    }
  })
  expect(geometry.containerPad).toEqual(["0px", "0px"])
  expect(geometry.scrollTop).toBe(geometry.shellTop)
  expect(geometry.scrollBottom).toBe(geometry.shellBottom)
  expect(geometry.scrollPad).toBeGreaterThan(40)

  await scroller(page).evaluate((el) => el.scrollTo(0, 3000))
  await expect.poll(() => scroller(page).evaluate((el) => el.scrollTop)).toBeGreaterThan(2500)
  await scroller(page).evaluate((el) => el.scrollBy(0, -40))
  await expect(header(page)).toHaveAttribute("data-hidden", "false")
  const under = await page.evaluate(() => {
    const island = document.querySelector(".amby-mobile-header-row .amby-mobile-island")!
    const r = island.getBoundingClientRect()
    return document
      .elementsFromPoint(r.left + r.width / 2, r.top + r.height / 2)
      .some((el) => el.closest(".ProseMirror") !== null)
  })
  expect(under).toBe(true)
})

test("islands hide on scroll down and return on scroll up", async ({ page }) => {
  await openLong(page)
  await expect(header(page)).toHaveAttribute("data-hidden", "false")
  // Only a user gesture arms hiding (a restored scroll offset must not hide the chrome).
  await page.locator(".amby-mobile-content").dispatchEvent("pointerdown")
  await scroller(page).evaluate((el) => el.scrollTo(0, 400))
  await expect(header(page)).toHaveAttribute("data-hidden", "true")
  await expect
    .poll(() => header(page).evaluate((el) => el.getBoundingClientRect().bottom))
    .toBeLessThanOrEqual(0)
  await expect
    .poll(() => bottom(page).evaluate((el) => el.getBoundingClientRect().top))
    .toBeGreaterThanOrEqual(await page.evaluate(() => window.innerHeight))
  await scroller(page).evaluate((el) => el.scrollBy(0, -60))
  await expect(header(page)).toHaveAttribute("data-hidden", "false")
  await expect
    .poll(() => header(page).evaluate((el) => el.getBoundingClientRect().top))
    .toBeGreaterThan(0)
})

test("both sets of islands follow a slow scroll without moving the note viewport", async ({
  page,
}) => {
  await openLong(page)
  const scroll = scroller(page)
  const viewport = await scroll.boundingBox()
  await page.locator(".amby-mobile-content").dispatchEvent("pointerdown")
  const move = (delta: number) =>
    scroll.evaluate(async (element, step) => {
      for (let frame = 0; frame < 16; frame++) {
        await new Promise(requestAnimationFrame)
        element.scrollBy(0, step)
      }
    }, delta)
  await move(4)
  for (const island of [header(page), bottom(page)]) {
    await expect(island).toHaveAttribute("data-hidden", "true")
    await expect(island).toHaveCSS("opacity", "0")
  }
  expect(await scroll.boundingBox()).toEqual(viewport)
  await move(-1)
  for (const island of [header(page), bottom(page)]) {
    await expect(island).toHaveAttribute("data-hidden", "false")
    await expect(island).toHaveCSS("opacity", "1")
  }
  expect(await scroll.boundingBox()).toEqual(viewport)
})
