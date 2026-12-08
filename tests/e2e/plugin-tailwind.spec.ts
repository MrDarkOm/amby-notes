import { expect, test } from "@playwright/test"
import { buildTailwindUtilities } from "../../packages/plugin-api/build-tailwind.mjs"

test("plugin utilities sit in the last layer, beating host utilities while unlayered host rules still win", async ({
  page,
}) => {
  await page.setViewportSize({ width: 800, height: 600 })
  await page.setContent(`
    <style>
      @layer theme, base, components, utilities, plugins;
      @layer utilities {
        .gap-\\[5px\\] { gap: 5px }
      }
      .host-unlayered { gap: 4px }
      .flex { display: flex }
      @media (min-width: 640px) { .sm\\:hidden { display: none } }
    </style>
    <div id="host" class="flex sm:hidden">Host control</div>
    <div id="shared-layered" class="flex gap-[5px] gap-[13px]">Layered override</div>
    <div id="shared-unlayered" class="host-unlayered flex gap-[13px]">Unlayered wins</div>
    <div id="plugin" class="flex gap-[13px]">Plugin control</div>
  `)

  const utilities = await buildTailwindUtilities({
    pluginId: "example.cascade",
    content: [{ raw: "flex gap-[13px] visible!" }],
  })
  expect(utilities).toContain("@layer plugins.example-cascade")
  expect(utilities).not.toContain("@layer plugin.")
  expect(utilities).not.toContain("!important")

  await page.addStyleTag({ content: utilities })
  await expect(page.locator("#plugin")).toHaveCSS("gap", "13px")
  // Plugin utilities live in `plugins` (after host `utilities`), so they beat host utilities.
  await expect(page.locator("#shared-layered")).toHaveCSS("gap", "13px")
  // Unlayered host rules still beat layered plugin utilities.
  await expect(page.locator("#shared-unlayered")).toHaveCSS("gap", "4px")
  await expect(page.locator("#host")).toHaveCSS("display", "none")

  await page.setViewportSize({ width: 480, height: 600 })
  await expect(page.locator("#host")).toHaveCSS("display", "flex")
})
