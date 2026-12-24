import { expect } from "@playwright/test"
import { localeResources } from "../../src/locales/resources"
import { seedVault, test } from "./support"

const ru = localeResources.ru.translation

test("the canvas editor supplied by its module opens a board and saves an edit", async ({
  page,
}) => {
  const path = "web-vault/Project/Project.canvas"
  const node = { id: "a", type: "text", text: "Card", x: 0, y: 0, width: 200, height: 80 }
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
  await page
    .getByRole("group", { name: ru.docEditor.layers })
    .getByRole("button", { name: ru.docEditor.canvasLayer, exact: true })
    .click()

  const card = page.locator('.react-flow__node[data-id="a"]')
  await expect(card).toBeVisible()
  const box = (await card.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2 + 60, { steps: 10 })
  await page.mouse.up()

  const read = () =>
    page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), `amby:file:${path}`)
  await expect.poll(async () => (await read()).nodes[0].x).toBeGreaterThan(0)
  expect(await read()).toMatchObject({ extra: "kept", nodes: [{ id: "a", text: "Card" }] })
})
