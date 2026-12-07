import { defineConfig } from "vitest/config"
import path from "node:path"

export default defineConfig({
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
