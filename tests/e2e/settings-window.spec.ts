import { expect, type Locator, type Page } from "@playwright/test"
import { localeResources } from "../../src/locales/resources"
import { seedVault, test } from "./support"

const { activityBar, settings } = localeResources.ru.translation

async function drag(page: Page, handle: Locator, dx: number, dy: number) {
  const box = await handle.boundingBox()
  if (!box) throw new Error("Settings drag handle is missing")
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + dx, y + dy, { steps: 5 })
  await page.mouse.up()
}

test("Settings stays modal and remembers position, size and maximize state", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await seedVault(page, { Draft: "# Settings window\n" })
  const trigger = page.locator('[data-activity-button="settings"]').first()
  await trigger.focus()
  await page.keyboard.press("ControlOrMeta+,")
  const dialog = page.getByRole("dialog", { name: settings.window.title })
  await expect(dialog.getByRole("textbox", { name: settings.search.placeholder })).toBeFocused()
  await expect(page.locator('[data-slot="dialog-overlay"]')).toBeVisible()
  await page.keyboard.press("Shift+Tab")
  expect(await dialog.evaluate((element) => element.contains(document.activeElement))).toBe(true)

  const titleBar = dialog.locator("[data-settings-titlebar]")
  const initial = (await dialog.boundingBox())!
  await drag(page, titleBar, 90, 45)
  await expect.poll(async () => (await dialog.boundingBox())?.x).toBeCloseTo(initial.x + 90, 0)
  await drag(page, dialog.locator('[data-settings-resize="se"]'), 45, 28)
  const resized = (await dialog.boundingBox())!
  expect(resized.width).toBeCloseTo(initial.width + 45, 0)
  expect(resized.height).toBeCloseTo(initial.height + 28, 0)

  const maximize = dialog.getByRole("button", { name: settings.window.maximize })
  const restore = dialog.getByRole("button", { name: settings.window.restore })
  await maximize.click()
  await expect(restore).toBeVisible()
  await expect.poll(async () => (await dialog.boundingBox())?.width).toBeGreaterThan(resized.width)
  await page.keyboard.press("Escape")
  await expect(dialog).toBeHidden()
  await expect(trigger).toBeFocused()

  await expect
    .poll(() =>
      page.evaluate(
        () =>
          JSON.parse(localStorage.getItem("amby:g:settings.json") ?? "{}").settingsWindowGeometry,
      ),
    )
    .toMatchObject({
      x: resized.x,
      y: resized.y,
      width: resized.width,
      height: resized.height,
      maximized: true,
    })
  await page.reload()
  await trigger.click()
  await expect(restore).toBeVisible()
  await titleBar.dblclick()
  await expect(maximize).toBeVisible()
  await expect.poll(() => dialog.boundingBox()).toEqual(resized)

  await page.setViewportSize({ width: 720, height: 500 })
  await expect.poll(() => dialog.boundingBox()).toEqual({ x: 8, y: 8, width: 704, height: 484 })
  await page.setViewportSize({ width: 1440, height: 900 })
  await expect.poll(() => dialog.boundingBox()).toEqual(resized)
  await dialog.getByRole("button", { name: settings.window.close }).click()
  await expect(dialog).toBeHidden()
})

test("a Settings navigation target and search land on their sections and changes apply immediately", async ({
  page,
}) => {
  await seedVault(page, { Draft: "# Settings targets\n" })
  const tags = page.locator('[data-activity-button="tags"]').first()
  await tags.click({ button: "right" })
  await page.getByRole("menuitem", { name: activityBar.tagsSettings }).click()
  const dialog = page.getByRole("dialog", { name: settings.window.title })
  await expect(dialog.getByRole("tab", { name: settings.tabs.modules })).toHaveAttribute(
    "aria-selected",
    "true",
  )
  await expect(dialog.getByText(settings.modules.noSettings, { exact: true })).toBeVisible()

  await dialog
    .getByRole("textbox", { name: settings.search.placeholder })
    .fill(settings.tabs.interface)
  // Several settings mention the interface; the group of that name comes first.
  await dialog.getByRole("button").filter({ hasText: settings.tabs.interface }).first().click()
  await expect(dialog.getByRole("tab", { name: settings.tabs.interface })).toHaveAttribute(
    "aria-selected",
    "true",
  )
  await dialog.getByRole("combobox").filter({ hasText: settings.appearance.comfortable }).click()
  await page.getByRole("option", { name: settings.appearance.compact, exact: true }).click()
  await expect(page.locator("html")).toHaveAttribute("data-density", "compact")
})

test("a maximized Settings window can be resized from its edges", async ({ page }) => {
  await seedVault(page, { Draft: "# Settings resize\n" })
  await page.keyboard.press("ControlOrMeta+,")
  const dialog = page.getByRole("dialog", { name: settings.window.title })
  await dialog.getByRole("button", { name: settings.window.maximize }).click()
  const restore = dialog.getByRole("button", { name: settings.window.restore })
  await expect(restore).toBeVisible()
  await expect.poll(async () => (await dialog.boundingBox())?.x).toBe(8)
  const maximized = (await dialog.boundingBox())!

  await drag(page, dialog.locator('[data-settings-resize="se"]'), -120, -90)

  await expect(dialog.getByRole("button", { name: settings.window.maximize })).toBeVisible()
  const resized = (await dialog.boundingBox())!
  expect(resized.x).toBeCloseTo(maximized.x, 0)
  expect(resized.y).toBeCloseTo(maximized.y, 0)
  expect(resized.width).toBeCloseTo(maximized.width - 120, 0)
  expect(resized.height).toBeCloseTo(maximized.height - 90, 0)
})

test("the module and plugin lists stay on the left edge of a wide Settings window", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1500, height: 900 })
  await seedVault(page, { Draft: "# Settings lists\n" })
  await page.keyboard.press("ControlOrMeta+,")
  const dialog = page.getByRole("dialog", { name: settings.window.title })
  await dialog.getByRole("button", { name: settings.window.maximize }).click()
  for (const tab of [settings.tabs.modules, settings.tabs.plugins]) {
    await dialog.getByRole("tab", { name: tab }).click()
    await expect
      .poll(() =>
        page.evaluate(() => {
          const aside = document.querySelector<HTMLElement>(
            '[role="dialog"] [data-state="active"] aside',
          )
          const panel = aside?.closest(".settings-section-panel")
          if (!aside || !panel) return null
          return {
            offset: Math.round(
              aside.getBoundingClientRect().left - panel.getBoundingClientRect().left,
            ),
            width: Math.round(aside.getBoundingClientRect().width),
            overflow: aside.scrollWidth > aside.clientWidth,
          }
        }),
      )
      .toEqual({ offset: 1, width: 220, overflow: false })
  }
})
