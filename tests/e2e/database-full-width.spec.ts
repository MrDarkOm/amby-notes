import { expect, type Locator, type Page } from "@playwright/test"
import { localeResources } from "../../src/locales/resources"
import { test } from "./support"
import {
  HIDDEN_PROPERTY_ID,
  IGNORED_COMMANDS,
  LONG_TITLE,
  OTHER_PROPERTY_ID,
  ROW_COUNT,
  openWideDatabase,
} from "./database-desktop-mock"

const t = localeResources.ru.translation
const dbLabels = t.databaseWorkspace

type ContentWidth = "normal" | "full"
type LayoutTitle = "Board" | "Gallery" | "Gallery lanes" | "Chart" | "List"

/** Nothing the app asked the shell for may be missing from the mock. */
async function expectNoUnmockedCommands(page: Page) {
  const unmocked = await page.evaluate(() => window.__ambyUnmocked)
  expect(unmocked.filter((cmd) => !IGNORED_COMMANDS.includes(cmd))).toEqual([])
}

/** The toggle's name says which state the sidebar is in; wait for the name to flip. */
async function setSidebar(page: Page, open: boolean) {
  const close = page.getByRole("button", { name: t.tabs.closeLeftSidebar }).first()
  const show = page.getByRole("button", { name: t.tabs.openLeftSidebar }).first()
  const [now, wanted] = open ? [show, close] : [close, show]
  if (!(await now.isVisible())) return
  await now.click()
  await expect(wanted).toBeVisible()
  // The panel slides: wait until its width stopped changing before anything is measured.
  await page.waitForFunction(
    () =>
      new Promise<boolean>((resolve) => {
        const width = () =>
          document.querySelector("main, [data-slot=app-main]")?.getBoundingClientRect().width
        const first = width()
        setTimeout(() => resolve(first === width()), 250)
      }),
  )
}

async function selectView(page: Page, title: LayoutTitle) {
  const tab = page.getByRole("button", { name: title, exact: true })
  if (await tab.first().isVisible()) {
    await tab.first().click()
  } else {
    await page
      .locator('button[aria-haspopup="menu"]')
      .filter({ hasText: /^(Table|Board|Gallery|Gallery lanes|Chart|List)$/ })
      .first()
      .click()
    await page.locator('[role^="menuitem"]').filter({ hasText: title }).first().click()
  }
}

/**
 * Scrolls every scrolling ancestor of `target` to its end, then lists what still cuts the
 * element off: an ancestor that clips (overflow other than visible) whose box does not
 * contain it, or the window. An empty list means a person can bring all of it into view.
 */
function clippedBy(target: Locator): Promise<string[]> {
  return target.evaluate((el) => {
    const problems: string[] = []
    for (let node = el.parentElement; node; node = node.parentElement) {
      const style = getComputedStyle(node)
      const page = node === document.body || node === document.documentElement
      if (
        !page &&
        (/(auto|scroll)/.test(style.overflowX) || /(auto|scroll)/.test(style.overflowY))
      ) {
        node.scrollLeft = node.scrollWidth
        node.scrollTop = node.scrollHeight
      }
    }
    const box = el.getBoundingClientRect()
    const tolerance = 1.5
    const round = Math.round
    let scrolledX = false
    let scrolledY = false
    for (let node = el.parentElement; node; node = node.parentElement) {
      const style = getComputedStyle(node)
      const isScrollX = /(auto|scroll)/.test(style.overflowX)
      const isScrollY = /(auto|scroll)/.test(style.overflowY)
      if (isScrollX && node.scrollLeft > 0) scrolledX = true
      if (isScrollY && node.scrollTop > 0) scrolledY = true
      const clipsX = style.overflowX !== "visible"
      const clipsY = style.overflowY !== "visible"
      if (!clipsX && !clipsY) continue
      const outer = node.getBoundingClientRect()
      // Scrollbars take room from the content box.
      const right = outer.left + (node.clientWidth || outer.width)
      const bottom = outer.top + (node.clientHeight || outer.height)
      const name = `${node.tagName.toLowerCase()}.${String(node.className).split(" ").slice(0, 3).join(".")}`
      // Only forgive an off-left edge when a scroller at or inside this ancestor actually scrolled
      // the start away (a non-scrolling overflow:hidden clip must still fail).
      const scrolledLeftAllowed = (isScrollX || scrolledX) && box.width > right - outer.left
      if (
        clipsX &&
        (box.right > right + tolerance ||
          (!scrolledLeftAllowed && box.left < outer.left - tolerance))
      )
        problems.push(
          `${name}: x ${round(box.left)}..${round(box.right)} outside ${round(outer.left)}..${round(right)}`,
        )
      // Same vertically: only forgive an off-top edge when a scroller actually scrolled down.
      const scrolledTopAllowed = (isScrollY || scrolledY) && box.height > bottom - outer.top
      if (
        clipsY &&
        (box.bottom > bottom + tolerance ||
          (!scrolledTopAllowed && box.top < outer.top - tolerance))
      )
        problems.push(
          `${name}: y ${round(box.top)}..${round(box.bottom)} outside ${round(outer.top)}..${round(bottom)}`,
        )
    }
    if (box.right > window.innerWidth + tolerance || box.bottom > window.innerHeight + tolerance)
      problems.push(
        `window: ${round(box.right)}x${round(box.bottom)} beyond ${window.innerWidth}x${window.innerHeight}`,
      )
    return problems
  })
}

/** The control is inside the grid's visible box and nothing else lies on top of it. */
async function expectReachable(grid: Locator, control: Locator, what: string) {
  await expect(control, what).toBeVisible()
  const gridHandle = await grid.elementHandle()
  const verdict = await control.evaluate((el, gridEl) => {
    const box = el.getBoundingClientRect()
    const outer = gridEl.getBoundingClientRect()
    const right = outer.left + gridEl.clientWidth
    const bottom = outer.top + gridEl.clientHeight
    const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
    return {
      inside:
        box.left >= outer.left - 1 &&
        box.right <= right + 1 &&
        box.top >= outer.top - 1 &&
        box.bottom <= bottom + 1,
      onTop: Boolean(top && (el === top || el.contains(top))),
      box: [box.left, box.right, right].map(Math.round),
    }
  }, gridHandle)
  expect(verdict, `${what} is inside the grid box and not covered`).toMatchObject({
    inside: true,
    onTop: true,
  })
}

const SIZES = [1440, 1024, 800, 640] as const
const WIDTHS: readonly ContentWidth[] = ["normal", "full"]

test.describe("Table: the last column and both header controls are reachable", () => {
  for (const width of SIZES) {
    for (const contentWidth of WIDTHS) {
      test(`${width}px, ${contentWidth} width, sidebar open and closed`, async ({ page }) => {
        await openWideDatabase(page, { width, contentWidth })
        const grid = page.getByRole("grid")
        await expect(grid).toBeVisible()
        await expect(grid.locator("[data-reorder-id]").first()).toBeVisible()
        for (const sidebarOpen of [true, false]) {
          await setSidebar(page, sidebarOpen)
          await grid.evaluate((el) => {
            el.scrollLeft = el.scrollWidth
          })
          await expect
            .poll(() => grid.evaluate((el) => el.scrollLeft + el.clientWidth >= el.scrollWidth - 1))
            .toBe(true)
          // Scrolled to the end: the last column, its first cell and both controls are in the box.
          const add = grid.getByRole("button", { name: dbLabels.addProperty }).first()
          await expectReachable(
            grid,
            grid.getByRole("columnheader", { name: "Tail column" }),
            `last column header (sidebar ${sidebarOpen})`,
          )
          await expectReachable(grid, add, "add property")
          await expectReachable(
            grid,
            grid.getByRole("button", { name: dbLabels.propertyVisibility }),
            "property visibility",
          )
          await expectReachable(
            grid,
            grid.locator('[data-cell-key="row-001:tail_notes"]'),
            "last cell",
          )
          expect(await clippedBy(add)).toEqual([])
          await grid.evaluate((el) => {
            el.scrollLeft = 0
            el.scrollTop = 0
          })
          await expect(grid.getByRole("columnheader").first()).toBeVisible()
        }
        await expectNoUnmockedCommands(page)
      })
    }
  }
})

const LAYOUT_MARK: Record<LayoutTitle, (page: Page) => Locator> = {
  Board: (page) => page.locator("[data-board-lane-key]"),
  Gallery: (page) => page.locator("[data-index]"),
  "Gallery lanes": (page) => page.locator('section[aria-label="To do"]'),
  Chart: (page) => page.locator("span.font-mono"),
  List: (page) => page.locator('[role="list"] [data-reorder-id]'),
}
/** The last thing the layout draws: a lane, a card, a bar, a row. */
const LAST_ITEM: Record<LayoutTitle, (page: Page) => Locator> = {
  Board: (page) => page.locator("[data-board-lane-key]").last().locator(".."),
  Gallery: (page) => page.locator("[data-index]").last(),
  "Gallery lanes": (page) => page.locator('section[aria-label="Done"]'),
  Chart: (page) => page.locator("span.font-mono").last().locator(".."),
  List: (page) => page.locator('[role="list"] [data-reorder-id]').last(),
}

test.describe("Board, Gallery, Gallery lanes, Chart and List: nothing is cut off without a way to scroll to it", () => {
  for (const width of [800, 640] as const) {
    for (const contentWidth of WIDTHS) {
      test(`${width}px, ${contentWidth} width, sidebar open and closed`, async ({ page }) => {
        await openWideDatabase(page, { width, contentWidth })
        await expect(page.getByRole("grid")).toBeVisible()
        for (const title of ["Board", "Gallery", "Gallery lanes", "Chart", "List"] as const) {
          await selectView(page, title)
          await expect(LAYOUT_MARK[title](page).first()).toBeVisible()
          if (title === "Board") {
            const todo = page.locator('[data-board-lane-key="todo"]').locator("..")
            const doing = page.locator('[data-board-lane-key="doing"]').locator("..")
            await expect(todo).toContainText("Record 004")
            await expect(todo).not.toContainText("Record 002")
            await expect(doing).toContainText("Record 002")
            await expect(doing).not.toContainText("Record 004")
          }
          if (title === "Gallery") {
            await expect(
              page.locator('[data-gallery-cover] img[src^="data:image/svg+xml"]').first(),
            ).toBeVisible()
          }
          for (const sidebarOpen of [true, false]) {
            await setSidebar(page, sidebarOpen)
            await expect
              .poll(() => clippedBy(LAST_ITEM[title](page)), {
                message: `${title}, sidebar ${sidebarOpen ? "open" : "closed"}`,
              })
              .toEqual([])
          }
        }
        await expectNoUnmockedCommands(page)
      })
    }
  }

  for (const width of [800, 640] as const) {
    test(`List keeps truncating a long title and its rows span the scroll width at ${width}px`, async ({
      page,
    }) => {
      await openWideDatabase(page, { width, contentWidth: "full" })
      await expect(page.getByRole("grid")).toBeVisible()
      await selectView(page, "List")
      const list = page.locator('[role="list"]')
      await expect(list.getByText(LONG_TITLE, { exact: true })).toBeVisible()
      for (const sidebarOpen of [true, false]) {
        await setSidebar(page, sidebarOpen)
        const m = await list.evaluate((listEl, longTitle) => {
          const scroller = listEl.parentElement as HTMLElement
          const title = [...listEl.querySelectorAll("span.truncate")].find(
            (s) => s.textContent === longTitle,
          ) as HTMLElement
          const rows = [...listEl.querySelectorAll<HTMLElement>("[data-reorder-id]")]
          scroller.scrollLeft = scroller.scrollWidth
          const padRight = parseFloat(getComputedStyle(scroller).paddingRight)
          return {
            scrollerClient: scroller.clientWidth,
            scrollerScroll: scroller.scrollWidth,
            titleWidth: title.getBoundingClientRect().width,
            truncated: title.scrollWidth > title.clientWidth,
            rowWidths: rows.map((r) => Math.round(r.getBoundingClientRect().width)),
            lastRowRight: Math.max(...rows.map((r) => r.getBoundingClientRect().right)),
            scrollEnd: scroller.getBoundingClientRect().left + scroller.clientWidth - padRight,
            crushedCells: [
              ...listEl.querySelectorAll<HTMLElement>('[data-reorder-id="row-001"] > span[title]'),
            ]
              .filter((cell) => {
                // Cells wider than the 14rem (224px) cap are intentionally clamped.
                const maxCap = 224
                return cell.clientWidth < Math.min(cell.scrollWidth, maxCap) - 2
              })
              .map((cell) => ({
                title: cell.getAttribute("title"),
                client: Math.round(cell.clientWidth),
                scroll: Math.round(cell.scrollWidth),
              })),
          }
        }, LONG_TITLE)
        // The long title is cut with an ellipsis; it never widens the list to its own length.
        expect(m.truncated, `title truncated (sidebar ${sidebarOpen})`).toBe(true)
        expect(m.titleWidth).toBeLessThan(m.scrollerClient)
        expect(m.titleWidth).toBeGreaterThanOrEqual(100)
        // Property cells keep their natural width instead of collapsing to single letters.
        expect(m.crushedCells, `readable property cells (sidebar ${sidebarOpen})`).toEqual([])
        // Rows (and so their hover background) cover the whole grid, also when columns overflow.
        expect(new Set(m.rowWidths).size, "all rows are equally wide").toBe(1)
        expect(Math.abs(m.lastRowRight - m.scrollEnd)).toBeLessThanOrEqual(2)
      }
      await expectNoUnmockedCommands(page)
    })
  }
})

test.describe("Hidden fields", () => {
  test("a field hidden in the view is neither asked for nor drawn, and the peek shows its value", async ({
    page,
  }) => {
    await openWideDatabase(page, { width: 1440, contentWidth: "full" })
    const grid = page.getByRole("grid")
    await expect(grid.locator("[data-reorder-id]").first()).toBeVisible()
    await expect(grid.getByRole("columnheader", { name: "Hidden secret" })).toHaveCount(0)
    await expect(grid.getByRole("columnheader", { name: "Tail column" })).toHaveCount(1)
    await expect(grid.getByText("Secret value 1", { exact: true })).toHaveCount(0)
    const first = await page.evaluate(() => window.__ambyQueryLog[0])
    expect(first.propertyIds).not.toBeNull()
    expect(first.propertyIds).not.toContain(HIDDEN_PROPERTY_ID)
    expect(first.propertyIds).toContain(OTHER_PROPERTY_ID)

    const row = grid.locator('[data-reorder-id="row-002"]')
    await row.hover()
    await row.getByRole("button", { name: t.databaseTable.openSidePeek, exact: true }).click()
    // The side peek reads the whole record by its ID: the hidden value is there.
    await expect(page.getByText("Secret value 2", { exact: true })).toBeVisible()
    await expect(page.getByText("Tail cell 2", { exact: true }).first()).toBeVisible()
    // On desktop workspace, onLoadRowDocument skips FullRowProperties and reads via
    // get_database_note_context (see followup.md for the summary.rs inverse-links gap).
    await expect
      .poll(() => page.evaluate(() => window.__ambyNoteContextLog.includes("row-002")))
      .toBe(true)
    await expectNoUnmockedCommands(page)
  })

  test("page two has every row once, in order, after a field is hidden and another shown", async ({
    page,
  }) => {
    await openWideDatabase(page, { width: 1024, contentWidth: "full" })
    const grid = page.getByRole("grid")
    await expect(grid.locator("[data-reorder-id]").first()).toBeVisible()
    const before = await page.evaluate(() => window.__ambyQueryLog.length)

    await grid.getByRole("button", { name: dbLabels.propertyVisibility }).click()
    await page.getByRole("menuitem", { name: "Hidden secret" }).click()
    await page.getByRole("menuitem", { name: "Tail column" }).click()
    await page.keyboard.press("Escape")
    await expect(grid.getByRole("columnheader", { name: "Hidden secret" })).toBeVisible()
    await expect(grid.getByRole("columnheader", { name: "Tail column" })).toHaveCount(0)
    // The query restarted from page one with the new set of fields.
    await expect
      .poll(() =>
        page.evaluate(
          (from) =>
            window.__ambyQueryLog
              .slice(from)
              .some(
                (q) =>
                  q.cursor === null &&
                  !q.path &&
                  q.propertyIds?.includes("hidden_secret") &&
                  !q.propertyIds.includes("tail_notes"),
              ),
          before,
        ),
      )
      .toBe(true)

    // Scroll through the whole table, noting every rendered row with its position.
    const seen = new Map<number, string>()
    await expect
      .poll(
        async () => {
          const snapshot = await grid.evaluate((el) => {
            const rows = [...el.querySelectorAll<HTMLElement>('[role="row"][data-reorder-id]')].map(
              (r) => [Number(r.getAttribute("aria-rowindex")), r.dataset.reorderId ?? ""] as const,
            )
            el.scrollTop = Math.min(el.scrollTop + el.clientHeight * 0.7, el.scrollHeight)
            return { rows, end: el.scrollTop + el.clientHeight >= el.scrollHeight - 2 }
          })
          for (const [index, id] of snapshot.rows) seen.set(index, id)
          return snapshot.end && seen.size === ROW_COUNT
        },
        { timeout: 20_000 },
      )
      .toBe(true)
    // Row k (aria-rowindex k + 1; the header is row 1) must be record k: no gap, no repeat.
    const wrong = [...seen].filter(
      ([index, id]) => id !== `row-${String(index - 1).padStart(3, "0")}`,
    )
    expect(wrong).toEqual([])
    expect([...seen.keys()].sort((a, b) => a - b)).toEqual(
      Array.from({ length: ROW_COUNT }, (_, i) => i + 2),
    )
    // A client that restarts on a changed field never sends the old cursor.
    expect(await page.evaluate(() => window.__ambyStaleRefused)).toBe(0)
    await expectNoUnmockedCommands(page)
  })

  test("table restarts from page one cleanly when page two returns staleCursor", async ({
    page,
  }) => {
    await openWideDatabase(page, { width: 1024, contentWidth: "full" })
    const grid = page.getByRole("grid")
    await expect(grid.locator("[data-reorder-id]").first()).toBeVisible()
    const before = await page.evaluate(() => window.__ambyQueryLog.length)
    await page.evaluate(() => {
      window.__ambyForceNextStaleCursor = 1
    })

    // Trigger page two by scrolling near the bottom; the mock rejects the first cursor once.
    await expect
      .poll(
        async () => {
          await grid.evaluate((el) => {
            el.scrollTop = el.scrollHeight
          })
          return page.evaluate(() => window.__ambyStaleRefused)
        },
        { timeout: 15_000 },
      )
      .toBe(1)

    // After refusal, the query must restart from page one (cursor: null) and show no error.
    await expect
      .poll(() =>
        page.evaluate(
          (from) => window.__ambyQueryLog.slice(from).some((q) => q.cursor === null && !q.path),
          before,
        ),
      )
      .toBe(true)
    await expect(grid.locator("[data-reorder-id]").first()).toBeVisible()
    await expect(grid.getByRole("alert")).toHaveCount(0)
    await expectNoUnmockedCommands(page)
  })
})

test("table bottom row and floating toolbar remain reachable at 640px with sidebar open", async ({
  page,
}) => {
  await openWideDatabase(page, { width: 640, height: 800, contentWidth: "full" })
  const grid = page.getByRole("grid")
  await expect(grid.locator("[data-reorder-id]").first()).toBeVisible()
  await setSidebar(page, true)

  // Floating toolbar Lock and Settings buttons stay visible and clickable at the narrowest pane.
  const lockBtn = page.getByRole("button", { name: t.docEditor.viewMode }).first()
  // The dock has a button of the same name, so the toolbar is found first.
  const toolbar = page
    .locator(".pointer-events-auto:visible")
    .filter({ has: page.getByRole("button", { name: t.common.settings }) })
    .last()
  const settingsBtn = toolbar.getByRole("button", { name: t.common.settings })
  await expect(lockBtn).toBeVisible()
  await expect(settingsBtn).toBeVisible()
  for (const [label, btn] of [
    ["lock", lockBtn],
    ["settings", settingsBtn],
  ] as const) {
    const onTop = await btn.evaluate((el) => {
      const box = el.getBoundingClientRect()
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
      return (
        box.right <= window.innerWidth + 1 &&
        box.bottom <= window.innerHeight + 1 &&
        Boolean(hit && (el === hit || el.contains(hit)))
      )
    })
    expect(onTop, `${label} button reachable at 640px with sidebar open`).toBe(true)
  }

  // Scroll all the way down until row 120 loads, then confirm it clears the floating toolbar.
  await expect
    .poll(
      async () => {
        await grid.evaluate((el) => {
          el.scrollTop = el.scrollHeight
        })
        return grid.locator('[data-reorder-id="row-120"]').count()
      },
      { timeout: 15_000 },
    )
    .toBe(1)
  // Scroll all the way down and confirm row 120 clears the floating toolbar wrapping Settings.
  await grid.evaluate((el) => {
    el.scrollTop = el.scrollHeight
  })
  const toolbarBox = await toolbar.evaluate((el) => {
    const r = el.getBoundingClientRect()
    return { top: Math.round(r.top), height: Math.round(r.height) }
  })
  expect(toolbarBox.height).toBeGreaterThan(0)
  const rowBottom = await grid.locator('[data-reorder-id="row-120"]').evaluate((rowEl) => {
    return Math.round(rowEl.getBoundingClientRect().bottom)
  })
  expect(
    rowBottom,
    `row 120 bottom (${rowBottom}) must clear floating toolbar top (${toolbarBox.top})`,
  ).toBeLessThanOrEqual(toolbarBox.top + 1)
  await expectNoUnmockedCommands(page)
})

test("screenshots of the narrow layouts for a human look", async ({ page }) => {
  const shot = (name: string) => page.screenshot({ path: `target/agent/shots/${name}.png` })
  await openWideDatabase(page, { width: 640, height: 800, contentWidth: "full" })
  const grid = page.getByRole("grid")
  await expect(grid.locator("[data-reorder-id]").first()).toBeVisible()
  await setSidebar(page, true)
  await shot("table-640-open")
  await setSidebar(page, false)
  await grid.evaluate((el) => {
    el.scrollLeft = el.scrollWidth
  })
  await expect.poll(() => grid.evaluate((el) => el.scrollLeft > 0)).toBe(true)
  await shot("table-640-full-scrolled-right")
  for (const [title, name] of [
    ["Board", "board-640"],
    ["Gallery", "gallery-640"],
    ["Gallery lanes", "gallery-lanes-640"],
    ["Chart", "chart-640"],
    ["List", "list-640"],
  ] as const) {
    await selectView(page, title)
    await expect(LAYOUT_MARK[title](page).first()).toBeVisible()
    await shot(name)
  }
})

test("row titles are whole and a chart with many groups stays usable at 720px", async ({
  page,
}) => {
  await openWideDatabase(page, { width: 720, height: 800, contentWidth: "full" })
  const grid = page.getByRole("grid")
  await expect(grid.locator("[data-reorder-id]").first()).toBeVisible()
  await setSidebar(page, false)
  const shot = (name: string) => page.screenshot({ path: `target/agent/shots/${name}.png` })
  const theme = async (dark: boolean) => {
    await page.evaluate((on) => document.documentElement.classList.toggle("dark", on), dark)
    // Colours fade between themes; a screenshot mid-way shows neither.
    await page.waitForTimeout(400)
  }

  const title = grid.locator('[data-reorder-id="row-002"]').getByRole("button", {
    name: "Record 002",
    exact: true,
  })
  expect(await title.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
  await theme(false)
  await shot("d12-table-light")
  await theme(true)
  await shot("d12-table-dark")
  await theme(false)

  // Forty options and rows without a value; the groups past the requested limit are left out.
  await page.evaluate(() => {
    const shell = (
      window as unknown as {
        __TAURI_INTERNALS__: { invoke: (cmd: string, args?: unknown) => Promise<unknown> }
      }
    ).__TAURI_INTERNALS__
    const invoke = shell.invoke
    shell.invoke = async (cmd, args) => {
      if (cmd !== "aggregate_database") return invoke(cmd, args)
      const { limit } = (args as { request: { limit: number } }).request
      const all = Array.from({ length: 40 }, (_, index) => ({
        key: index === 0 ? "__empty__" : `o${index}`,
        label: index === 0 ? "" : `Option number ${index}`,
        count: 80 - index,
        value: null,
      }))
      return {
        databaseId: "db",
        groups: all.slice(0, limit),
        totalCount: all.reduce((sum, group) => sum + group.count, 0),
        warnings: [],
      }
    }
  })
  await selectView(page, "Chart")
  const emptyValue = page.getByText(localeResources.ru.translation.databaseBoard.empty, {
    exact: true,
  })
  await expect(emptyValue).toBeVisible()
  await theme(false)
  await shot("d12-chart-light")
  await theme(true)
  await shot("d12-chart-dark")
  const last = page.getByText("Option number 39", { exact: true })
  await expect(last).toBeAttached()
  expect(await clippedBy(last)).toEqual([])
  await shot("d12-chart-end-dark")
})

test("a database held by an unfinished recovery says so and offers no edit at 640px", async ({
  page,
}) => {
  await openWideDatabase(page, { width: 640, height: 800, heldByRecovery: true })
  const notice = page.getByTestId("database-recovery-hold")
  await expect(notice).toContainText(t.databaseWorkspace.recoveryHold.unfinished)
  await expect(
    notice.getByRole("button", { name: t.notices.app.recoveryBlockedDatabases.openArchive }),
  ).toBeVisible()
  await expect(page.getByRole("button", { name: t.databaseWorkspace.newPage })).toHaveCount(0)
  await expect(page.getByRole("button", { name: t.docEditor.editMode }).first()).toBeDisabled()
  // As narrow as the info panel, the button goes below the text instead of squeezing it.
  const [text, button] = await notice.evaluate((element) => {
    element.style.width = "258px"
    return [element.querySelector("span")!, element.querySelector("button")!].map((child) => {
      const { top, bottom, width } = child.getBoundingClientRect()
      return { top, bottom, width }
    })
  })
  expect(text.width).toBeGreaterThan(180)
  expect(button.top).toBeGreaterThanOrEqual(text.bottom)
  await expectNoUnmockedCommands(page)
})

for (const held of [true, false]) {
  test(`the page menu of a ${held ? "held" : "free"} database`, async ({ page }) => {
    await openWideDatabase(page, { heldByRecovery: held })
    if (held) await expect(page.getByTestId("database-recovery-hold")).toBeVisible()
    await page.getByRole("button", { name: t.docEditor.moreActions }).first().click()
    const menu = page.getByRole("menu")
    await expect(menu.getByRole("menuitem", { name: t.tree.openInNewTab })).toBeVisible()
    await expect(menu.getByRole("menuitem", { name: t.docEditor.copyPath })).toBeVisible()
    for (const name of [t.tree.rename, t.workspace.archive, t.docEditor.moveFile]) {
      await expect(menu.getByRole("menuitem", { name, exact: true })).toHaveCount(held ? 0 : 1)
    }
    await expectNoUnmockedCommands(page)
  })
}

test("compact database filters and sorts replace settings and return focus on Escape", async ({
  page,
}) => {
  await openWideDatabase(page, { width: 760, height: 800 })
  await expect(page.getByRole("grid").locator("[data-reorder-id]").first()).toBeVisible()
  await setSidebar(page, true)
  const settings = page
    .locator("[data-pane-id]")
    .getByRole("button", { name: dbLabels.settings, exact: true })
    .first()
  const panel = page.getByRole("complementary", { name: t.databaseSettings.title })
  for (const [label, title] of [
    [dbLabels.filter, t.databaseFilter.title],
    [dbLabels.sort, t.databaseSort.title],
  ] as const) {
    await settings.click()
    await panel.getByRole("button", { name: label }).click()
    const editor = page.getByRole("dialog", { name: title, exact: true })
    await expect(editor).toBeVisible()
    await expect(panel).toBeHidden()
    await page.keyboard.press("Escape")
    await expect(editor).toBeHidden()
    await expect(settings).toBeFocused()
  }
  await expectNoUnmockedCommands(page)
})

test("column rows and the side peek follow their handles and keep the released width", async ({
  page,
}) => {
  await openWideDatabase(page, { width: 1440, contentWidth: "full" })
  const grid = page.getByRole("grid")
  const row = grid.locator('[data-reorder-id="row-002"]')
  await expect(row).toBeVisible()
  async function resize(handle: Locator, targets: Locator[], dx: number) {
    await expect(handle).toBeVisible()
    const box = (await handle.boundingBox())!
    const start = (await targets[0].boundingBox())!.width
    const x = box.x + box.width / 2
    const y = box.y + box.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + dx, y, { steps: 6 })
    for (const target of targets)
      await expect
        .poll(async () => Math.abs((await target.boundingBox())!.width - start - Math.abs(dx)))
        .toBeLessThan(2)
    await page.mouse.up()
    for (const target of targets)
      await expect
        .poll(async () => Math.abs((await target.boundingBox())!.width - start - Math.abs(dx)))
        .toBeLessThan(2)
  }
  const title = grid.getByRole("columnheader").first()
  await resize(title.getByRole("separator"), [title, row.getByRole("gridcell").first()], 48)
  await row.hover()
  await row.getByRole("button", { name: t.databaseTable.openSidePeek, exact: true }).click()
  const peek = page.locator(".amby-peek-side")
  await expect(peek).toBeVisible()
  await expect
    .poll(() => peek.evaluate((el) => getComputedStyle(el).transform))
    .toMatch(/^(none|matrix\(1, 0, 0, 1, 0, 0\))$/)
  await resize(peek.getByRole("separator").first(), [peek], -48)
})
