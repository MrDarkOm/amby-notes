import { expect, type Page } from "@playwright/test"
import { localeResources } from "../../src/locales/resources"
import { seedVault, test } from "./support"

const ru = localeResources.ru.translation

const dock = (page: Page, side = "left") => page.locator(`[data-activity-bar='${side}']`).first()
const sections = (page: Page) => dock(page).locator("button[data-activity-zone='view']")
const actions = (page: Page) => dock(page).locator("button[data-activity-zone='action']")
const more = (page: Page) =>
  dock(page).getByRole("button", { name: ru.activityBar.moreSections, exact: true })
const hidden = (page: Page) => page.locator("[data-more-section]")
const ids = (page: Page) =>
  sections(page).evaluateAll((all) =>
    all.map((button) => button.getAttribute("data-activity-button")!),
  )

/** Every dock button that is not completely inside the window, or lies over another one. */
const misplaced = (page: Page) =>
  page.evaluate(() =>
    ["left", "right"].flatMap((side) => {
      const buttons = Array.from(
        document.querySelectorAll<HTMLElement>(
          `[data-activity-bar='${side}'] .amby-activity-button`,
        ),
      )
      let last = 0
      return buttons.flatMap((button) => {
        const box = button.getBoundingClientRect()
        const wrong = box.top < last - 0.5 || box.bottom > window.innerHeight + 0.5
        last = box.bottom
        return wrong ? [`${side} ${button.ariaLabel} ${box.top}..${box.bottom}`] : []
      })
    }),
  )

async function open(page: Page, height: number, density = "comfortable") {
  await page.setViewportSize({ width: 1100, height })
  await page.addInitScript(
    (prefs) => {
      // Only the first start sets it: a later one keeps what the test changed.
      if (localStorage.getItem("amby:g:settings.json")) return
      localStorage.setItem("amby:g:settings.json", JSON.stringify({ prefs }))
    },
    {
      density,
      language: "ru",
      docks: { leftPinned: true, rightPinned: true, rightEnabled: false },
    },
  )
  await seedVault(page, { Note: "Text\n" })
  // The sections of the modules join the dock a moment after the built-in ones.
  await page.setViewportSize({ width: 1100, height: 900 })
  await expect(dock(page).locator("[data-activity-button='databases']")).toBeVisible()
  await page.setViewportSize({ width: 1100, height })
}

for (const density of ["comfortable", "compact"])
  test(`a low window keeps every action and puts the other sections under More (${density})`, async ({
    page,
  }) => {
    await open(page, 900, density)
    await expect(more(page)).toHaveCount(0)
    const all = await ids(page)
    const actionCount = await actions(page).count()
    expect(await misplaced(page)).toEqual([])

    for (const height of [480, 420]) {
      await page.setViewportSize({ width: 1100, height })
      await expect(more(page)).toBeVisible()
      await expect.poll(() => misplaced(page)).toEqual([])
      expect(await actions(page).count()).toBe(actionCount)
      const shown = await ids(page)
      await more(page).click()
      const rest = await hidden(page).evaluateAll((items) =>
        items.map((item) => item.getAttribute("data-more-section")!),
      )
      expect([...shown, ...rest]).toEqual(all)
      await page.keyboard.press("Escape")
    }

    await page.setViewportSize({ width: 1100, height: 900 })
    await expect(more(page)).toHaveCount(0)
    expect(await ids(page)).toEqual(all)
  })

test("a section opened from More gets a button of its own, from the keyboard too", async ({
  page,
}) => {
  await open(page, 480)
  await more(page).focus()
  await page.keyboard.press("Enter")
  await expect(hidden(page).first()).toBeFocused()
  await page.keyboard.press("End")
  const id = (await hidden(page).last().getAttribute("data-more-section"))!
  await page.keyboard.press("Enter")
  const button = dock(page).locator(`[data-activity-button='${id}']`)
  await expect(button).toHaveAttribute("aria-pressed", "true")
  expect((await ids(page)).at(-1)).toBe(id)
  await expect.poll(() => misplaced(page)).toEqual([])
})

test("a section dropped below the last visible one stays before the hidden ones", async ({
  page,
}) => {
  await open(page, 480)
  await expect(more(page)).toBeVisible()
  const before = await ids(page)
  const from = (await sections(page).first().boundingBox())!
  const to = (await more(page).boundingBox())!
  await page.mouse.move(from.x + 16, from.y + 16)
  await page.mouse.down()
  await page.mouse.move(from.x + 16, from.y + 40, { steps: 4 })
  await page.mouse.move(to.x + 16, to.y + 28, { steps: 8 })
  await page.mouse.up()
  await expect.poll(() => ids(page)).toEqual([...before.slice(1), before[0]])
})
