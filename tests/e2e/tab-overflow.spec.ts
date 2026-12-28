import { expect, type Page } from "@playwright/test"
import { localeResources } from "../../src/locales/resources"
import { seedVault, test } from "./support"

const labels = localeResources.ru.translation.tabs

const names = (count: number) =>
  Array.from({ length: count }, (_, i) => `Note ${String(i + 1).padStart(2, "0")}`)

async function openWithTabs(page: Page, count: number, width = 1280) {
  await page.setViewportSize({ width, height: 800 })
  const all = names(count)
  await page.addInitScript(
    (entries) => {
      if (localStorage.getItem("amby:e2e-tabs")) return
      localStorage.setItem("amby:e2e-tabs", "1")
      localStorage.setItem(
        "amby:tabs:web-vault",
        JSON.stringify({ entries, activeFileId: entries[0].fileId }),
      )
    },
    all.map((name) => ({ fileId: `web-vault/${name}.md`, title: name })),
  )
  await seedVault(page, Object.fromEntries(all.map((name) => [name, `# ${name}\n`])))
  await expect(page.getByRole("tab")).toHaveCount(count)
}

const tab = (page: Page, name: string) => page.getByRole("tab", { name, exact: false })
const menuButton = (page: Page) => page.getByRole("button", { name: labels.tabMenu, exact: true })
const count = (page: Page) => page.locator("[data-tab-count]")
const strip = (page: Page) => page.getByRole("tablist", { name: labels.tabList, exact: true })
const pinnedStrip = (page: Page) =>
  page.getByRole("tablist", { name: labels.pinnedTabs, exact: true })
const tabNames = (page: Page) =>
  page
    .getByRole("tab")
    .evaluateAll((tabs) => tabs.map((item) => item.ariaLabel ?? item.textContent))

async function chooseInTabMenu(page: Page, name: string, item: string) {
  await tab(page, name).click({ button: "right" })
  await page.getByRole("menuitem", { name: item, exact: true }).click()
}

test("the number and the faded edges are there only while tabs do not fit", async ({ page }) => {
  await openWithTabs(page, 32)
  await expect(count(page)).toHaveText("32")
  await expect(strip(page)).toHaveAttribute("data-fade-end", "")
  await expect(strip(page)).not.toHaveAttribute("data-fade-start")
  // The wider button does not cover "+".
  const plus = (await page.getByRole("button", { name: labels.newTab }).boundingBox())!
  expect(plus.x + plus.width).toBeLessThanOrEqual((await menuButton(page).boundingBox())!.x)
  await strip(page).evaluate((list) => (list.scrollLeft = 300))
  await expect(strip(page)).toHaveAttribute("data-fade-start", "")
  await strip(page).evaluate((list) => (list.scrollLeft = list.scrollWidth))
  await expect(strip(page)).not.toHaveAttribute("data-fade-end")

  await chooseInTabMenu(page, "Note 32", labels.closeOthers)
  await expect(page.getByRole("tab")).toHaveCount(1)
  await expect(count(page)).toHaveCount(0)
  await expect(strip(page)).not.toHaveAttribute("data-fade-start")
})

test("typing in the open menu finds a tab, Enter shows it", async ({ page }) => {
  await openWithTabs(page, 32)
  await menuButton(page).click()
  await page.keyboard.type("note 27")
  const search = page.getByRole("textbox", { name: labels.searchTabs })
  await expect(search).toHaveValue("note 27")
  await expect(
    page.getByText(labels.foundTabs.replace("{{found}}", "1").replace("{{total}}", "32")),
  ).toBeVisible()
  await page.keyboard.press("Enter")
  await expect(tab(page, "Note 27")).toHaveAttribute("aria-selected", "true")
  await expect(search).toHaveCount(0)

  // The menu opens from the keyboard too; up from the search are its commands.
  await menuButton(page).focus()
  await page.keyboard.press("Enter")
  await expect(search).toBeFocused()
  await page.keyboard.press("ArrowUp")
  await expect(page.getByRole("menuitem", { name: labels.closeAll })).toBeFocused()
  await page.keyboard.press("Escape")

  // Down goes from the search to the rows; a letter goes back to it.
  await menuButton(page).click()
  await page.keyboard.type("note 1")
  await page.keyboard.press("ArrowDown")
  await page.keyboard.press("ArrowDown")
  await expect(page.getByRole("menuitem", { name: "Note 10", exact: true })).toBeFocused()
  await page.keyboard.type("2")
  await expect(search).toHaveValue("note 12")
  await page.keyboard.type("x")
  await expect(page.getByText(labels.noSuchTab)).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(search).toHaveCount(0)
})

test("a tab can be closed from the list, which stays open", async ({ page }) => {
  await openWithTabs(page, 32)
  await menuButton(page).click()
  const row = page.getByRole("menuitem", { name: "Note 05", exact: true })
  await row.hover()
  await row.getByRole("button", { name: labels.closeTab }).click()
  await expect(row).toHaveCount(0)
  await expect(page.getByRole("menuitem", { name: "Note 06", exact: true })).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(count(page)).toHaveText("31")
})

test("pinned tabs stay at the start, are not closed by accident and survive a restart", async ({
  page,
}) => {
  await openWithTabs(page, 32)
  await chooseInTabMenu(page, "Note 03", labels.pinTab)
  await expect(pinnedStrip(page).getByRole("tab")).toHaveCount(1)
  await chooseInTabMenu(page, "Note 02", labels.pinTab)
  await expect(page.getByRole("tab")).toHaveCount(32)
  expect((await tabNames(page)).slice(0, 3)).toEqual(["Note 03", "Note 02", "Note 01"])

  // They are in place however far the others are scrolled.
  await strip(page).evaluate((list) => (list.scrollLeft = list.scrollWidth))
  const pinned = pinnedStrip(page).getByRole("tab", { name: "Note 03" })
  await expect(pinned).toBeInViewport({ ratio: 1 })
  expect((await pinned.boundingBox())!.width).toBeLessThan(48)

  // Neither the middle button nor Delete closes one; the arrows walk over both strips.
  await pinned.click({ button: "middle" })
  await pinned.focus()
  await page.keyboard.press("Delete")
  await page.keyboard.press("ArrowRight")
  await page.keyboard.press("ArrowRight")
  await expect(tab(page, "Note 01")).toBeFocused()
  await expect(page.getByRole("tab")).toHaveCount(32)

  await chooseInTabMenu(page, "Note 01", labels.closeOthers)
  await expect.poll(() => tabNames(page)).toEqual(["Note 03", "Note 02", "Note 01"])

  // A drop among the pinned tabs puts an ordinary one after them.
  const from = (await tab(page, "Note 01").boundingBox())!
  const to = (await pinned.boundingBox())!
  await page.mouse.move(from.x + 30, from.y + 15)
  await page.mouse.down()
  await page.mouse.move(to.x + 4, to.y + 15, { steps: 8 })
  await page.mouse.up()
  await expect.poll(() => tabNames(page)).toEqual(["Note 03", "Note 02", "Note 01"])

  await page.waitForTimeout(700)
  await page.reload()
  await expect(pinnedStrip(page).getByRole("tab")).toHaveCount(2)
  expect(await tabNames(page)).toEqual(["Note 03", "Note 02", "Note 01"])
  await chooseInTabMenu(page, "Note 03", labels.unpinTab)
  await expect.poll(() => tabNames(page)).toEqual(["Note 02", "Note 03", "Note 01"])
})

test("each split pane counts its own tabs", async ({ page }) => {
  await openWithTabs(page, 32)
  await chooseInTabMenu(page, "Note 01", labels.splitRight)
  await expect(strip(page)).toHaveCount(2)
  await expect(count(page)).toHaveCount(1)
  const bars = page.locator("[data-pane-tab-bar]")
  const outside = await bars.evaluateAll(
    (all) =>
      all.flatMap((bar) =>
        Array.from(bar.querySelectorAll("button")).filter((button) => {
          if (button.closest('[role="tablist"]')) return false
          return button.getBoundingClientRect().right > bar.getBoundingClientRect().right + 0.5
        }),
      ).length,
  )
  expect(outside).toBe(0)
})
