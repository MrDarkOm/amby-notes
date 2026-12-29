import { expect, type Page } from "@playwright/test"
import { localeResources } from "../../src/locales/resources"
import { seedVault, test } from "./support"

const ru = localeResources.ru.translation

const dock = (page: Page) => page.locator("[data-activity-bar='left']").first()
const zone = (page: Page, name: "view" | "action") =>
  dock(page).locator(`div[data-activity-zone='${name}']`)
const dockButton = (page: Page, id: string) => dock(page).locator(`[data-activity-button='${id}']`)
const toggle = (page: Page, id: string) => page.locator(`[data-dock-toggle='${id}']`)

/** Opens the submenu of a zone's buttons in the open dock menu. */
async function openToggles(page: Page, name: "view" | "action") {
  await page.locator(`[data-dock-zone-buttons='${name}']`).hover()
}

/** Right click on the empty part of a zone, below its last button, and open its buttons. */
async function openZoneMenu(page: Page, name: "view" | "action") {
  const box = (await zone(page, name).boundingBox())!
  await page.mouse.click(box.x + box.width / 2, box.y + box.height - 3, { button: "right" })
  await openToggles(page, name)
}

test("each dock zone switches off only its own buttons, never settings", async ({ page }) => {
  await seedVault(page, { Note: "Text\n" })
  await expect(dockButton(page, "tags")).toBeVisible()

  // Both button groups are accessible from the upper zone menu; opening sections lists section buttons only.
  await openZoneMenu(page, "view")
  await expect(page.getByText(ru.activityBar.zoneSections)).toBeVisible()
  await expect(page.getByText(ru.activityBar.zoneActions)).toBeVisible()
  await expect(
    page.locator('[data-dock-zone-buttons="view"] .lucide-panels-top-left'),
  ).toBeVisible()
  await expect(page.locator('[data-dock-zone-buttons="action"] .lucide-zap')).toBeVisible()
  await expect(toggle(page, "tags")).toBeVisible()
  await expect(toggle(page, "settings")).toHaveCount(0)
  await expect(toggle(page, "search")).toHaveCount(0)
  await toggle(page, "tags").click()
  // The menu stays open for the next switch.
  await expect(toggle(page, "tags")).toHaveAttribute("aria-checked", "false")
  // The focused item is shown by its background, without the browser's blue ring.
  expect(await toggle(page, "tags").evaluate((item) => getComputedStyle(item).outlineStyle)).toBe(
    "none",
  )
  await page.keyboard.press("Escape")
  await expect(dockButton(page, "tags")).toHaveCount(0)

  // Both button groups are accessible from the lower zone menu too; settings cannot be switched off.
  await openZoneMenu(page, "action")
  await expect(page.getByText(ru.activityBar.zoneSections)).toBeVisible()
  await expect(page.getByText(ru.activityBar.zoneActions)).toBeVisible()
  await expect(toggle(page, "files")).toHaveCount(0)
  await expect(toggle(page, "search")).toBeVisible()
  await expect(toggle(page, "settings")).toHaveCount(0)
  // A press on an item gives way a little, as buttons do.
  const searchBox = (await toggle(page, "search").boundingBox())!
  await page.mouse.move(searchBox.x + 40, searchBox.y + searchBox.height / 2)
  await page.mouse.down()
  await expect
    .poll(() => toggle(page, "search").evaluate((item) => getComputedStyle(item).transform))
    .toMatch(/^matrix\(0\.97/)
  await page.mouse.up()
  await page.keyboard.press("Escape")
  await expect(dockButton(page, "search")).toHaveCount(0)
  const settings = dockButton(page, "settings")
  await expect(settings).toBeVisible()
  // Escape alone must not leave a stray colored focus ring; Tab navigation activates it.
  await settings.focus()
  await expect(settings).toBeFocused()
  await expect(settings).toHaveCSS("outline-style", "none")
  await page.keyboard.press("Tab")
  await settings.focus()
  await expect(settings).toBeFocused()
  await expect(settings).toHaveCSS("outline-style", "solid")
  await expect(settings).toHaveCSS("outline-width", "2px")

  // A button's own menu hides it too and exposes both section and action button submenus.
  await dockButton(page, "archive").click({ button: "right" })
  await expect(page.getByText(ru.activityBar.zoneSections)).toBeVisible()
  await expect(page.getByText(ru.activityBar.zoneActions)).toBeVisible()
  await openToggles(page, "view")
  await expect(toggle(page, "files")).toBeVisible()
  await expect(toggle(page, "search")).toHaveCount(0)
  await page.getByRole("menuitem", { name: ru.activityBar.hideButton }).click()
  await expect(dockButton(page, "archive")).toHaveCount(0)
  await dockButton(page, "settings").click({ button: "right" })
  await expect(page.getByRole("menuitem", { name: ru.activityBar.hideButton })).toHaveCount(0)
  await page.keyboard.press("Escape")

  // Hidden buttons stay listed in their zone and come back in their place, also after a reload.
  await page.reload()
  await expect(dockButton(page, "files")).toBeVisible()
  await expect(dockButton(page, "tags")).toHaveCount(0)
  await openZoneMenu(page, "view")
  await expect(toggle(page, "tags")).toHaveAttribute("aria-checked", "false")
  await toggle(page, "tags").click()
  await page.keyboard.press("Escape")
  const order = await zone(page, "view")
    .locator("[data-activity-button]")
    .evaluateAll((buttons) => buttons.map((button) => button.getAttribute("data-activity-button")))
  expect(order.indexOf("tags")).toBe(order.indexOf("files") + 1)
})

test("refresh shows local status and opens sync settings from its menu", async ({ page }) => {
  await seedVault(page, { Note: "Text\n" })
  const refresh = dockButton(page, "refresh")
  // The browser build has no sync: the button names the reason instead of the refresh action.
  await expect(refresh).toHaveAttribute("aria-label", ru.sync.inactive.reason.unavailable)
  await expect(refresh.locator("[data-sync-state='local']")).toBeVisible()
  // A click opens the menu with the reason and still refreshes files from the disk.
  await refresh.click()
  await expect(page.getByTestId("sync-inactive-reason")).toHaveText(
    ru.sync.inactive.reason.unavailable,
  )
  await page.getByRole("menuitem", { name: ru.sync.inactive.refreshFiles, exact: true }).click()
  await expect(refresh).toBeEnabled()
  await expect(refresh.locator("[data-sync-state='local']")).toBeVisible()
  await refresh.click({ button: "right" })
  // The right click starts with the actions of the left-click menu, then the settings.
  const items = page.getByRole("menuitem")
  await expect(items.first()).toHaveText(ru.sync.inactive.refreshFiles)
  await expect(items.nth(1)).toHaveText(ru.activityBar.syncSettings)
  await page.getByRole("menuitem", { name: ru.activityBar.syncSettings, exact: true }).click()
  await expect(page.getByText(ru.sync.errors.unavailable, { exact: true })).toBeVisible()
})

test("switching a module updates the dock and survives reopening the workspace", async ({
  page,
}) => {
  await seedVault(page, { Note: "Text\n" })
  const dailyButton = page.locator('[data-activity-button="daily"]')
  const dailySwitch = page.getByRole("switch", { name: ru.settings.modules.daily, exact: true })
  const openModules = async () => {
    await dockButton(page, "settings").click()
    await page.getByRole("tab", { name: ru.settings.tabs.modules, exact: true }).click()
  }

  await expect(dailyButton).toHaveCount(0)
  await openModules()
  await expect(dailySwitch).toHaveAttribute("aria-checked", "false")
  await dailySwitch.click()
  await expect(dailySwitch).toHaveAttribute("aria-checked", "true")
  await expect(dailyButton).toHaveCount(1)

  await page.reload()
  await expect(dailyButton).toBeVisible()
  await openModules()
  await expect(dailySwitch).toHaveAttribute("aria-checked", "true")
  await dailySwitch.click()
  await expect(dailySwitch).toHaveAttribute("aria-checked", "false")
  await expect(dailyButton).toHaveCount(0)
})

for (const density of ["comfortable", "compact"] as const) {
  test(`the open dock tile stays inside its strip and the panel divider (${density})`, async ({
    page,
  }) => {
    await page.addInitScript(
      (prefs) => localStorage.setItem("amby:g:settings.json", JSON.stringify({ prefs })),
      { density, language: "ru" },
    )
    await seedVault(page, { Note: "Text\n" })
    await expect(page.locator("[data-dock-tab]").first()).toBeVisible()
    const rects = await page.evaluate(() =>
      (["left", "right"] as const).map((side) => {
        const rect = (selector: string) => {
          const box = document.querySelector(selector)?.getBoundingClientRect()
          return box ? { left: box.left, right: box.right } : null
        }
        return {
          side,
          tile: rect(`[data-dock-tab="${side}"]`),
          strip: rect(`[data-dock-strip="${side}"]`),
          host: rect(`.amby-panel-shell[data-panel-side="${side}"] > .amby-panel-host`),
        }
      }),
    )
    for (const { side, tile, strip, host } of rects) {
      expect(tile && strip && host, `${side} tile, strip and panel are found`).toBeTruthy()
      if (!tile || !strip || !host) continue
      // The tile never leaves its strip and never reaches over the panel's edge.
      expect(tile.left, `${side} tile left`).toBeGreaterThanOrEqual(strip.left - 0.5)
      expect(tile.right, `${side} tile right`).toBeLessThanOrEqual(strip.right + 0.5)
      if (side === "left")
        expect(tile.right, "left tile vs panel").toBeLessThanOrEqual(host.left + 0.5)
      else expect(tile.left, "right tile vs panel").toBeGreaterThanOrEqual(host.right - 0.5)
    }
    // Comfortable spacing is pinned so the compact fix cannot move it.
    if (density === "comfortable") {
      const left = rects[0]
      expect(Math.round(left.tile!.left - left.strip!.left)).toBe(4)
    }
  })
}

test("a dock button with a menu can be dragged; only a click opens the menu", async ({ page }) => {
  await seedVault(page, { Note: "Text\n" })
  const presets = dockButton(page, "presets")
  const menu = page.getByRole("menu")
  const box = (await presets.boundingBox())!
  const target = (await dockButton(page, "search").boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await expect(menu).toHaveCount(0)
  await page.mouse.move(target.x + target.width / 2, target.y + 2, { steps: 8 })
  await expect(page.locator(".amby-activity-ghost")).toBeVisible()
  await expect(menu).toHaveCount(0)
  await page.mouse.up()
  await expect(page.locator(".amby-activity-ghost")).toHaveCount(0)
  await expect(menu).toHaveCount(0)
  expect((await presets.boundingBox())!.y).toBeLessThan(box.y)

  await presets.click()
  await expect(menu).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(menu).toHaveCount(0)
  await presets.press("Enter")
  await expect(menu).toBeVisible()
})

test("an open submenu gives way to the item the pointer rests on", async ({ page }) => {
  await seedVault(page, { Note: "Text\n" })
  const box = (await zone(page, "view").boundingBox())!
  await page.mouse.click(box.x + box.width / 2, box.y + box.height - 3, { button: "right" })
  const sections = page.locator("[data-dock-zone-buttons='view']")
  const actions = page.locator("[data-dock-zone-buttons='action']")
  await actions.hover()
  await expect(actions).toHaveAttribute("data-state", "open")
  // Up and a little to the right, towards the submenu, and then no further movement.
  const from = (await actions.boundingBox())!
  const to = (await sections.boundingBox())!
  await page.mouse.move(from.x + from.width / 2, from.y + 3)
  await page.mouse.move(from.x + from.width / 2 + 6, to.y + to.height - 3, { steps: 2 })
  await expect(sections).toHaveAttribute("data-state", "open")
  await expect(actions).toHaveAttribute("data-state", "closed")
})

test("the preset goes back to a starting set: the layout alone, then the modules too", async ({
  page,
}) => {
  await seedVault(page, { Note: "Text\n" })
  const text = ru.presets
  const openReset = async () => {
    await dockButton(page, "presets").click()
    await page.getByRole("menuitem", { name: ru.activityBar.presetResetTo }).click()
    return page.getByRole("dialog", { name: text.resetTitle })
  }

  let dialog = await openReset()
  await expect(dialog.getByRole("radio", { name: text.resetLayout })).toBeChecked()
  await dialog.getByRole("radio", { name: ru.starters.minimal.title }).click()
  await dialog.getByRole("button", { name: text.resetConfirm, exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(dockButton(page, "tags")).toHaveCount(0)
  await expect(dockButton(page, "files")).toBeVisible()
  // The module is still on: its button is only hidden.
  await openZoneMenu(page, "view")
  await expect(toggle(page, "tags")).toHaveAttribute("aria-checked", "false")
  await page.keyboard.press("Escape")
  await page.keyboard.press("Escape")

  dialog = await openReset()
  await dialog.getByRole("radio", { name: text.resetAll }).click()
  await dialog.getByRole("radio", { name: ru.starters.minimal.title }).click()
  await dialog.getByRole("button", { name: text.resetConfirm, exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await openZoneMenu(page, "view")
  await expect(toggle(page, "archive")).toBeVisible()
  await expect(toggle(page, "tags")).toHaveCount(0)
  await page.keyboard.press("Escape")
  await page.keyboard.press("Escape")

  dialog = await openReset()
  await dialog.getByRole("radio", { name: text.resetAll }).click()
  await dialog.getByRole("button", { name: text.resetConfirm, exact: true }).click()
  await expect(dockButton(page, "tags")).toBeVisible()
  await expect(dockButton(page, "ai").or(page.locator("[data-activity-button='ai']"))).toBeVisible()
})

test("a module switched on after a reset in Settings does not bring the old preset back", async ({
  page,
}) => {
  await seedVault(page, { Note: "Text\n" })
  await dockButton(page, "presets").click()
  await page.getByRole("menuitem", { name: ru.activityBar.presetManage }).click()
  await page.getByRole("button", { name: ru.activityBar.presetResetTo }).click()
  const dialog = page.getByRole("dialog", { name: ru.presets.resetTitle })
  await dialog.getByRole("radio", { name: ru.presets.resetAll }).click()
  await dialog.getByRole("radio", { name: ru.starters.minimal.title }).click()
  await dialog.getByRole("button", { name: ru.presets.resetConfirm, exact: true }).click()
  await expect(dialog).toHaveCount(0)

  const tags = page.getByRole("switch", { name: ru.panels.tags })
  await expect(tags).not.toBeChecked()
  await tags.click()
  await expect(tags).toBeChecked()
  const stored = () =>
    page.evaluate(() => {
      const key = Object.keys(localStorage).find((name) => name.endsWith("workspace.json"))
      const config = JSON.parse(localStorage.getItem(key!)!)
      return config.customPresets.map((preset: { activeModules: string[] }) => preset.activeModules)
    })
  await expect.poll(stored).toEqual([["tags"]])
})
