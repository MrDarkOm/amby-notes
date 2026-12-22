import { defineConfig, devices } from "@playwright/test"
import { HOST_IS_WINDOWS } from "./tests/e2e/platform"

// The engine of the desktop webview on this system: WebView2 is Edge, which Windows already
// has; macOS and Linux use WebKit (`npm run test:browser:install`). `AMBY_E2E_CHANNEL=chrome`
// is for a Windows machine whose Edge is removed or replaced: Chrome has the same engine.
const channel = process.env.AMBY_E2E_CHANNEL ?? (HOST_IS_WINDOWS ? "msedge" : undefined)
const engine = channel
  ? { name: channel, desktop: { ...devices["Desktop Edge"], channel } }
  : { name: "webkit", desktop: { ...devices["Desktop Safari"] } }

// Real-browser checks of the browser build (localStorage web adapter).
//
// The suite runs against the built bundle served by `vite preview`: that is the code the
// desktop app ships, and it has no React StrictMode double effects, so "one editor is
// built per note" can be counted. `AMBY_E2E_DEV=1` uses the dev server for quick
// iteration (editor counts double there). A port of its own keeps the suite away from a
// dev server of another checkout on the default 1420.
export function browserConfig(dev = process.env.AMBY_E2E_DEV === "1") {
  const port = Number(process.env.AMBY_E2E_PORT ?? (dev ? 1431 : 1432))
  return defineConfig({
    testDir: "tests/e2e",
    testMatch: "**/*.spec.ts",
    fullyParallel: true,
    forbidOnly: Boolean(process.env.CI),
    // A shared CI machine stalls now and then: one retry there, reported as "flaky" so that
    // it is seen. Locally a case passes the first time or fails.
    retries: process.env.CI ? 1 : 0,
    reporter: process.env.CI ? [["list"], ["github"]] : [["list"]],
    timeout: 60_000,
    expect: { timeout: 10_000 },
    use: {
      baseURL: `http://localhost:${port}`,
      locale: "ru-RU",
      trace: "retain-on-failure",
      actionTimeout: 10_000,
    },
    outputDir: "node_modules/.cache/amby-e2e",
    projects: [
      {
        name: engine.name,
        testIgnore: "**/mobile/**",
        use: engine.desktop,
      },
      {
        name: `${engine.name}-phone`,
        testMatch: "**/mobile/**/*.spec.ts",
        use: {
          ...engine.desktop,
          userAgent:
            "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Mobile Safari/537.36",
          viewport: { width: 390, height: 844 },
          hasTouch: true,
          isMobile: true,
        },
      },
    ],
    webServer: {
      command: dev
        ? `npm run dev -- --port ${port} --strictPort`
        : `npx vite build && npx vite preview --port ${port} --strictPort`,
      url: `http://localhost:${port}`,
      // A preview server would serve a stale bundle; only the dev server is reused.
      reuseExistingServer: dev && !process.env.CI,
      timeout: 120_000,
    },
  })
}

export default browserConfig()
