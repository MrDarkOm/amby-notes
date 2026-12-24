import { existsSync } from "node:fs"
import path from "node:path"
import { expect } from "@playwright/test"
import { seedVault, test } from "./support"

// The editor is the plugin of MrDarkOm/AmbyNotes-Excalidraw; the dev server loads its checkout.
test.skip(
  process.env.AMBY_E2E_DEV !== "1" ||
    ![
      "../AmbyNotes-Excalidraw",
      ...(process.env.AMBY_DEV_PLUGINS ?? "").split(path.delimiter),
    ].some((dir) => dir.endsWith("AmbyNotes-Excalidraw") && existsSync(path.resolve(dir))),
  "needs AMBY_E2E_DEV=1 and the Excalidraw checkout",
)

test("Obsidian wrapper opens a drawing and preserves surrounding Markdown after editing", async ({
  page,
}) => {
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
  const prefix = "---\nexcalidraw-plugin: parsed\n---\n\nBefore\n## Drawing\n```json\n"
  const suffix = "\n```\nAfter\n"
  const source =
    prefix +
    JSON.stringify({ type: "excalidraw", version: 2, elements: [], appState: {}, files: {} }) +
    suffix
  await seedVault(page, { "Board.excalidraw": source, Other: "Hello" })
  await page.locator('[data-tree-item-id="web-vault/Board.excalidraw.md"]').click()
  // Without the plugin the page offers it, and the drawing opens right after.
  await page.getByRole("button", { name: "Установить" }).click()
  const canvas = page.locator(".amby-sketch-editor canvas.interactive").first()
  await expect(canvas).toBeVisible()
  const box = (await canvas.boundingBox())!
  const tools = page.getByTestId("sketch-collapsed-tools-trigger")
  await page.getByTestId("sketch-object-button").or(tools).first().waitFor()
  if (await tools.isVisible()) await tools.click()
  await page.getByTestId("sketch-object-button").click()
  await page.getByTestId("sketch-shape-rectangle").click()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 + 95, box.y + box.height / 2 + 80, { steps: 10 })
  await page.mouse.up()
  const read = () =>
    page.evaluate(() => localStorage.getItem("amby:file:web-vault/Board.excalidraw.md")!)
  await expect
    .poll(async () => {
      const saved = await read()
      if (!saved.startsWith(prefix) || !saved.endsWith(suffix)) return "lost wrapper"
      return JSON.parse(saved.slice(prefix.length, -suffix.length)).elements[0]?.type
    })
    .toBe("rectangle")
  await page.reload()
  await page.locator('[data-tree-item-id="web-vault/Board.excalidraw.md"]').click()
  await expect(canvas).toBeVisible()
  const reopened = await read()
  expect(reopened.startsWith(prefix)).toBe(true)
  expect(reopened.endsWith(suffix)).toBe(true)
  expect(JSON.parse(reopened.slice(prefix.length, -suffix.length)).elements[0]?.type).toBe(
    "rectangle",
  )
})
