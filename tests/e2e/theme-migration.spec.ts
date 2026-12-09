import { expect } from "@playwright/test"
import { seedVault, test } from "./support"

test("starts with the installed format-1 theme, keeps its old JSON, and completes once", async ({
  page,
}) => {
  const legacy = {
    format: "amby-theme",
    version: 1,
    id: "forest",
    name: "Forest",
    mode: "dark",
    tokens: { "--background": "150 20% 8%", "--note-surface": "rebeccapurple" },
    community: { keep: true },
  }
  const original = JSON.stringify({ prefs: { theme: "forest" }, themes: [legacy] })
  await page.addInitScript((raw) => {
    if (!localStorage.getItem("amby:g:settings.json")) {
      localStorage.setItem("amby:g:settings.json", raw)
      localStorage.setItem("amby:theme-background", "10 20% 30%")
    }
  }, original)
  await seedVault(page, { "Theme check": "Theme migration" })
  await expect(page.locator("html")).toHaveAttribute("data-amby-theme", "forest")
  await expect(page.locator("html")).toHaveCSS("--color-surface", "hsl(150 20% 8%)")
  await expect(page.locator("html")).toHaveCSS("--color-editor-bg", "rebeccapurple")

  const readSettings = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem("amby:g:settings.json")!))
  const first = await readSettings()
  expect(first.themes).toEqual([legacy])
  expect(first.themeLibrary).toMatchObject({
    version: 2,
    migration: { converted: 1, partial: 0, failed: 0 },
  })
  expect(await page.evaluate(() => localStorage.getItem("amby:theme-background"))).toBe(
    "10 20% 30%",
  )
  expect(await page.evaluate(() => localStorage.getItem("amby:theme-background:v2"))).toBe(
    "hsl(150 20% 8%)",
  )
  expect(
    await page.evaluate(
      (name) => localStorage.getItem("amby:g:" + name),
      first.themeLibrary.migration.backup,
    ),
  ).toBe(original)

  await page.reload()
  await expect(page.locator("html")).toHaveAttribute("data-amby-theme", "forest")
  expect((await readSettings()).themeLibrary).toEqual(first.themeLibrary)
})
