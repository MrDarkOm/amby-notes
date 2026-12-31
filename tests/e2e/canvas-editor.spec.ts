import { expect, type Page } from "@playwright/test"
import { localeResources } from "../../src/locales/resources"
import { seedVault, test } from "./support"

const ru = localeResources.ru.translation

const path = "web-vault/Project/Project.canvas"
const node = { id: "a", type: "text", text: "Card", x: 0, y: 0, width: 200, height: 80 }

const read = (page: Page) =>
  page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), `amby:file:${path}`)

async function showCanvasLayer(page: Page) {
  await page
    .getByRole("group", { name: ru.docEditor.layers })
    .getByRole("button", { name: ru.docEditor.canvasLayer, exact: true })
    .click()
  await expect(page.locator('.react-flow__node[data-id="a"]')).toBeVisible()
}

async function openCanvas(page: Page) {
  await page.addInitScript(
    ([key, value]) => {
      localStorage.setItem(
        "amby:vmeta:workspace.json",
        JSON.stringify({
          profile: { id: "custom", catalogRevision: "2026-11-21" },
          enabledModules: ["amby.supernotes", "amby.canvas"],
          layout: { activePresetId: "custom-canvas" },
          customPresets: [
            {
              id: "custom-canvas",
              name: "Canvas",
              activeModules: ["supernotes", "canvas"],
              layout: [],
              activeBySide: { left: "files", right: null },
            },
          ],
        }),
      )
      if (!localStorage.getItem(key)) localStorage.setItem(key, value)
    },
    [`amby:file:${path}`, JSON.stringify({ nodes: [node], edges: [], extra: "kept" })],
  )
  await seedVault(page, { "Project/Project": "Body" })
  await page.locator('[data-tree-item-id="web-vault/Project/Project.md"]').click()
  await showCanvasLayer(page)
}

test("the canvas editor supplied by its module opens a board and saves an edit", async ({
  page,
}) => {
  await openCanvas(page)
  const card = page.locator('.react-flow__node[data-id="a"]')
  const box = (await card.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2 + 60, { steps: 10 })
  await page.mouse.up()

  await expect.poll(async () => (await read(page)).nodes[0].x).toBeGreaterThan(0)
  expect(await read(page)).toMatchObject({ extra: "kept", nodes: [{ id: "a", text: "Card" }] })
})

const size = async (page: Page) => {
  const { nodes, edges } = await read(page)
  return [nodes.length, edges.length]
}
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true })
/** Its name ends with the shortcut. */
const toolButton = (page: Page, name: string) =>
  page.locator(".amby-canvas-editor").getByRole("button", { name: `${name} (` })

test("a canvas template inserts its objects, is saved and goes away with one undo", async ({
  page,
}) => {
  await openCanvas(page)
  const undo = toolButton(page, ru.canvas.undo)
  for (const [name, expected] of [
    [ru.canvas.templateTopicMap, [6, 4]],
    [ru.canvas.templateProject, [7, 0]],
    [ru.canvas.templateProcess, [5, 3]],
  ] as const) {
    await button(page, ru.canvas.templates).click()
    await page.getByRole("menuitem", { name, exact: true }).click()
    await expect.poll(() => size(page)).toEqual(expected)
    await undo.click()
    await expect.poll(() => size(page)).toEqual([1, 0])
    await expect(undo).toBeDisabled()
  }
  await toolButton(page, ru.canvas.redo).click()
  await expect.poll(() => size(page)).toEqual([5, 3])
  expect(await read(page)).toMatchObject({ extra: "kept" })

  // The note reopens in its text layer.
  await page.reload()
  await showCanvasLayer(page)
  await expect(
    page.locator(".react-flow__node").filter({ hasText: ru.canvas.stepAnalysis }),
  ).toBeVisible()
  expect(await size(page)).toEqual([5, 3])
})

test("Mermaid text becomes canvas objects; a wrong diagram and Cancel change nothing", async ({
  page,
}) => {
  await openCanvas(page)
  const before = await read(page)
  const undo = toolButton(page, ru.canvas.undo)
  const dialog = page.getByRole("dialog", { name: ru.canvas.mermaidTitle })
  const insert = dialog.getByRole("button", { name: ru.canvas.mermaidInsert })

  await button(page, ru.canvas.mermaidTitle).click()
  await dialog.getByRole("textbox").fill("sequenceDiagram\n  Alice->>Bob: Hi")
  await expect(dialog.getByText(ru.canvas.mermaidNotFlowchart)).toBeVisible()
  await expect(insert).toBeDisabled()
  await dialog.getByRole("textbox").fill("flowchart LR\n  A --> [")
  await expect(dialog.getByRole("status")).toContainText("2")
  await expect(insert).toBeDisabled()

  await dialog.getByRole("textbox").fill("flowchart LR\n  A[Idea] -->|go| B[Plan] --> C[Done]")
  await dialog.getByRole("button", { name: ru.canvas.cancel, exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(undo).toBeDisabled()
  expect(await read(page)).toEqual(before)

  await button(page, ru.canvas.mermaidTitle).click()
  await insert.click()
  await expect(dialog).toBeHidden()
  await expect.poll(() => size(page)).toEqual([4, 2])
  const saved = await read(page)
  expect(saved.nodes.map((n: { text: string }) => n.text)).toEqual(["Card", "Idea", "Plan", "Done"])
  expect(saved.edges[0]).toMatchObject({ label: "go" })
  await undo.click()
  await expect.poll(() => size(page)).toEqual([1, 0])
  await expect(undo).toBeDisabled()
})

test("the insert buttons stay reachable in a narrow window and hide on a locked canvas", async ({
  page,
}) => {
  await openCanvas(page)
  await page.setViewportSize({ width: 760, height: 700 })
  const boxOf = async (name: string) => (await button(page, name).boundingBox())!
  await expect
    .poll(async () => {
      const mermaid = await boxOf(ru.canvas.mermaidTitle)
      const zoom = await boxOf(ru.canvas.zoomOut)
      return mermaid.x + mermaid.width <= zoom.x
    })
    .toBe(true)
  await button(page, ru.canvas.mermaidTitle).click()
  await page.keyboard.press("Escape")
  await button(page, ru.canvas.templates).click()
  await expect(page.getByRole("menuitem", { name: ru.canvas.templateProcess })).toBeVisible()
  await page.keyboard.press("Escape")

  await page
    .locator(".amby-canvas-editor")
    .getByRole("button", { name: ru.docEditor.viewMode })
    .click()
  await expect(button(page, ru.canvas.templates)).toHaveCount(0)
  await expect(button(page, ru.canvas.mermaidTitle)).toHaveCount(0)
})
