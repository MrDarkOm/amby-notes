import { expect } from "@playwright/test"
import { seedVault, test } from "./support"

test("keeps a byte-exact copy of corrupt session settings on startup", async ({ page }) => {
  const raw = "\uFEFF{\r\n"
  await page.addInitScript((contents) => {
    localStorage.setItem("amby:vmeta:session.json", contents)
  }, raw)
  await seedVault(page, { "Session backup": "Available after startup" })
  await expect(
    page.getByRole("treeitem").getByText("Session backup", { exact: true }),
  ).toBeVisible()
  await expect
    .poll(() =>
      page.evaluate(() =>
        Object.keys(localStorage)
          .filter((key) => /^amby:vmeta:session\.json\.corrupt-\d+\.json$/.test(key))
          .map((key) => localStorage.getItem(key)),
      ),
    )
    .toContain(raw)
})
