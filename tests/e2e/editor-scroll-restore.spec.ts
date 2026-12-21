import { existsSync } from "node:fs"
import path from "node:path"
import { expect, type Page } from "@playwright/test"
import { localeResources } from "../../src/locales/resources"
import { openInLive, seedVault, test, waitForAutosaveWindow } from "./support"

const { settings } = localeResources.ru.translation
const workshop = settings.modules.creative
const dock = (page: Page, id: string) => page.locator(`[data-activity-button="${id}"]`).first()

const first = "Scroll Long"
const others = Array.from({ length: 8 }, (_, index) => `Scroll Other ${index + 1}`)
const longNote = [
  "# Long note",
  "",
  ...Array.from({ length: 80 }, (_, index) => `Paragraph ${index + 1} with steady prose.`),
  "",
].join("\n\n")

async function openInNewTab(page: Page, name: string) {
  await page
    .getByRole("tree")
    .getByRole("treeitem")
    .getByText(name, { exact: true })
    .click({ button: "right" })
  await page
    .getByRole("menuitem", {
      name: localeResources.ru.translation.tree.openInNewTab,
      exact: true,
    })
    .click()
}

/**
 * The Workshop runtime (an `EditorFrame`, `NoteProvider`, `NoteTrail` and editor bridge) is only
 * loaded by the dev server, from a checkout: `AMBY_E2E_DEV=1 AMBY_DEV_PLUGINS=../AmbyNotes-CreativeWorkshop`.
 */
function hasDevWorkshopRuntime(): boolean {
  if (process.env.AMBY_E2E_DEV !== "1") return false
  const envDir = (process.env.AMBY_CREATIVE_DIR ?? "").trim()
  const dir = envDir
    ? path.resolve(process.cwd(), envDir)
    : path.resolve(process.cwd(), "../AmbyNotes-CreativeWorkshop")
  return existsSync(path.join(dir, "src/creative-module.tsx"))
}

const visibleScroll = (page: Page) => page.locator(".amby-editor-scroll:visible").first()

async function enableWorkshop(page: Page) {
  const pluginsTab = page.getByRole("tab", { name: settings.tabs.plugins, exact: true })
  const storeButton = page.getByRole("button", { name: settings.plugins.store, exact: true })
  const store = page.getByRole("region", { name: settings.plugins.store, exact: true })
  const workshopSwitch = page.getByRole("switch", { name: workshop, exact: true })
  await dock(page, "settings").click()
  await pluginsTab.click()
  await storeButton.click()
  await store.getByRole("button", { name: settings.plugins.install, exact: true }).click()
  await expect(store.getByRole("button", { name: settings.plugins.installed })).toBeDisabled()
  await page.getByRole("button", { name: settings.plugins.storeBack }).click()
  await expect(workshopSwitch).toBeChecked()
  await page.getByRole("button", { name: settings.window.close, exact: true }).click()
}

/** Scrolls the note, evicts its editor by opening more tabs than are kept, and returns to it. */
async function expectScrollSurvivesReopen(page: Page, top: number) {
  await expect(page.locator(".ProseMirror:visible")).toContainText("Paragraph 80")
  await visibleScroll(page).evaluate((element, value) => {
    element.scrollTop = value
  }, top)
  await expect.poll(() => visibleScroll(page).evaluate((element) => element.scrollTop)).toBe(top)
  // Give the position time to reach the tab before the tab is left.
  await waitForAutosaveWindow(page)

  const originalElement = await page.locator(".ProseMirror:visible").elementHandle()
  for (const note of others) {
    await openInNewTab(page, note)
    await expect(page.locator(".ProseMirror:visible")).toContainText("Other note")
  }
  await expect.poll(() => originalElement?.evaluate((element) => element.isConnected)).toBe(false)

  await page.getByRole("tab").filter({ hasText: first }).getByText(first, { exact: true }).click()
  await expect(page.locator(".ProseMirror:visible")).toContainText("Paragraph 80")
  await expect
    .poll(() =>
      visibleScroll(page).evaluate((element, value) => Math.abs(element.scrollTop - value), top),
    )
    .toBeLessThanOrEqual(3)
  // And it stays there: nothing moves it back to the top afterwards.
  await page.waitForTimeout(600)
  expect(
    await visibleScroll(page).evaluate(
      (element, value) => Math.abs(element.scrollTop - value),
      top,
    ),
  ).toBeLessThanOrEqual(3)
}

test.describe("tab reopen scroll restoration", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1400, height: 900 })
    await seedVault(page, {
      [first]: longNote,
      ...Object.fromEntries(others.map((name) => [name, "Other note\n"])),
    })
    await openInLive(page, first)
  })

  test("a note reopened from its tab returns to its saved scroll position", async ({ page }) => {
    await expectScrollSurvivesReopen(page, 520)
  })

  test("a note reopened from its tab returns to its saved scroll position with a plugin frame active", async ({
    page,
  }) => {
    test.skip(!hasDevWorkshopRuntime(), "needs the dev server with the Workshop checkout loaded")
    await enableWorkshop(page)
    await expect(page.locator("[data-amby-editor-frame-slot]").first()).toBeAttached()
    await expectScrollSurvivesReopen(page, 520)
    // The frame was active when the editor was created again.
    await expect(page.locator("[data-amby-editor-frame-slot]").first()).toBeAttached()
  })
})

test("advancing scroll in a long note never jumps backwards when throttled scrollPosition echoes back", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1400, height: 900 })
  const veryLong = [
    "# Very Long",
    "",
    ...Array.from({ length: 400 }, (_, index) => `Paragraph ${index + 1} with steady prose.`),
    "",
  ].join("\n\n")
  await seedVault(page, { VeryLong: veryLong })
  await openInLive(page, "VeryLong")
  await expect(page.locator(".ProseMirror:visible")).toContainText("Paragraph 400")

  const regressions = await page.evaluate(async () => {
    const scroller = document.querySelector<HTMLElement>(".amby-editor-scroll")
    if (!scroller) throw new Error("Missing .amby-editor-scroll")
    const max = scroller.scrollHeight - scroller.clientHeight
    const start = Math.floor(max * 0.5)
    scroller.scrollTop = start
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))

    const drops: Array<{ step: number; before: number; requested: number; afterRaf: number }> = []
    for (let step = 0; step < 30; step += 1) {
      const before = scroller.scrollTop
      const requested = Math.min(max, before + 300)
      scroller.scrollTop = requested
      // Wait ~20 ms per step so the 30-step burst crosses the 100 ms view-position throttle.
      await new Promise((resolve) => setTimeout(resolve, 20))
      await new Promise((resolve) => requestAnimationFrame(resolve))
      const afterRaf = scroller.scrollTop
      if (afterRaf < requested - 2) {
        drops.push({ step, before, requested, afterRaf })
      }
      if (requested >= max) break
    }
    return drops
  })

  expect(regressions).toEqual([])
})
