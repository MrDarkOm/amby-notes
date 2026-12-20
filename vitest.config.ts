import { defineConfig } from "vitest/config"
import path from "node:path"

const DEV_PLUGINS_STUB_ID = "\0amby-dev-plugins-vitest-stub"

export default defineConfig({
  plugins: [
    {
      name: "amby-dev-plugins-vitest-stub",
      resolveId(source) {
        if (source === "virtual:amby-dev-plugins") return DEV_PLUGINS_STUB_ID
        return null
      },
      load(id) {
        if (id === DEV_PLUGINS_STUB_ID) return "export const devPlugins = new Map()\n"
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
          "./src/components/workspace/plugins/plugin-api-testing.ts",
        ),
      },
      {
        find: "@amby/plugin-api",
        replacement: path.resolve(
          import.meta.dirname,
          "./src/components/workspace/plugins/plugin-api-runtime.ts",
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
