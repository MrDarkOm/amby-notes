import { expect, type Page } from "@playwright/test"
import { localeResources } from "../../src/locales/resources"
import { openNote, seedVault, test } from "./support"

const tabLabels = localeResources.ru.translation.tabs

const names = (count: number) =>
  Array.from({ length: count }, (_, i) => `Note ${String(i + 1).padStart(2, "0")}`)

/** A vault with `count` notes whose tabs are restored at startup, the `active` one selected. */
async function openWithTabs(page: Page, count: number, active: number) {
  const all = names(count)
  await page.addInitScript(
    ({ entries, activeFileId }) => {
      if (localStorage.getItem("amby:e2e-tabs")) return
      localStorage.setItem("amby:e2e-tabs", "1")
      localStorage.setItem("amby:tabs:web-vault", JSON.stringify({ entries, activeFileId }))
    },
    {
      entries: all.map((name) => ({ fileId: `web-vault/${name}.md`, title: name })),
      activeFileId: `web-vault/${all[active]}.md`,
    },
  )
  await seedVault(page, Object.fromEntries(all.map((name) => [name, `# ${name}\n`])))
  await expect(page.getByRole("tab")).toHaveCount(count)
}

const tab = (page: Page, name: string) => page.getByRole("tab", { name, exact: false })

/** What is wrong with the active tab, its label and its close button; empty when all is visible. */
function activeTabFaults(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const list = document.querySelector('[role="tablist"]')!
    const strip = list.getBoundingClientRect()
    const active = list.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
    if (!active) return ["no active tab"]
    const parts = {
      tab: active,
      // The icon, or the start of the title where the tab has no icon.
      label: active.querySelector("div.overflow-hidden"),
      close: active.querySelector("button"),
    }
    return Object.entries(parts).flatMap(([part, element]) => {
      const box = element?.getBoundingClientRect()
      if (!box || box.width < 16) return [`${part} is ${box?.width ?? 0}px wide`]
      const left = Math.max(strip.left, 0)
      const right = Math.min(strip.right, window.innerWidth)
      if (box.left < left - 0.5 || box.right > right + 0.5)
        return [`${part} ${box.left}..${box.right} is outside ${left}..${right}`]
      return []
    })
  })
}

async function expectActiveTabVisible(page: Page, name: string) {
  await expect(tab(page, name)).toHaveAttribute("aria-selected", "true")
  await expect.poll(() => activeTabFaults(page)).toEqual([])
}

async function pickFromTabList(page: Page, name: string) {
  await page.getByRole("button", { name: tabLabels.tabMenu, exact: true }).click()
  await page.getByRole("menuitem", { name, exact: true }).click()
}

test.describe("twenty tabs in the narrowest window", () => {
  test.use({ viewport: { width: 720, height: 800 } })

  for (const [place, index] of [
    ["first", 0],
    ["middle", 9],
    ["last", 19],
  ] as const) {
    test(`the ${place} tab is completely visible when it is active`, async ({ page }) => {
      await openWithTabs(page, 20, index)
      await expectActiveTabVisible(page, names(20)[index])
    })
  }

  test("every tab keeps room for its label and the strip scrolls with the wheel", async ({
    page,
  }) => {
    await openWithTabs(page, 20, 0)
    await expectActiveTabVisible(page, "Note 01")
    const narrow = await page.evaluate(() =>
      Array.from(document.querySelectorAll('[role="tab"] div.overflow-hidden'))
        .map((label) => label.getBoundingClientRect().width)
        .filter((width) => width < 44),
    )
    expect(narrow).toEqual([])
    // The "+" button keeps its size beside a full strip and is not under the tab list button.
    const plus = (await page.getByRole("button", { name: tabLabels.newTab }).boundingBox())!
    const menu = (await page
      .getByRole("button", { name: tabLabels.tabMenu, exact: true })
      .boundingBox())!
    expect(plus.width).toBe(plus.height)
    expect(plus.x + plus.width).toBeLessThanOrEqual(menu.x)

    const list = page.getByRole("tablist")
    // No scrollbar takes a part of the row.
    expect(
      await list.evaluate((element: HTMLElement) => element.offsetHeight - element.clientHeight),
    ).toBe(0)
    const scrolled = () => list.evaluate((element) => element.scrollLeft)
    await tab(page, "Note 01").hover()
    await page.mouse.wheel(0, 300)
    await expect.poll(scrolled).toBeGreaterThan(0)
    // A scroll by hand stays where the person put it.
    await page.waitForTimeout(500)
    expect(await scrolled()).toBeGreaterThan(0)
  })

  test("switching by the list, the sidebar and the keyboard brings the tab into view", async ({
    page,
  }) => {
    await openWithTabs(page, 20, 0)
    await pickFromTabList(page, "Note 20")
    await expectActiveTabVisible(page, "Note 20")
    // The narrow window starts with the left panel folded away.
    await page.getByRole("button", { name: tabLabels.openLeftSidebar, exact: true }).click()
    await openNote(page, "Note 02")
    await expectActiveTabVisible(page, "Note 02")
    await tab(page, "Note 02").focus()
    await page.keyboard.press("End")
    await page.keyboard.press("Enter")
    await expectActiveTabVisible(page, "Note 20")
    await tab(page, "Note 20").focus()
    await page.keyboard.press("Home")
    await page.keyboard.press("Enter")
    await expectActiveTabVisible(page, "Note 01")
  })

  test("closing the active tab keeps the next active one visible", async ({ page }) => {
    await openWithTabs(page, 20, 19)
    await expectActiveTabVisible(page, "Note 20")
    await tab(page, "Note 20").getByRole("button").click()
    await expect(page.getByRole("tab")).toHaveCount(19)
    await expectActiveTabVisible(page, "Note 19")
    await pickFromTabList(page, "Note 10")
    await tab(page, "Note 10").getByRole("button").click()
    await expect(page.getByRole("tab")).toHaveCount(18)
    await expect.poll(() => activeTabFaults(page)).toEqual([])
  })

  test("the active tab follows a resize and the sidebars", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await openWithTabs(page, 20, 19)
    await expectActiveTabVisible(page, "Note 20")
    await page.setViewportSize({ width: 720, height: 800 })
    await expectActiveTabVisible(page, "Note 20")
    await page.setViewportSize({ width: 1280, height: 800 })
    for (const name of [tabLabels.closeLeftSidebar, tabLabels.openLeftSidebar]) {
      await page.getByRole("button", { name, exact: true }).click()
      await expectActiveTabVisible(page, "Note 20")
    }
    const right = page.locator('[data-sidebar-toggle-slot="right"] button')
    await right.click()
    await expectActiveTabVisible(page, "Note 20")
    await right.click()
    await expectActiveTabVisible(page, "Note 20")
  })
})

test("the strip of a split pane keeps its active tab visible", async ({ page }) => {
  await page.setViewportSize({ width: 720, height: 800 })
  await openWithTabs(page, 20, 9)
  await tab(page, "Note 10").click({ button: "right" })
  await page.getByRole("menuitem", { name: tabLabels.splitRight, exact: true }).click()
  await expect(page.getByRole("tablist")).toHaveCount(2)
  // The first strip is the pane that keeps the other nineteen tabs.
  await expect.poll(() => activeTabFaults(page)).toEqual([])
})

test("three tabs at 1280 share the whole strip", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await openWithTabs(page, 3, 1)
  const widths = () =>
    page
      .getByRole("tab")
      .evaluateAll((tabs) => tabs.map((element) => (element as HTMLElement).offsetWidth))
  // Both sidebars are open: the strip less the room for the "+" and tab list buttons.
  await expect.poll(async () => Math.min(...(await widths()))).toBeGreaterThanOrEqual(166)
  await expectActiveTabVisible(page, "Note 02")
})

test("a split follows the divider and keeps the released width", async ({ page }) => {
  await page.setViewportSize({ width: 980, height: 800 })
  await openWithTabs(page, 5, 2)
  await tab(page, "Note 03").click({ button: "right" })
  await page.getByRole("menuitem", { name: tabLabels.splitRight, exact: true }).click()
  const divider = page.locator("[data-split-id]")
  await expect(divider).toBeVisible()
  const pane = page.locator(".amby-workspace-stage > [data-pane-id]").first()
  const width = () => pane.evaluate((el) => el.getBoundingClientRect().width)
  const before = await width()
  const box = (await divider.boundingBox())!
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 72, y, { steps: 8 })
  await expect.poll(async () => Math.abs((await width()) - before - 72)).toBeLessThan(2)
  await page.mouse.up()
  await expect(divider).not.toHaveAttribute("data-resizing", "true")
  await expect.poll(async () => Math.abs((await width()) - before - 72)).toBeLessThan(2)
  await divider.dblclick()
  await expect.poll(async () => Math.abs((await width()) - before)).toBeLessThan(2)
})
