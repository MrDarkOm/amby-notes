import { existsSync } from "node:fs"
import path from "node:path"
import { expect, type Page } from "@playwright/test"
import { localeResources } from "../../src/locales/resources"
import { openInLive, seedVault, storedMarkdown, test, waitForAutosaveWindow } from "./support"

const { settings, tabs } = localeResources.ru.translation
const workshop = settings.modules.creative
const dock = (page: Page, id: string) => page.locator(`[data-activity-button="${id}"]`).first()

function hasDevWorkshopRuntime(): boolean {
  if (process.env.AMBY_E2E_DEV !== "1") return false
  const envDir = (process.env.AMBY_CREATIVE_DIR ?? "").trim()
  const dir = envDir
    ? path.resolve(process.cwd(), envDir)
    : path.resolve(process.cwd(), "../AmbyNotes-CreativeWorkshop")
  return existsSync(path.join(dir, "src/creative-module.tsx"))
}

const INITIAL_MARKDOWN = [
  "# Shared Draft",
  "",
  "* * *",
  "",
  ...Array.from({ length: 24 }, (_, index) => `Paragraph ${index + 1} with steady prose.`),
  "",
  "Tail line alpha",
  "",
  "Tail line beta",
  "",
].join("\n")

test("preserves editor identity, cursor, scroll, exact Markdown, and undo in two panes across plugin enable, toggle, disable, and restart", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1680, height: 1000 })
  await seedVault(page, { Draft: INITIAL_MARKDOWN })
  await openInLive(page, "Draft")

  // Split the active note into two side-by-side panes.
  await page.locator('[data-active-tab="true"]').first().click({ button: "right" })
  await page.getByRole("menuitem", { name: tabs.splitRight, exact: true }).click()
  const panes = page.locator("[data-pane-id]")
  await expect(panes).toHaveCount(2)

  const pane0 = panes.nth(0)
  const pane1 = panes.nth(1)
  const pm0 = pane0.locator(".ProseMirror").first()
  const pm1 = pane1.locator(".ProseMirror").first()
  await expect(pm0).toBeVisible()
  await expect(pm1).toBeVisible()

  // Edit in pane 0 first and let it sync, then edit a separate line in pane 1 so both panes
  // hold distinct undo history and cursor positions on the shared note.
  await pm0.getByText("Tail line alpha", { exact: true }).click()
  await page.keyboard.press(process.platform === "darwin" ? "Meta+ArrowRight" : "End")
  await page.keyboard.type(" P0")
  await expect(pm0).toContainText("Tail line alpha P0")
  await waitForAutosaveWindow(page)
  await expect(pm1).toContainText("Tail line alpha P0")

  await pm1.getByText("Tail line beta", { exact: true }).click()
  await page.keyboard.press(process.platform === "darwin" ? "Meta+ArrowRight" : "End")
  await page.keyboard.type(" P1")
  await expect(pm1).toContainText("Tail line beta P1")
  // The text typed in pane 1 reaches pane 0 through the shared document, and pane 0 replaces its
  // content (its cursor then moves to the end of the note). Take the cursor positions only once
  // that has happened, so a later difference can only come from the plugin change.
  await waitForAutosaveWindow(page)
  await expect(pm0).toContainText("Tail line beta P1")
  // Put pane 0's cursor back on its own line so the two panes hold distinct cursors again.
  await pm0.getByText("Tail line alpha P0", { exact: true }).click()
  await page.keyboard.press(process.platform === "darwin" ? "Meta+ArrowRight" : "End")

  // Scroll both panes to distinct offsets and record exact DOM + Tiptap Editor identities + selections.
  const before = await page.evaluate(() => {
    const paneEls = Array.from(document.querySelectorAll<HTMLElement>("[data-pane-id]"))
    const scroller0 = paneEls[0]?.querySelector<HTMLElement>(".amby-editor-scroll")
    const scroller1 = paneEls[1]?.querySelector<HTMLElement>(".amby-editor-scroll")
    const el0 = paneEls[0]?.querySelector<
      HTMLElement & { editor?: { state: { selection: { anchor: number; head: number } } } }
    >(".ProseMirror")
    const el1 = paneEls[1]?.querySelector<
      HTMLElement & { editor?: { state: { selection: { anchor: number; head: number } } } }
    >(".ProseMirror")
    if (!scroller0 || !scroller1 || !el0?.editor || !el1?.editor) {
      throw new Error("Expected two live editors and scroll containers")
    }
    scroller0.scrollTop = 120
    scroller1.scrollTop = 240
    ;(window as unknown as Record<string, unknown>).__ambyE2ePm = [el0, el1]
    ;(window as unknown as Record<string, unknown>).__ambyE2eEditors = [el0.editor, el1.editor]
    return {
      scroll0: scroller0.scrollTop,
      scroll1: scroller1.scrollTop,
      sel0: { anchor: el0.editor.state.selection.anchor, head: el0.editor.state.selection.head },
      sel1: { anchor: el1.editor.state.selection.anchor, head: el1.editor.state.selection.head },
    }
  })

  const assertEditorsPreserved = async () => {
    const after = await page.evaluate(() => {
      const paneEls = Array.from(document.querySelectorAll<HTMLElement>("[data-pane-id]"))
      const scroller0 = paneEls[0]?.querySelector<HTMLElement>(".amby-editor-scroll")
      const scroller1 = paneEls[1]?.querySelector<HTMLElement>(".amby-editor-scroll")
      const el0 = paneEls[0]?.querySelector<
        HTMLElement & {
          editor?: { isDestroyed: boolean; state: { selection: { anchor: number; head: number } } }
        }
      >(".ProseMirror")
      const el1 = paneEls[1]?.querySelector<
        HTMLElement & {
          editor?: { isDestroyed: boolean; state: { selection: { anchor: number; head: number } } }
        }
      >(".ProseMirror")
      const savedPm = (window as unknown as Record<string, HTMLElement[]>).__ambyE2ePm
      const savedEditors = (window as unknown as Record<string, unknown[]>).__ambyE2eEditors
      return {
        sameDom0: el0 === savedPm[0],
        sameDom1: el1 === savedPm[1],
        sameEditor0: el0?.editor === savedEditors[0],
        sameEditor1: el1?.editor === savedEditors[1],
        destroyed0: el0?.editor?.isDestroyed ?? true,
        destroyed1: el1?.editor?.isDestroyed ?? true,
        scroll0: scroller0?.scrollTop ?? -1,
        scroll1: scroller1?.scrollTop ?? -1,
        sh0: scroller0?.scrollHeight ?? -1,
        ch0: scroller0?.clientHeight ?? -1,
        sh1: scroller1?.scrollHeight ?? -1,
        ch1: scroller1?.clientHeight ?? -1,
        sel0: el0?.editor
          ? { anchor: el0.editor.state.selection.anchor, head: el0.editor.state.selection.head }
          : null,
        sel1: el1?.editor
          ? { anchor: el1.editor.state.selection.anchor, head: el1.editor.state.selection.head }
          : null,
      }
    })
    expect(after.sameDom0).toBe(true)
    expect(after.sameDom1).toBe(true)
    expect(after.sameEditor0).toBe(true)
    expect(after.sameEditor1).toBe(true)
    expect(after.destroyed0).toBe(false)
    expect(after.destroyed1).toBe(false)
    expect(after.sel0).toEqual(before.sel0)
    expect(after.sel1).toEqual(before.sel1)
    expect(
      Math.abs(after.scroll0 - before.scroll0),
      JSON.stringify({ before, after }),
    ).toBeLessThanOrEqual(2)
    expect(
      Math.abs(after.scroll1 - before.scroll1),
      JSON.stringify({ before, after }),
    ).toBeLessThanOrEqual(2)
  }

  const pluginsTab = page.getByRole("tab", { name: settings.tabs.plugins, exact: true })
  const storeButton = page.getByRole("button", { name: settings.plugins.store, exact: true })
  const store = page.getByRole("region", { name: settings.plugins.store, exact: true })
  const workshopSwitch = page.getByRole("switch", { name: workshop, exact: true })
  const closeSettings = page.getByRole("button", { name: settings.window.close, exact: true })

  // 1. Install and enable the Workshop plugin while both panes are open and dirty.
  await dock(page, "settings").click()
  await pluginsTab.click()
  await storeButton.click()
  await store.getByRole("button", { name: settings.plugins.install, exact: true }).click()
  await expect(store.getByRole("button", { name: settings.plugins.installed })).toBeDisabled()
  await page.getByRole("button", { name: settings.plugins.storeBack }).click()
  await expect(workshopSwitch).toBeChecked()
  await closeSettings.click()
  if (hasDevWorkshopRuntime()) {
    await expect(pane0.locator("[data-amby-editor-frame-slot]")).toBeAttached()
    await expect(pane1.locator("[data-amby-editor-frame-slot]")).toBeAttached()
  }
  await assertEditorsPreserved()

  // 2. Disable and re-enable (reload cycle) and then disable the plugin.
  await dock(page, "settings").click()
  await pluginsTab.click()
  await workshopSwitch.click()
  await expect(workshopSwitch).not.toBeChecked()
  await workshopSwitch.click()
  await expect(workshopSwitch).toBeChecked()
  await workshopSwitch.click()
  await expect(workshopSwitch).not.toBeChecked()
  await closeSettings.click()
  if (hasDevWorkshopRuntime()) {
    await expect(pane0.locator("[data-amby-editor-frame-slot]")).toHaveCount(0)
    await expect(pane1.locator("[data-amby-editor-frame-slot]")).toHaveCount(0)
  }
  await assertEditorsPreserved()

  // 3. Verify Markdown preserved unedited `* * *` byte-for-byte plus both edits.
  await waitForAutosaveWindow(page)
  const savedBeforeUndo = await storedMarkdown(page, "Draft")
  expect(savedBeforeUndo).toContain("\n* * *\n")
  expect(savedBeforeUndo).toContain("Tail line alpha P0")
  expect(savedBeforeUndo).toContain("Tail line beta P1")

  // 4. Verify undo works independently in pane 1 (reverts P1) and pane 0 keeps its undo stack.
  await pane1.locator('[data-help-target="undo"]:visible').click()
  await expect(pm1).not.toContainText("Tail line beta P1")
  await expect(pm1).toContainText("Tail line alpha P0")
  await waitForAutosaveWindow(page)
  await expect(pm0).not.toContainText("Tail line beta P1")

  await pane0.locator('[data-help-target="undo"]:visible').click()
  await expect(pm0).not.toContainText("Tail line alpha P0")
  await waitForAutosaveWindow(page)
  const savedAfterUndo = await storedMarkdown(page, "Draft")
  expect(savedAfterUndo).toContain("\n* * *\n")
  expect(savedAfterUndo).not.toContain("Tail line alpha P0")
  expect(savedAfterUndo).not.toContain("Tail line beta P1")

  // 5. Simulate restart and verify persisted Markdown reloads intact.
  await page.reload()
  await expect(page.locator(".ProseMirror").first()).toBeVisible()
  expect(await storedMarkdown(page, "Draft")).toBe(savedAfterUndo)
})
