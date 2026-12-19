import { defineConfig, devices } from "@playwright/test"

// Real-browser checks of the browser build (localStorage web adapter). The desktop app
// runs in WKWebView, so the only project is WebKit.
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
        name: "webkit",
        testIgnore: "**/mobile/**",
        use: { ...devices["Desktop Safari"] },
      },
      {
        name: "webkit-phone",
        testMatch: "**/mobile/**/*.spec.ts",
        use: {
          ...devices["Desktop Safari"],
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
