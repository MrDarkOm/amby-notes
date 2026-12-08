import { expect, test } from "@playwright/test"
import { buildTailwindUtilities } from "../../packages/plugin-api/build-tailwind.mjs"

test("host responsive styles win over plugin utilities injected later", async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 600 })
  await page.setContent(`
    <style>
      .flex { display: flex }
      @media (min-width: 640px) { .sm\\:hidden { display: none } }
    </style>
    <div id="host" class="flex sm:hidden">Host control</div>
    <div id="plugin" class="flex gap-[13px]">Plugin control</div>
  `)

  const utilities = await buildTailwindUtilities({
    pluginId: "example.cascade",
    content: [{ raw: "flex gap-[13px]" }],
  })
  await page.addStyleTag({ content: utilities })
  await expect(page.locator("#plugin")).toHaveCSS("gap", "13px")
  await expect(page.locator("#host")).toHaveCSS("display", "none")

  await page.setViewportSize({ width: 480, height: 600 })
  await expect(page.locator("#host")).toHaveCSS("display", "flex")
})
