import { readFileSync } from "node:fs"
import path from "node:path"
import { expect, test } from "@playwright/test"
import { buildTailwindUtilities } from "../../packages/plugin-api/build-tailwind.mjs"

test("plugin utilities win inside plugin roots and portals while host responsive utilities stay intact", async ({
  page,
}) => {
  const hostCss = readFileSync(
    path.resolve(import.meta.dirname, "../../src/themes/index.css"),
    "utf8",
  )
  const layerOrder = hostCss.match(/@layer\s+[^;]+;/)?.[0]
  expect(layerOrder).toBe("@layer theme, base, components, utilities, plugins;")
  await page.setViewportSize({ width: 800, height: 600 })
  await page.setContent(`
    <style>
      ${layerOrder}
      @layer utilities {
        .hidden { display: none }
        @media (min-width: 640px) {
          .sm\\:flex { display: flex }
          .sm\\:w-48 { width: 12rem }
        }
      }
    </style>
    <div id="host" class="hidden sm:flex">Host responsive control</div>
    <div id="plugin" data-amby-plugin="example.cascade" style="width: 320px">
      <div id="plugin-child" class="w-full sm:w-48">Plugin control</div>
    </div>
    <div data-amby-plugin="example.cascade" data-amby-plugin-portal style="width: 320px">
      <div id="portaled" class="w-full sm:w-48">Portaled plugin control</div>
    </div>
    <div data-amby-plugin="other.plugin" style="width: 320px">
      <div id="other" class="w-full sm:w-48">Other plugin control</div>
    </div>
  `)

  const utilities = await buildTailwindUtilities({
    pluginId: "example.cascade",
    content: [{ raw: "hidden w-full visible!" }],
  })
  expect(utilities).toContain("@layer plugins.example-cascade")
  expect(utilities).not.toContain("!important")
  await page.addStyleTag({ content: utilities })
  await expect(page.locator("#host")).toHaveCSS("display", "flex")
  await expect(page.locator("#plugin-child")).toHaveCSS("width", "320px")
  await expect(page.locator("#portaled")).toHaveCSS("width", "320px")
  await expect(page.locator("#other")).toHaveCSS("width", "192px")

  await page.setViewportSize({ width: 480, height: 600 })
  await expect(page.locator("#host")).toHaveCSS("display", "none")
})
