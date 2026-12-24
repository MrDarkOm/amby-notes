import { expect, type Page } from "@playwright/test"
import { localeResources } from "../../src/locales/resources"
import { HOST_IS_MAC } from "./platform"
import {
  liveEditor,
  openInLive,
  seedVault,
  sourceEditor,
  storedMarkdown,
  switchMode,
  test,
  waitForAutosaveWindow,
} from "./support"

const { settings } = localeResources.ru.translation
const mod = HOST_IS_MAC ? "Meta" : "Control"

// The published bundle keeps the plugin host to itself; the dev server lets a test reach it.
test.skip(process.env.AMBY_E2E_DEV !== "1", "needs AMBY_E2E_DEV=1")

/** A plugin command that puts " [stamp]" where the cursor of the note was. */
async function registerStamp(page: Page) {
  await page.evaluate(async () => {
    const load = (path: string) => import(/* @vite-ignore */ path)
    const { moduleHost } = await load("/src/lib/modules/host/module-host.ts")
    const { editorTargets } = await load("/src/lib/modules/host/editor-targets.ts")
    moduleHost.pluginCommands.register(
      {
        id: "stamp",
        title: "Insert the stamp",
        defaultShortcut: "Mod+Shift+D",
        run: () => {
          const target = editorTargets.capture()
          target?.insertText(" [stamp]")
          target?.release()
        },
      },
      "test.stamp",
    )
  })
}

test("a plugin command puts text at the cursor by its keys and from search, in Live and Source", async ({
  page,
}) => {
  await seedVault(page, { Draft: "First line\n\nSecond line\n" })
  await openInLive(page, "Draft")
  await registerStamp(page)

  await liveEditor(page).getByText("First line", { exact: true }).click()
  await page.keyboard.press("End")
  await page.keyboard.press(`${mod}+Shift+KeyD`)
  await expect(liveEditor(page)).toContainText("First line [stamp]")
  await page.keyboard.press(`${mod}+KeyZ`)
  await expect(liveEditor(page)).not.toContainText("[stamp]")

  // The search window takes the focus; the place in the note is not lost.
  await page.keyboard.press(`${mod}+Shift+KeyF`)
  await page.getByRole("combobox").fill("stamp")
  await page.getByRole("option", { name: /Insert the stamp/ }).click()
  await expect(liveEditor(page)).toContainText("First line [stamp]")
  await waitForAutosaveWindow(page)
  await expect.poll(() => storedMarkdown(page, "Draft")).toContain("First line [stamp]")

  await switchMode(page, "source")
  await sourceEditor(page).getByText("Second line", { exact: true }).click()
  await page.keyboard.press("End")
  await page.keyboard.press(`${mod}+Shift+KeyD`)
  await expect(sourceEditor(page)).toContainText("Second line [stamp]")
})

test("the shortcut of a plugin command can be changed in Settings", async ({ page }) => {
  await seedVault(page, { Draft: "Text\n" })
  await openInLive(page, "Draft")
  await registerStamp(page)
  await page.locator('[data-activity-button="settings"]').first().click()
  await page.getByRole("tab", { name: settings.tabs.shortcuts, exact: true }).click()
  const row = page.getByRole("button", { name: /Insert the stamp/ })
  await row.click()
  await page.keyboard.press("F6")
  await expect(row).toHaveText("F6")
  await page.getByRole("button", { name: settings.window.close, exact: true }).click()

  await liveEditor(page).getByText("Text", { exact: true }).click()
  await page.keyboard.press("End")
  await page.keyboard.press(`${mod}+Shift+KeyD`)
  await expect(liveEditor(page)).not.toContainText("[stamp]")
  await page.keyboard.press("F6")
  await expect(liveEditor(page)).toContainText("Text [stamp]")
})
