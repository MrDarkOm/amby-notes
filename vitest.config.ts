import { defineConfig } from "vitest/config"
import path from "node:path"

const DEV_CREATIVE_STUB_ID = "\0amby-dev-creative-vitest-stub"
const DEV_CREATIVE_STYLE_STUB_ID = "\0amby-dev-creative-style-vitest-stub"

export default defineConfig({
  plugins: [
    {
      name: "amby-dev-creative-vitest-stub",
      resolveId(source) {
        if (source === "virtual:amby-dev-creative") return DEV_CREATIVE_STUB_ID
        if (source === "virtual:amby-dev-creative-style") return DEV_CREATIVE_STYLE_STUB_ID
        return null
      },
      load(id) {
        if (id === DEV_CREATIVE_STUB_ID) {
          return "export const CREATIVE_MODULE_DEFINITION = null\n"
        }
        if (id === DEV_CREATIVE_STYLE_STUB_ID) {
          return "export default ''\n"
        }
        return null
      },
    },
  ],
  resolve: {
    alias: [
      {
        find: "@amby/plugin-api/testing",
        replacement: path.resolve(
          import.meta.dirname,
          "./src/lib/modules/host/plugin-api-testing.ts",
        ),
      },
      {
        find: "@amby/plugin-api",
        replacement: path.resolve(
          import.meta.dirname,
          "./src/lib/modules/host/plugin-api-runtime.ts",
        ),
      },
      { find: "@", replacement: path.resolve(import.meta.dirname, "./src") },
    ],
  },
  test: {
    environment: "node",
    testTimeout: 20_000,
    setupFiles: ["./vitest.setup.ts"],
    include: ["src/**/*.test.{ts,tsx}", "tests/**/*.test.{ts,tsx}"],
    server: {
      deps: {
        inline: ["@excalidraw/excalidraw"],
      },
    },
  },
})
