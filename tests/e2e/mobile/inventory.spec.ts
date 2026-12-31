import { expect, type Page } from "@playwright/test"
import { localeResources, SUPPORTED_LANGUAGES } from "../../../src/locales/resources"
import { openWideDatabase } from "../database-desktop-mock"
import { seedVault, test, showCreateButton } from "../support"

// Screen inventory of the phone shell (docs/road/android-screen-inventory.md).

const ru = localeResources.ru.translation
const NOTES = { Plan: "# Plan\n\nSee [[Checklist]].\n", Checklist: "# List\n\ntext\n" }
const SMALL = { width: 360, height: 640 }

const action = (page: Page, name: string) => page.locator(`[data-mobile-action="${name}"]`)

async function openLeftPanel(page: Page) {
  await action(page, "menu").tap()
  await page.locator('[data-mobile-action="open-left"]').tap()
  return page.locator('[data-mobile-panel="left"]')
}

test("the Files panel offers no canvas or sketch creation on the phone", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      "amby:vmeta:workspace.json",
      JSON.stringify({
        profile: { id: "custom", catalogRevision: "2026-11-21" },
        enabledModules: ["amby.excalidraw", "amby.canvas"],
        layout: { activePresetId: "custom-x" },
        customPresets: [
          {
            id: "custom-x",
            name: "X",
            activeModules: ["excalidraw", "canvas"],
            layout: [],
            activeBySide: { left: "files", right: null },
          },
        ],
      }),
    )
  })
  await page.setViewportSize(SMALL)
  await showCreateButton(page)
  await seedVault(page, NOTES)
  const panel = await openLeftPanel(page)

  await panel.getByRole("button", { name: ru.filesPanel.create }).tap()
  const createMenu = page.getByRole("menu", { name: ru.filesPanel.create })
  await expect(createMenu.getByText(ru.newItem.folder, { exact: true })).toBeVisible()
  await expect(createMenu.getByText(ru.newItem.canvas, { exact: true })).toHaveCount(0)
  await expect(createMenu.getByText(ru.newItem.sketch, { exact: true })).toHaveCount(0)
  await page.keyboard.press("Escape")
  await expect(createMenu).toHaveCount(0)

  await panel.getByRole("treeitem", { name: "Plan" }).dispatchEvent("contextmenu")
  const menu = page.getByRole("menu")
  await expect(menu.getByText(ru.tree.rename, { exact: true })).toBeVisible()
  await expect(menu).not.toContainText(/Canvas|[Нн]абросок|[Хх]олст/)
})

test("an empty Favorites section tells a phone user how to add one", async ({ page }) => {
  await seedVault(page, NOTES)
  const panel = await openLeftPanel(page)
  await panel.locator("[data-panel-switch]").tap()
  await panel.locator('[data-section="favorites"]').tap()
  await expect(panel.getByText(ru.mobile.hints.favorites)).toBeVisible()
  await expect(panel).not.toContainText(ru.favoritesPanel.emptyHint)
})

test("a database is read-only on the phone and clear of the header", async ({ page }) => {
  await openWideDatabase(page, SMALL)
  const title = page.getByRole("textbox", { name: ru.databaseWorkspace.renameTitle })
  await expect(title).toBeVisible()
  await expect(title).toHaveAttribute("readonly", "")
  for (const name of [
    ru.databaseWorkspace.newPageButton,
    ru.databaseWorkspace.settings,
    ru.docEditor.editMode,
    ru.docEditor.viewMode,
  ]) {
    await expect(page.getByRole("button", { name, exact: true })).toHaveCount(0)
  }
  const header = (await page.locator("[data-mobile-header-islands]").boundingBox())!
  const field = (await title.boundingBox())!
  expect(field.y).toBeGreaterThanOrEqual(header.y + header.height - 1)

  // Tapping a record used to start an inline rename (opening is covered by the unit test).
  await page.getByText("Record 002", { exact: true }).tap()
  await expect(page.getByRole("textbox", { name: "Record 002" })).toHaveCount(0)
})

test("the note text size setting changes the note and survives a relaunch", async ({ page }) => {
  await seedVault(page, NOTES)
  const openPlan = async () => {
    await action(page, "search").tap()
    const search = page.locator("[data-mobile-search]")
    await search.getByRole("searchbox").fill("Plan")
    await search.getByRole("button", { name: /Plan/ }).first().tap()
    await expect(search).toHaveCount(0)
  }
  const size = () =>
    page
      .locator(".ProseMirror:visible p")
      .first()
      .evaluate((el) => getComputedStyle(el).fontSize)
  await openPlan()
  await action(page, "menu").tap()
  await action(page, "open-settings").tap()
  await page.locator('[data-mobile-settings-item="editor"]').tap()
  await page.getByRole("slider", { name: ru.mobile.settings.textSizeLabel }).fill("22")
  await action(page, "settings-back").tap()
  await action(page, "settings-back").tap()
  await expect.poll(size).toBe("22px")
  await page.reload()
  await expect(page.locator(".ProseMirror:visible")).toBeVisible()
  await expect.poll(size).toBe("22px")
})

test("the theme chosen on the phone is applied and survives a relaunch", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" })
  await seedVault(page, NOTES)
  const html = page.locator("html")
  const theme = (mode: string) => page.locator(`[data-mobile-theme="${mode}"]`)
  const openAppearance = async () => {
    await action(page, "menu").tap()
    await action(page, "open-settings").tap()
    await page.locator('[data-mobile-settings-item="appearance"]').tap()
  }
  await openAppearance()
  await theme("light").tap()
  await expect(theme("light")).toHaveAttribute("aria-pressed", "true")
  await expect(html).toHaveClass(/light/)
  // The stored preference used to put the old theme back at once.
  await page.waitForTimeout(500)
  await expect(html).toHaveClass(/light/)

  await page.reload()
  await expect(action(page, "menu")).toBeVisible()
  await expect(html).toHaveClass(/light/)
  await openAppearance()
  await expect(theme("light")).toHaveAttribute("aria-pressed", "true")
  await theme("system").tap()
  await expect(html).toHaveClass(/dark/)
})

test("the choices of the app icon tone are separate buttons a finger can hit", async ({ page }) => {
  await seedVault(page, NOTES)
  await action(page, "menu").tap()
  await action(page, "open-settings").tap()
  await page.locator('[data-mobile-settings-item="appearance"]').tap()
  const group = page.getByRole("group", { name: ru.settings.appearance.appIconToneLabel })
  await expect(group.getByRole("button")).toHaveCount(3)
  for (const button of await group.getByRole("button").all()) {
    expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(40)
  }
})

/** Text the phone shell draws itself that is cut off or spills out of its box. */
const clippedText = (page: Page) =>
  page.evaluate(() => {
    const roots = document.querySelectorAll(
      "[data-mobile-settings], [data-mobile-new-tab], [data-mobile-tabs-overview], .amby-mobile-sheet",
    )
    const clipped: string[] = []
    for (const root of roots) {
      for (const el of root.querySelectorAll<HTMLElement>("*")) {
        const own = [...el.childNodes].some(
          (node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim(),
        )
        if (!own || el.closest(".sr-only, .amby-mobile-tgrid-caption")) continue
        const box = el.getBoundingClientRect()
        const cut = el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1
        if (cut || box.right > innerWidth + 0.5 || box.left < -0.5) {
          clipped.push(el.textContent!.trim())
        }
      }
    }
    return clipped
  })

test("phone menus and settings fit a small screen in every language", async ({ page }) => {
  test.setTimeout(240_000)
  await page.setViewportSize(SMALL)
  // No enter animations to wait out: a scaled box would measure wrong.
  await page.emulateMedia({ reducedMotion: "reduce" })
  await seedVault(page, NOTES)
  const settings = async () => {
    await action(page, "menu").tap()
    await action(page, "open-settings").tap()
  }
  const back = () => action(page, "settings-back").tap()
  const found: Record<string, string[]> = {}
  for (const language of SUPPORTED_LANGUAGES) {
    await settings()
    await page.locator('[data-mobile-settings-item="general"]').tap()
    await page.locator(".amby-mobile-settings-body section").first().getByRole("combobox").tap()
    await page.getByRole("option", { name: language.nativeName, exact: true }).tap()
    await expect(page.locator("html")).toHaveAttribute("lang", language.code)
    const check = async (screen: string) => {
      // One frame for the fade that reduced motion keeps.
      await page.waitForTimeout(60)
      const cut = await clippedText(page)
      if (cut.length) found[`${language.code} ${screen}`] = cut
    }
    await check("general")
    await back()
    await check("settings")
    for (const id of ["appearance", "interface", "editor", "modules", "plugins", "about"]) {
      await page.locator(`[data-mobile-settings-item="${id}"]`).tap()
      await check(id)
      await back()
    }
    await back()
    for (const sheet of ["menu", "create", "open-notices"]) {
      await action(page, sheet).tap()
      await check(sheet)
      await page.keyboard.press("Escape")
      await expect(page.locator(".amby-mobile-sheet")).toHaveCount(0)
    }
    await action(page, "menu").tap()
    await action(page, "open-help").tap()
    await check("help")
    await page.keyboard.press("Escape")
    await expect(page.locator(".amby-mobile-sheet")).toHaveCount(0)
    await action(page, "tabs").tap()
    await check("tabs")
    await action(page, "tgrid-new-tab").tap()
    await check("new tab")
    await action(page, "new-tab-back").tap()
    await expect(page.locator("[data-mobile-new-tab]")).toHaveCount(0)
  }
  expect(found).toEqual({})
})

test("the first screen keeps clear of the system bars", async ({ page }) => {
  await page.addInitScript(() => {
    ;(window as { AmbyAndroid?: unknown }).AmbyAndroid = { insets: () => "52,24" }
  })
  await page.setViewportSize(SMALL)
  await page.goto("/?ambyWelcome")

  const panel = page.locator(".amby-startup-panel")
  await expect(panel).toBeVisible()
  const name = await page
    .locator("header", { hasText: "Amby" })
    .first()
    .locator("span")
    .boundingBox()
  expect(name!.y).toBeGreaterThanOrEqual(52)

  await page
    .locator(".amby-startup-content")
    .evaluate((node) => node.scrollTo(0, node.scrollHeight))
  const box = (await panel.boundingBox())!
  expect(box.y + box.height).toBeLessThanOrEqual(SMALL.height - 24)
})
