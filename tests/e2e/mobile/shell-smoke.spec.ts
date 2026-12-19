import { expect } from "@playwright/test"
import { seedVault, test } from "../support"

const NOTES = {
  Plan: "# Release plan\n\nFirst paragraph for mobile shell smoke test.\n",
  Checklist: "# Offline checklist\n\nSecond note.\n",
}

test.describe("mobile shell islands", () => {
  test("renders header and one bottom island with six buttons and '+' fourth, inside the island at 390px and 360px", async ({
    page,
  }) => {
    await seedVault(page, NOTES)

    const shell = page.locator("[data-mobile-shell]")
    await expect(shell).toBeVisible()
    await expect(page.locator("[data-mobile-header-islands]")).toBeVisible()
    await expect(page.locator("[data-mobile-title-island]")).toBeVisible()
    await expect(page.locator("[data-mobile-notif-island]")).toBeVisible()
    await expect(page.locator("[data-mobile-bottom-islands]")).toBeVisible()

    const island = page.locator("[data-mobile-unified-island]")
    await expect(island).toBeVisible()
    const plusBtn = island.locator("[data-mobile-action='create']")
    await expect(plusBtn).toBeVisible()

    const assertIslandLayout = async (viewportWidth: number) => {
      // Prototype order: undo, redo, search, '+', tabs, menu.
      const actions = await island
        .locator("[data-mobile-action]")
        .evaluateAll((els) => els.map((el) => el.getAttribute("data-mobile-action")))
      expect(actions).toEqual(["undo", "redo", "search", "create", "tabs", "menu"])
      const box = await island.boundingBox()
      expect(box).not.toBeNull()
      // The island itself is centred on the screen and fits it.
      expect(Math.abs(box!.x + box!.width / 2 - viewportWidth / 2)).toBeLessThanOrEqual(1.5)
      expect(box!.x).toBeGreaterThanOrEqual(0)
      expect(box!.x + box!.width).toBeLessThanOrEqual(viewportWidth)
      // Every button stays inside it, in strictly increasing order along x, '+' fourth.
      const xs: number[] = []
      for (const action of actions) {
        const button = await island.locator(`[data-mobile-action='${action}']`).boundingBox()
        expect(button).not.toBeNull()
        expect(button!.x).toBeGreaterThanOrEqual(box!.x - 0.5)
        expect(button!.x + button!.width).toBeLessThanOrEqual(box!.x + box!.width + 0.5)
        xs.push(button!.x)
      }
      expect([...xs].sort((l, r) => l - r)).toEqual(xs)
      const plus = await plusBtn.boundingBox()
      expect(plus!.x).toBe(xs[3])
    }

    // 390x844 default phone viewport
    await assertIslandLayout(390)

    // Create two notes via '+' sheet so 2+ tabs are open -> tab strip appears, the tabs button counts
    for (let i = 0; i < 2; i++) {
      await plusBtn.tap()
      const dialog = page.getByRole("dialog")
      await expect(dialog).toBeVisible()
      await dialog.getByRole("button", { name: "Новая заметка" }).tap()
      await expect(dialog).toHaveCount(0)
    }

    await expect(page.locator("[data-mobile-tab-strip]")).toBeVisible()
    await expect(island.locator("[data-mobile-action='tabs']")).toHaveText("2")
    await assertIslandLayout(390)

    // Title island expands to scrollable breadcrumbs and collapses cleanly
    const expandTrigger = page.locator("[data-mobile-action='expand-path']")
    await expect(expandTrigger).toBeVisible()
    await expandTrigger.tap()
    await expect(page.locator("[data-mobile-path-bar]")).toBeVisible()
    await page.locator("[data-mobile-action='collapse-path']").tap()
    await expect(page.locator("[data-mobile-path-bar]")).toHaveCount(0)

    // Narrow 360x800 phone viewport: same six buttons, island still centred and inside the screen
    await page.setViewportSize({ width: 360, height: 800 })
    await assertIslandLayout(360)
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
  const redo = page.locator("[data-mobile-action='redo']")
  await expect(undo).toBeEnabled()
  await undo.tap()
  await expect(editor).not.toContainText("Ink")
  await expect(redo).toBeEnabled()
  await redo.tap()
  await expect(editor).toContainText("Ink")
  await create()
  await expect(editor).not.toContainText("Ink")
  // Undo and redo stay in the island but are dimmed and disabled when the new editor has no history.
  await expect(undo).toHaveCount(1)
  await expect(undo).toBeDisabled()
  await expect(redo).toBeDisabled()
})

// The phone has no Source mode by the owner's decision: the note menu offers only the reading switch.
test("search opens a note and its menu switches reading mode, without Source", async ({ page }) => {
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
  const editor = page.locator(".ProseMirror:visible")
  await button("menu").tap()
  await expect(dialog.locator('[data-note-action="view-source"]')).toHaveCount(0)
  await dialog.locator('[data-note-action="view-read"]').tap()
  await expect(editor).toHaveAttribute("contenteditable", "false")
  await expect(editor).toContainText("Second note.")
  await expect(page.locator(".cm-content:visible")).toHaveCount(0)
  await button("menu").tap()
  await dialog.locator('[data-note-action="view-live"]').tap()
  await expect(editor).toHaveAttribute("contenteditable", "true")
  await expect(editor).toContainText("Second note.")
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
  // The vault trigger is a button that closes the drawer and opens the custom vaults sheet.
  await page.locator("[data-mobile-vault]").tap()
  await expect(page.locator("[data-mobile-panel]")).toHaveCount(0)
  await page.locator('[data-mobile-action="manage-vaults"]').tap()
  await expect(page.locator('[data-slot="dialog-content"]')).toBeVisible()
  expect(
    await page
      .locator('[data-slot="dialog-content"]')
      .evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBe(0)
  await expect(page.locator('[data-slot="dialog-content"]')).toContainText("Управление хранилищем")
})

test("open tabs fit at 320px in the tab grid and its controls work", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  const long = "Long title ".repeat(9).trim()
  await seedVault(page, { [long]: "Hello" })
  await page.locator('[data-mobile-action="menu"]').tap()
  await page.locator('[data-open-side="left"]').tap()
  await page.locator(".amby-tree-row").filter({ hasText: "Long title" }).first().tap()
  await page.locator('[data-mobile-action="create"]').tap()
  await page.getByRole("dialog").getByRole("button", { name: "Новая заметка" }).tap()
  await page.locator('[data-mobile-action="tabs"]').tap()
  const overview = page.locator("[data-mobile-tabs-overview]")
  await expect(overview).toBeVisible()
  const cards = overview.locator("[data-mobile-tab-card]")
  await expect(cards).toHaveCount(2)
  expect(
    await overview
      .locator(".amby-mobile-tgrid-scroll")
      .evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBe(0)
  for (const close of await overview.locator("[data-mobile-action='tgrid-close']").all()) {
    const rect = await close.boundingBox()
    expect(rect!.x).toBeGreaterThanOrEqual(0)
    expect(rect!.x + rect!.width).toBeLessThanOrEqual(320)
  }
  // The bottom bar (new tab, count menu, Done) stays inside the screen.
  for (const action of ["tgrid-new-tab", "tgrid-menu", "tgrid-done"]) {
    const rect = await overview.locator(`[data-mobile-action='${action}']`).boundingBox()
    expect(rect!.x).toBeGreaterThanOrEqual(0)
    expect(rect!.x + rect!.width).toBeLessThanOrEqual(320)
    expect(rect!.y + rect!.height).toBeLessThanOrEqual(640)
  }
  await overview.locator("[data-mobile-action='tgrid-menu']").tap()
  const menu = overview.getByRole("dialog")
  await expect(menu).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(menu).toHaveCount(0)
  await expect(overview).toBeVisible()
  // Done leaves the grid, and the tabs button reopens it.
  await overview.locator("[data-mobile-action='tgrid-done']").tap()
  await expect(overview).toHaveCount(0)
  await page.locator('[data-mobile-action="tabs"]').tap()
  await expect(cards).toHaveCount(2)
  await cards.first().locator("[data-mobile-action='tgrid-close']").tap()
  await expect(cards).toHaveCount(1)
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
