import { defineConfig, devices } from "@playwright/test"
import { browserConfig } from "./playwright.config"

export default defineConfig(browserConfig(false), {
  testDir: "tests/visual",
  retries: 0,
  outputDir: "node_modules/.cache/amby-visual",
  snapshotPathTemplate: "{testDir}/__screenshots__/{arg}{ext}",
  projects: [
    {
      name: "webkit",
      use: {
        ...devices["Desktop Safari"],
        viewport: { width: 1440, height: 1000 },
        colorScheme: "light",
        reducedMotion: "reduce",
      },
    },
  ],
})
