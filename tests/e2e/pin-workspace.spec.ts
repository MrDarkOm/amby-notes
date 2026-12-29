import { expect, type Locator } from "@playwright/test"
import { ru } from "../../src/locales/ru"
import { openInLive, seedVault, showCreateButton, test } from "./support"

const SHOTS = process.env.AMBY_E2E_SHOTS

test("the workspace is a flat row across the foot of the panel, pinned or not", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1200, height: 760 })
  await showCreateButton(page)
  await seedVault(page, { Plan: "# Plan\n" })
  await openInLive(page, "Plan")
  const row = page.locator("[data-workspace-switcher]")
  const button = row.getByRole("button")
  const create = page.getByRole("button", { name: ru.filesPanel.create, exact: true }).last()
  const framed = (await create.boundingBox())!
  await expect(button).toHaveCSS("border-top-width", "0px")
  const unpinned = (await button.boundingBox())!
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/pin-off.png` })
  // Not pinned, it belongs to the file panel only.
  await page.locator('[data-activity-button="tags"]').click()
  await expect(row).toHaveCount(0)
  await page.locator('[data-activity-button="files"]').click()
  await expect(row).toHaveCount(1)

  await page.locator('[data-activity-button="settings"]').click()
  const dialog = page.getByRole("dialog")
  await dialog.getByRole("tab", { name: ru.settings.groups.interface }).click()
  const pin = dialog.getByRole("switch", { name: ru.settings.interface.pinWorkspace })
  // Rows are equally high whatever control they hold.
  const heights = await dialog
    .getByRole("tabpanel")
    .locator(".settings-row")
    .evaluateAll((rows) => rows.map((row) => row.getBoundingClientRect().height))
  expect(heights.length).toBeGreaterThan(5)
  expect(Math.max(...heights) - Math.min(...heights)).toBeLessThanOrEqual(1)
  const pinLabel = dialog.getByText(ru.settings.interface.pinWorkspace, { exact: true })
  const middleOf = async (target: Locator) => {
    const box = (await target.boundingBox())!
    return box.y + box.height / 2
  }
  expect(Math.abs((await middleOf(pin)) - (await middleOf(pinLabel)))).toBeLessThanOrEqual(1)
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/pin-settings.png` })
  // An explanation is behind a question mark, not under the name.
  // The icon of the app closes Appearance.
  await dialog.getByRole("tab", { name: ru.settings.tabs.appearance }).click()
  await expect(dialog.getByRole("tabpanel").locator("h3").last()).toHaveText(
    ru.settings.appearance.appIcon,
  )
  await dialog.getByRole("tab", { name: ru.settings.tabs.general }).click()
  const help = dialog.getByRole("img", { name: ru.settings.general.folderClickTogglesHint })
  await help.hover()
  await expect(page.getByRole("tooltip")).toHaveText(ru.settings.general.folderClickTogglesHint)
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/settings-help.png` })
  await dialog.getByRole("tab", { name: ru.settings.groups.interface }).click()
  await pin.click()
  await page.keyboard.press("Escape")
  await expect(dialog).toHaveCount(0)

  // The line keeps the margins of the Create button above it.
  const line = (await row.locator("[data-panel-foot-line]").boundingBox())!
  expect(line.x).toBeCloseTo(framed.x, 0)
  expect(line.width).toBeCloseTo(framed.width, 0)
  await expect(button).toHaveCSS("border-top-width", "0px")
  const flat = (await button.boundingBox())!
  expect(flat).toEqual(unpinned)
  // Highlighted as a row of the file tree: the same edges and corners, a little taller.
  const file = page.getByRole("treeitem", { name: "Plan" })
  const fileBox = (await file.boundingBox())!
  expect(flat.x).toBeCloseTo(fileBox.x, 0)
  expect(flat.width).toBeCloseTo(fileBox.width, 0)
  expect(flat.height).toBeGreaterThan(fileBox.height)
  await expect(button).toHaveCSS(
    "border-top-left-radius",
    await file.evaluate((element) => getComputedStyle(element).borderTopLeftRadius),
  )
  await button.hover()
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/pin-on.png` })
  // Its label is as far from the bottom of the panel as the title is from the top.
  const panel = (await page.locator('[data-panel-side="left"]').boundingBox())!
  const middle = (box: { y: number; height: number }) => box.y + box.height / 2
  const title = (await page.locator('[data-panel-side="left"] h2').first().boundingBox())!
  const label = (await button.locator("span").boundingBox())!
  const above = middle(title) - panel.y
  expect(Math.abs(panel.y + panel.height - middle(label) - above)).toBeLessThanOrEqual(1)

  // Every panel of the left side has it, and it stays where it is.
  for (const id of ["tags", "archive", "files"]) {
    await page.locator(`[data-activity-button="${id}"]`).click()
    await expect(row).toHaveCount(1)
    await expect(button).toBeVisible()
    expect((await button.boundingBox())!.y).toBeCloseTo(flat.y, 0)
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/pin-${id}.png` })
  }

  // The metadata of the note closes the right panel with the same row.
  const metadata = page.getByRole("button", { name: ru.infoPanel.metadata })
  const right = (await metadata.boundingBox())!
  expect(Math.abs(right.y - flat.y)).toBeLessThanOrEqual(1)
  expect(Math.abs(right.height - flat.height)).toBeLessThanOrEqual(1)
  await metadata.click()
  await expect(page.getByText(ru.infoPanel.modified, { exact: true })).toBeVisible()
  // The details open above the row; the row itself does not move.
  await page.waitForTimeout(400)
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/meta-open.png` })
  expect((await metadata.boundingBox())!.y).toBeCloseTo(right.y, 0)
  const modified = page.getByText(ru.infoPanel.modified, { exact: true })
  expect((await modified.boundingBox())!.y).toBeLessThan(right.y)
  // One line, risen above the details.
  const metadataLine = page.locator('[data-panel-side="right"] [data-panel-foot-line]')
  await expect(metadataLine).toHaveCount(1)
  const type = page.getByText(ru.infoPanel.type, { exact: true })
  expect((await metadataLine.boundingBox())!.y).toBeLessThan((await type.boundingBox())!.y)
  // An identifier too long for the panel stays on one line and is whole in its tooltip.
  const id = page.locator('[data-panel-side="right"] code')
  const oneLine = (await id.boundingBox())!.height
  await expect(id).not.toHaveAttribute("data-amby-tooltip")
  await id.evaluate((element) => (element.parentElement!.style.width = "110px"))
  await expect(id).toHaveAttribute("data-amby-tooltip", /Plan\.md$/)
  expect((await id.boundingBox())!.height).toBeCloseTo(oneLine, 0)
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/meta-narrow.png` })
  await metadata.click()
  await expect(modified).toHaveCount(0)
  await button.click()
  await expect(page.getByText(ru.vaultPicker.choose)).toBeVisible()
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/pin-open.png` })
})

test("a file panel on the right can show or hide the workspace", async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 760 })
  await seedVault(page, { Plan: "# Plan\n" })
  await openInLive(page, "Plan")
  const files = page.locator('[data-activity-button="files"]')
  const shown = page.getByRole("switch", { name: ru.filesPanel.workspaceShown })
  const settings = page.getByRole("button", { name: ru.filesPanel.settings, exact: true })
  const right = page.locator('[data-panel-side="right"] [data-workspace-switcher]')
  const left = page.locator('[data-panel-side="left"] [data-workspace-switcher]')
  await settings.click()
  // The button at the foot of the panel is off until it is asked for.
  await expect(
    page.getByRole("switch", { name: ru.filesPanel.createButtonShown }),
  ).not.toBeChecked()
  await expect(shown).toHaveCount(0)
  await settings.click()

  await files.click({ button: "right" })
  await page.getByRole("menuitem", { name: ru.activityBar.moveRight }).click()
  if (!(await right.isVisible())) await files.click()
  await expect(right).toBeVisible()
  await settings.click()
  await expect(shown).toBeChecked()
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/right-on.png` })
  await shown.click()
  await expect(right).toHaveCount(0)
  await shown.click()
  await expect(right).toBeVisible()

  // Pinned, the left side keeps its own row and the choice still holds on the right.
  await page.locator('[data-activity-button="settings"]').click()
  const dialog = page.getByRole("dialog")
  await dialog.getByRole("tab", { name: ru.settings.groups.interface }).click()
  await dialog.getByRole("switch", { name: ru.settings.interface.pinWorkspace }).click()
  await page.keyboard.press("Escape")
  await expect(dialog).toHaveCount(0)
  await expect(right.locator("[data-panel-foot-line]")).toBeVisible()
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/right-pinned.png` })
  await shown.click()
  await expect(right).toHaveCount(0)
  await page.locator('[data-activity-button="tags"]').click()
  await expect(left).toBeVisible()
})

test("the list of workspaces opens at the pointer", async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 760 })
  await seedVault(page, { Plan: "# Plan\n" })
  await openInLive(page, "Plan")
  const button = page.locator("[data-workspace-switcher]").getByRole("button")
  const box = (await button.boundingBox())!
  const menu = page.locator('[data-slot="popover-content"]')
  for (const x of [40, 180]) {
    await button.click({ position: { x, y: 20 } })
    await expect(menu).toBeVisible()
    await page.waitForTimeout(300)
    const placed = (await menu.boundingBox())!
    expect(Math.abs(placed.x - (box.x + x))).toBeLessThanOrEqual(4)
    expect(placed.y + placed.height).toBeLessThanOrEqual(760)
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/picker-${x}.png` })
    await page.keyboard.press("Escape")
    await expect(menu).toHaveCount(0)
  }
  // From the keyboard there is no pointer: it opens beside the row.
  await button.focus()
  await page.keyboard.press("Enter")
  await expect(menu).toBeVisible()
  await page.waitForTimeout(300)
  expect((await menu.boundingBox())!.x).toBeGreaterThanOrEqual(box.x + box.width - 1)
})
