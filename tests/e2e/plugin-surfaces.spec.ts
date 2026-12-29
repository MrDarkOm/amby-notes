import { expect, type Page } from "@playwright/test"
import { localeResources } from "../../src/locales/resources"
import { liveEditor, openInLive, seedVault, test } from "./support"

const { settings, tabs, tree } = localeResources.ru.translation

// The published bundle keeps the plugin host to itself; the dev server lets a test reach it.
test.skip(process.env.AMBY_E2E_DEV !== "1", "needs AMBY_E2E_DEV=1")

/** A plugin with a panel, a tab, two menu items and listeners, through the API plugins get. */
async function startPlugin(page: Page) {
  await page.evaluate(async () => {
    const load = (path: string) => import(/* @vite-ignore */ path)
    const { moduleHost } = await load("/src/lib/modules/host/module-host.ts")
    const id = "test.surfaces"
    const api = moduleHost.createExtensionApi(
      { manifest: { id }, activate: () => {} },
      { moduleId: id, vault: "/vault", isSafeMode: false },
    )
    const log: string[] = []
    Object.assign(window, { pluginApi: api, pluginLog: log })
    const icon = () => null
    api.panels.registerPanel({
      id: "main",
      title: () => "Plugin reports",
      icon,
      render: () => "Panel of the plugin",
    })
    api.tabs.register({
      id: "report",
      title: (key: string) => `Report ${key}`,
      icon,
      render: (key: string) => `Page of report ${key}`,
    })
    api.menus.register({
      place: "note",
      id: "report",
      title: "Make a report",
      run: ({ path }: { path: string }) => api.tabs.open("report", { key: path, newTab: true }),
    })
    api.menus.register({
      place: "selection",
      id: "loud",
      title: "Say it louder",
      run: ({ text, target }: { text: string; target: { insertText: (t: string) => void } }) =>
        target.insertText(` ${text.toUpperCase()}!`),
    })
    api.menus.register({
      place: "selection",
      id: "long",
      title: "Another selection action with a longer name",
      run: () => {},
    })
    api.menus.register({
      place: "selection",
      id: "empty-icon",
      title: "Blank icon",
      icon,
      run: () => {},
    })
    for (const name of ["noteOpened", "noteSaved"]) {
      api.events.on(name, (event: { path: string }) => log.push(`${name} ${event.path}`))
    }
  })
}

const log = (page: Page) =>
  page.evaluate(() => (window as unknown as { pluginLog: string[] }).pluginLog)

test("a plugin shows its panel from the dock and keeps its button", async ({ page }) => {
  await seedVault(page, { Draft: "Text\n" })
  await openInLive(page, "Draft")
  await startPlugin(page)

  const button = page.locator('[data-activity-button="test.surfaces:main"]')
  await expect(button).toHaveAttribute("aria-label", "Plugin reports")
  await button.click()
  await expect(page.getByText("Panel of the plugin")).toBeVisible()
  await page.locator('[data-activity-button="info"]').click()
  await expect(button).toHaveAttribute("aria-pressed", "false")
  await page.evaluate(() =>
    (
      window as unknown as { pluginApi: { panels: { open: (id: string) => void } } }
    ).pluginApi.panels.open("main"),
  )
  await expect(button).toHaveAttribute("aria-pressed", "true")
  await expect(page.getByText("Panel of the plugin")).toBeVisible()
})

test("a plugin opens its tab from the menu of a note; without the plugin the tab says so", async ({
  page,
}) => {
  await seedVault(page, { Draft: "Text\n" })
  await openInLive(page, "Draft")
  await startPlugin(page)

  await page.locator(".amby-tree-row", { hasText: "Draft" }).first().click({ button: "right" })
  const item = page.getByRole("menuitem", { name: "Make a report" })
  // It stands with the actions of the note, above Delete, and has an icon as its neighbours do.
  await expect(item.locator("svg")).toHaveCount(1)
  const names = await page.getByRole("menuitem").allTextContents()
  expect(names.indexOf("Make a report")).toBeLessThan(names.indexOf(tree.delete))
  await item.click()
  await expect(page.getByText("Page of report Draft.md")).toBeVisible()

  await page.evaluate(async () => {
    const load = (path: string) => import(/* @vite-ignore */ path)
    const { moduleHost } = await load("/src/lib/modules/host/module-host.ts")
    moduleHost.tabKinds.unregisterAllForModule("test.surfaces")
  })
  await expect(
    page.getByText(tabs.pluginOff.title.replace("{{name}}", "test.surfaces")),
  ).toBeVisible()
  await page.getByRole("status").getByRole("button", { name: tabs.closeTab }).click()
  await expect(liveEditor(page)).toContainText("Text")
})

test("a plugin works with selected text and hears about the note", async ({ page }) => {
  await seedVault(page, { Draft: "quiet words\n", Other: "Second\n" })
  await openInLive(page, "Draft")
  await startPlugin(page)

  await liveEditor(page)
    .getByText("quiet words", { exact: true })
    .dblclick({ position: { x: 4, y: 8 } })
  await page.getByRole("button", { name: settings.tabs.plugins, exact: true }).click()
  const action = page.getByRole("button", { name: "Say it louder" })
  const longer = page.getByRole("button", { name: "Another selection action" })
  const left = await action.locator("svg").evaluate((icon) => icon.getBoundingClientRect().left)
  const other = await longer.locator("svg").evaluate((icon) => icon.getBoundingClientRect().left)
  expect(Math.abs(left - other)).toBeLessThan(1)
  const blank = page.getByRole("button", { name: "Blank icon" })
  const textStart = (label: string) =>
    page.getByText(label, { exact: true }).evaluate((text) => text.getBoundingClientRect().left)
  await expect(blank).toBeVisible()
  expect(
    Math.abs((await textStart("Blank icon")) - (await textStart("Say it louder"))),
  ).toBeLessThan(1)
  await action.click()
  await expect(liveEditor(page)).toContainText(/QUIET!|WORDS!/)
  await expect.poll(() => log(page)).toContain("noteSaved Draft.md")

  await page.locator(".amby-tree-row", { hasText: "Other" }).first().click()
  await expect.poll(() => log(page)).toContain("noteOpened Other.md")
})

test("the Create menu keeps a plugin whose options are known only while its panel is open", async ({
  page,
}) => {
  await seedVault(page, { Draft: "Text\n" })
  await openInLive(page, "Draft")
  await startPlugin(page)
  await page.evaluate(() => {
    const { pluginApi: api, pluginLog: log } = window as unknown as {
      pluginApi: {
        panels: Record<string, (section: unknown) => void>
      }
      pluginLog: string[]
    }
    const icon = () => null
    api.panels.registerCreateSection({
      id: "surfaces",
      titleKey: "Reports",
      icon,
      getOptions: () => [],
    })
    api.panels.registerEmptyTabSection({
      id: "surfaces",
      titleKey: "Reports",
      actions: ["One", "Two", "Three"].map((name) => ({
        id: name,
        labelKey: name,
        icon,
        run: (ctx: Record<string, unknown>) =>
          log.push(`${name} ${typeof ctx.activatePanel} ${typeof ctx.openTab}`),
      })),
    })
  })
  await page.locator('[data-help-target="create"]').click()
  await page.locator('[data-new-item="section:surfaces"]').hover()
  await page.locator('[data-new-item="surfaces:Two"]').click()
  await expect.poll(() => log(page)).toContain("Two function function")
})
