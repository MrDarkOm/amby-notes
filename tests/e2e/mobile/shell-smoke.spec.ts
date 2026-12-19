import { expect } from "@playwright/test"
import { seedVault, test } from "../support"

const NOTES = {
  Plan: "# Release plan\n\nFirst paragraph for mobile shell smoke test.\n",
  Checklist: "# Offline checklist\n\nSecond note.\n",
}

test.describe("mobile shell islands", () => {
  test("renders header and bottom islands with '+' centred at 390px and 360px", async ({
    page,
  }) => {
    await seedVault(page, NOTES)

    const shell = page.locator("[data-mobile-shell]")
    await expect(shell).toBeVisible()
    await expect(page.locator("[data-mobile-header-islands]")).toBeVisible()
    await expect(page.locator("[data-mobile-title-island]")).toBeVisible()
    await expect(page.locator("[data-mobile-notif-island]")).toBeVisible()
    await expect(page.locator("[data-mobile-bottom-islands]")).toBeVisible()

    const plusBtn = page.locator("[data-mobile-action='create']")
    await expect(plusBtn).toBeVisible()

    const assertPlusCentred = async (expectedViewportWidth: number) => {
      const box = await plusBtn.boundingBox()
      expect(box).not.toBeNull()
      const centreX = box!.x + box!.width / 2
      expect(Math.abs(centreX - expectedViewportWidth / 2)).toBeLessThanOrEqual(1.5)
    }

    // 390x844 default phone viewport: '+' centred and Search/Menu labels visible
    await assertPlusCentred(390)
    await expect(page.locator("[data-mobile-centre-island]")).toHaveAttribute(
      "data-compact",
      "false",
    )

    // Create two notes via '+' sheet so 2+ tabs are open -> tab strip and tabs bubble appear
    for (let i = 0; i < 2; i++) {
      await plusBtn.tap()
      const dialog = page.getByRole("dialog")
      await expect(dialog).toBeVisible()
      await dialog.getByRole("button", { name: "Новая заметка" }).tap()
      await expect(dialog).toHaveCount(0)
    }

    await expect(page.locator("[data-mobile-tab-strip]")).toBeVisible()
    await expect(page.locator("[data-mobile-tabs-bubble]")).toBeVisible()
    await assertPlusCentred(390)

    // Title island expands to scrollable breadcrumbs and collapses cleanly
    const expandTrigger = page.locator("[data-mobile-action='expand-path']")
    await expect(expandTrigger).toBeVisible()
    await expandTrigger.tap()
    await expect(page.locator("[data-mobile-path-bar]")).toBeVisible()
    await page.locator("[data-mobile-action='collapse-path']").tap()
    await expect(page.locator("[data-mobile-path-bar]")).toHaveCount(0)

    // Narrow 360x800 phone viewport: labels drop when tabs bubble is shown, '+' stays centred
    await page.setViewportSize({ width: 360, height: 800 })
    await expect(page.locator("[data-mobile-bottom-islands]")).toHaveAttribute(
      "data-narrow",
      "true",
    )
    await expect(page.locator("[data-mobile-centre-island]")).toHaveAttribute(
      "data-compact",
      "true",
    )
    await assertPlusCentred(360)
  })
})

test("the active touch editor owns undo and redo across tab switches", async ({ page }) => {
  await seedVault(page, NOTES)
  const create = async () => {
    await page.locator("[data-mobile-action='create']").tap()
    await page.getByRole("dialog").getByRole("button", { name: "Новая заметка" }).tap()
  }
  await create()
  const editor = page.locator(".ProseMirror[contenteditable=true]:visible")
  await expect(editor).toHaveCount(1)
  await expect(page.locator(".amby-block-handles")).toHaveCount(0)
  await editor.tap()
  await page.keyboard.type("Ink")
  await expect(editor).toContainText("Ink")
  const undo = page.locator("[data-mobile-action='undo']")
  await undo.tap()
  await expect(editor).not.toContainText("Ink")
  await page.locator("[data-mobile-action='redo']").tap()
  await expect(editor).toContainText("Ink")
  await create()
  await expect(editor).not.toContainText("Ink")
  await expect(undo).toHaveCount(0)
})

test("search opens a note and its menu switches between Live and Source", async ({ page }) => {
  await seedVault(page, NOTES)
  const button = (action: string) => page.locator(`[data-mobile-action="${action}"]`)
  const dialog = page.getByRole("dialog")
  await button("search").tap()
  const search = page.locator("[data-mobile-search]")
  await expect(search).toBeVisible()
  await search.getByRole("searchbox").fill("Checklist")
  await search
    .getByRole("button", { name: /Checklist/ })
    .first()
    .tap()
  await expect(search).toHaveCount(0)
  await expect(page.locator(".ProseMirror:visible")).toContainText("Second note.")
  await button("menu").tap()
  await dialog.locator('[data-note-action="view-source"]').tap()
  await expect(page.locator(".cm-content:visible")).toContainText("Second note.")
  await button("menu").tap()
  await dialog.locator('[data-note-action="view-live"]').tap()
  await expect(page.locator(".ProseMirror:visible")).toContainText("Second note.")
})

test("files panel opens from the menu, switches sections and closes on note selection", async ({
  page,
}) => {
  await seedVault(page, NOTES)
  await page.locator('[data-mobile-action="menu"]').tap()
  await page.locator('[data-open-side="left"]').tap()
  const panel = page.locator('[data-mobile-panel="left"]')
  await panel.locator("[data-panel-switch]").tap()
  await panel.locator('[data-section="archive"]').tap()
  await expect(panel.locator('[data-current-section="archive"]')).toBeVisible()
  await panel.locator("[data-panel-switch]").tap()
  await panel.locator('[data-section="files"]').tap()
  const row = panel.locator(".amby-tree-row").filter({ hasText: "Checklist" }).first()
  await expect(row).toBeVisible()
  expect((await row.boundingBox())?.height).toBeGreaterThanOrEqual(44)
  await row.tap()
  await expect(panel).toHaveCount(0)
  await expect(page.locator(".ProseMirror:visible")).toContainText("Second note.")
})

test("a section moved from the left panel is available on a leftward swipe", async ({ page }) => {
  await seedVault(page, NOTES)
  const content = page.locator(".amby-mobile-content")
  const swipe = async (x: number, end: number) => {
    await content.evaluate(
      (main, [x, end]) => {
        for (const [type, clientX] of [
          ["touchstart", x],
          ["touchend", end],
        ] as const) {
          const event = new Event(type, { bubbles: true })
          const touches = [{ identifier: 1, clientX, clientY: 180 }]
          Object.assign(event, {
            touches: type === "touchstart" ? touches : [],
            changedTouches: touches,
          })
          main.dispatchEvent(event)
        }
      },
      [x, end],
    )
  }
  await swipe(5, 120)
  await expect(page.locator("[data-mobile-panel]")).toHaveCount(0)
  await swipe(100, 230)
  const left = page.locator('[data-mobile-panel="left"]')
  await left.locator("[data-panel-switch]").tap()
  await left.locator('[data-section="archive"]').dispatchEvent("contextmenu")
  await expect(left.locator('[data-section="archive"]')).toHaveCount(1)
  await page.locator('[data-move-section="archive"]').tap()
  await expect(left.locator('[data-section="archive"]')).toHaveCount(0)
  await left.locator("[data-panel-switch]").tap()
  await page.keyboard.press("Escape")
  await expect(left).toHaveCount(0)
  await swipe(240, 110)
  await expect(
    page.locator('[data-mobile-panel="right"] [data-current-section="archive"]'),
  ).toBeVisible()
})

test("the drawer follows the finger before release, cancels and can be pulled closed", async ({
  page,
}) => {
  await seedVault(page, NOTES)
  const main = page.locator(".amby-mobile-content")
  const drawer = page.locator('[data-mobile-panel="left"]')
  const touch = async (type: string, x: number, closing = false) => {
    await (closing ? drawer : main).evaluate(
      (target, { type, x }) => {
        const event = new Event(type, { bubbles: true })
        const points = [{ identifier: 2, clientX: x, clientY: 280 }]
        Object.assign(event, { touches: type === "touchend" ? [] : points, changedTouches: points })
        target.dispatchEvent(event)
      },
      { type, x },
    )
  }
  const visibleWidth = () => drawer.evaluate((el) => Math.round(el.getBoundingClientRect().right))
  await touch("touchstart", 65)
  await touch("touchmove", 105)
  await expect.poll(visibleWidth).toBe(40)
  await touch("touchmove", 185)
  await expect.poll(visibleWidth).toBe(120)
  await touch("touchcancel", 185)
  await expect(drawer).toHaveCount(0)
  await touch("touchstart", 65)
  await touch("touchmove", 240)
  await touch("touchend", 240)
  await expect.poll(visibleWidth).toBe(320)
  await touch("touchstart", 245, true)
  await touch("touchmove", 80, true)
  await expect.poll(visibleWidth).toBe(155)
  await touch("touchend", 80, true)
  await expect(drawer).toHaveCount(0)
})

test("the native workspace menu opens management above the drawer", async ({ page }) => {
  await seedVault(page, NOTES)
  await page.setViewportSize({ width: 320, height: 640 })
  await expect(page.locator("[data-mobile-cloud]")).toHaveCount(1)
  await page.locator('[data-mobile-action="menu"]').tap()
  await page.locator('[data-open-side="left"]').tap()
  await page.locator("[data-mobile-vault]").selectOption({ value: "" })
  await expect(page.locator("[data-mobile-panel]")).toHaveCount(0)
  await expect(page.locator('[data-slot="dialog-content"]')).toBeVisible()
  expect(
    await page
      .locator('[data-slot="dialog-content"]')
      .evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBe(0)
  await expect(page.locator('[data-slot="dialog-content"]')).toContainText("Управление хранилищем")
})

test("open tabs fit at 320px and the sheet can be dragged down", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  const long = "Long title ".repeat(9).trim()
  await seedVault(page, { [long]: "Hello" })
  await page.locator('[data-mobile-action="menu"]').tap()
  await page.locator('[data-open-side="left"]').tap()
  await page.locator(".amby-tree-row").filter({ hasText: "Long title" }).first().tap()
  await page.locator('[data-mobile-action="create"]').tap()
  await page.getByRole("dialog").getByRole("button", { name: "Новая заметка" }).tap()
  await page.locator('[data-mobile-action="open-tabs"]').tap()
  const rows = page.locator(".amby-mobile-sheet-tab-row")
  await expect(rows).toHaveCount(2)
  const sheet = page.locator(".amby-mobile-sheet")
  await expect(sheet).toBeVisible()
  expect(
    await sheet
      .locator(".amby-mobile-sheet-body")
      .evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBe(0)
  for (const close of await rows.locator("button:last-child").all()) {
    const rect = await close.boundingBox()
    expect(rect!.x + rect!.width).toBeLessThanOrEqual(320)
  }
  const header = sheet.locator(".amby-mobile-sheet-header")
  const drag = (type: string, clientY: number) =>
    header.evaluate(
      (target, { type, clientY }) => {
        const event = new Event(type, { bubbles: true, cancelable: true })
        const points = [{ identifier: 1, clientX: 80, clientY }]
        Object.assign(event, { touches: type === "touchend" ? [] : points, changedTouches: points })
        target.dispatchEvent(event)
      },
      { type, clientY },
    )
  await expect
    .poll(() => sheet.evaluate((el) => Math.round(el.getBoundingClientRect().bottom)))
    .toBe(640)
  await drag("touchstart", 350)
  await drag("touchmove", 420)
  await expect
    .poll(() => sheet.evaluate((el) => Math.round(el.getBoundingClientRect().bottom)))
    .toBe(710)
  await drag("touchmove", 510)
  await drag("touchend", 510)
  await expect(sheet).toHaveCount(0)
  await page.locator('[data-mobile-action="open-tabs"]').tap()
  await rows.first().locator("button:last-child").tap()
  await expect(sheet).toHaveCount(0)
})

test("the phone starts on its own files screen with no desktop shortcut hints", async ({
  page,
}) => {
  await seedVault(page, NOTES)
  const shell = page.locator("[data-mobile-shell]")
  const start = page.locator("[data-mobile-start]")
  await expect(start).toBeVisible()
  await expect(start.getByRole("button", { name: /Offline checklist|Checklist/ })).toBeVisible()
  await expect(shell).not.toContainText("Ctrl")
  await expect(shell).not.toContainText("⏎")
  await expect(shell.locator("kbd")).toHaveCount(0)
  await expect(shell.getByText(/sketch|database|Go to file/i)).toHaveCount(0)
  await start.getByRole("button", { name: "Checklist" }).tap()
  await expect(page.locator(".ProseMirror:visible")).toContainText("Second note.")
})

test("Search opens the full-screen search, not the desktop quick switcher", async ({ page }) => {
  await seedVault(page, NOTES)
  await page.locator('[data-mobile-action="search"]').tap()
  const search = page.locator("[data-mobile-search]")
  await expect(search).toBeVisible()
  await expect(page.getByRole("dialog")).toHaveCount(0)
  await expect(search).not.toContainText("esc")
  await expect(search).not.toContainText("⏎")
  await expect(search.getByRole("searchbox")).toBeFocused()
  await search.getByRole("button", { name: /Закрыть|Close/ }).tap()
  await expect(search).toHaveCount(0)
})

test("a sketch opens the desktop-only card on the phone", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      "amby:vmeta:workspace.json",
      JSON.stringify({
        profile: { id: "custom", catalogRevision: "2026-11-21" },
        enabledModules: ["amby.excalidraw"],
        layout: { activePresetId: "custom-sketch" },
        customPresets: [
          {
            id: "custom-sketch",
            name: "Sketch",
            activeModules: ["excalidraw"],
            layout: [],
            activeBySide: { left: "files", right: null },
          },
        ],
      }),
    )
  })
  const source =
    "---\nexcalidraw-plugin: parsed\n---\n\n## Drawing\n```json\n" +
    JSON.stringify({ type: "excalidraw", version: 2, elements: [], appState: {}, files: {} }) +
    "\n```\n"
  await seedVault(page, { ...NOTES, "Board.excalidraw": source })
  // The index tags the wrapper as a sketch; the seeded vault only knows plain files.
  await page.evaluate(() => {
    const tree = JSON.parse(localStorage.getItem("amby:tree") ?? "[]") as Array<{
      name: string
      type: string
    }>
    for (const item of tree) if (item.name === "Board.excalidraw") item.type = "sketch"
    localStorage.setItem("amby:tree", JSON.stringify(tree))
  })
  await page.reload()
  await page.locator('[data-mobile-action="search"]').tap()
  const search = page.locator("[data-mobile-search]")
  await search.getByRole("searchbox").fill("Board")
  await search.getByRole("button", { name: /Board/ }).first().tap()
  await expect(page.locator("[data-mobile-desktop-only]")).toBeVisible()
  await expect(page.locator(".amby-sketch-editor")).toHaveCount(0)
})
