import { readFileSync } from "node:fs"
import path from "node:path"
import { expect, test } from "@playwright/test"
import { buildTailwindUtilities } from "../../packages/plugin-api/build-tailwind.mjs"

const appCssPath = path.resolve(import.meta.dirname, "../../src/themes/index.css")

function readHostLayerOrder(): string {
  const css = readFileSync(appCssPath, "utf8")
  const match = css.match(/@layer\s+[^;]+;/)
  if (!match) throw new Error(`Missing @layer order declaration in ${appCssPath}`)
  return match[0]
}

test("host utilities win over unscoped plugin utilities while plugin utilities beat host components", async ({
  page,
}) => {
  const hostLayerOrder = readHostLayerOrder()
  await page.setViewportSize({ width: 800, height: 600 })
  await page.setContent(`
    <style>
      ${hostLayerOrder}
      @layer components {
        .host-card { gap: 5px }
      }
      @layer utilities {
        .hidden { display: none }
        .flex { display: flex }
        .gap-\\[5px\\] { gap: 5px }
        @media (min-width: 640px) {
          .sm\\:flex { display: flex }
          .sm\\:hidden { display: none }
        }
      }
      .host-unlayered { gap: 4px }
    </style>
    <div id="host-responsive" class="hidden sm:flex">Host responsive control</div>
    <div id="host-hide-wide" class="flex sm:hidden">Host wide-hidden control</div>
    <div id="shared-components" class="host-card flex gap-[13px]">Plugin beats components</div>
    <div id="shared-utilities" class="flex gap-[5px] gap-[13px]">Host utility wins</div>
    <div id="shared-unlayered" class="host-unlayered flex gap-[13px]">Unlayered wins</div>
    <div id="plugin" class="flex gap-[13px]">Plugin control</div>
  `)

  const utilities = await buildTailwindUtilities({
    pluginId: "example.cascade",
    content: [{ raw: "hidden flex gap-[13px] visible!" }],
  })
  expect(utilities).toContain("@layer plugins.example-cascade")
  expect(utilities).not.toContain("@layer plugin.")
  expect(utilities).not.toContain("!important")

  await page.addStyleTag({ content: utilities })
  // Plugin utilities apply on plugin elements and beat host `components` / `base` layers.
  await expect(page.locator("#plugin")).toHaveCSS("gap", "13px")
  await expect(page.locator("#shared-components")).toHaveCSS("gap", "13px")
  // Host `utilities` and unlayered rules beat unscoped plugin utilities until Stage 5 scoping.
  await expect(page.locator("#shared-utilities")).toHaveCSS("gap", "5px")
  await expect(page.locator("#shared-unlayered")).toHaveCSS("gap", "4px")
  // Critical guard: plugin `.hidden` must not keep a host `hidden sm:flex` element hidden at 800px.
  await expect(page.locator("#host-responsive")).toHaveCSS("display", "flex")
  await expect(page.locator("#host-hide-wide")).toHaveCSS("display", "none")

  await page.setViewportSize({ width: 480, height: 600 })
  await expect(page.locator("#host-responsive")).toHaveCSS("display", "none")
  await expect(page.locator("#host-hide-wide")).toHaveCSS("display", "flex")
})
