import { expect } from "@playwright/test"
import { localeResources } from "../../src/locales/resources"
import { seedVault, test } from "./support"

const ru = localeResources.ru.translation

// The toolbar of a selection near the right edge of the note used to run under the icon rail.
test("every button of the selection toolbar is reachable beside the icon rail", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 820 })
  await seedVault(page, {
    Request: "Please change the note Target: replace the word maple with oak.\n",
  })
  await page.getByText("Request", { exact: true }).first().click()
  const word = await page
    .locator(".ProseMirror p")
    .first()
    .evaluate((paragraph) => {
      const text = paragraph.firstChild!
      const start = text.textContent!.indexOf("word")
      const range = document.createRange()
      range.setStart(text, start)
      range.setEnd(text, start + 4)
      const box = range.getBoundingClientRect()
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    })
  await page.mouse.dblclick(word.x, word.y)
  const toolbar = page
    .locator(".amby-floating-menu")
    .filter({ has: page.getByRole("button", { name: ru.editor.heading }) })
  await expect(toolbar).toBeVisible()
  const covered = await toolbar.getByRole("button").evaluateAll((buttons) =>
    buttons
      .filter((button) => {
        const box = button.getBoundingClientRect()
        const middle = box.y + box.height / 2
        const hit = (x: number) => button.contains(document.elementFromPoint(x, middle))
        return !hit(box.left + 2) || !hit(box.right - 2)
      })
      .map((button) => button.getAttribute("aria-label")),
  )
  expect(covered).toEqual([])
})
