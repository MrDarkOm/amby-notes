import { expect, type Page } from "@playwright/test"
import config from "../../src-tauri/tauri.conf.json" with { type: "json" }
import { liveEditor, openInLive, seedVault, test } from "./support"

// Exercise the shipped policy in a real browser: the web adapter's normal
// preview server does not send Tauri's CSP, and would miss Windows regressions.
test("the desktop CSP loads Windows assets and still blocks unrelated image hosts", async ({
  page,
}) => {
  const requested: string[] = []
  await page.route("**/*", (route) => {
    if (route.request().resourceType() === "document") {
      return route.fulfill({
        contentType: "text/html",
        headers: { "Content-Security-Policy": config.app.security.csp },
        body: "<!doctype html><title>Desktop asset policy</title>",
      })
    }
    requested.push(route.request().url())
    return route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"/>',
    })
  })
  await page.goto("http://tauri.localhost/")

  for (const [src, allowed] of [
    ["http://asset.localhost/C%3A%5CVault%5Cassets%5Cphoto.png", true],
    ["https://asset.localhost/C%3A%5CVault%5Cassets%5Cphoto.png", true],
    ["http://example.test/photo.png", false],
    ["https://example.test/photo.png", false],
    ["http://asset.localhost.example.test/photo.png", false],
  ] as const) {
    const loaded = await page.evaluate(
      (url) =>
        new Promise<boolean>((resolve) => {
          const image = new Image()
          image.onload = () => resolve(image.naturalWidth === 2)
          image.onerror = () => resolve(false)
          image.src = url
          document.body.append(image)
        }),
      src,
    )
    expect(loaded, src).toBe(allowed)
    expect(requested.includes(src), src).toBe(allowed)
  }
})

test("the desktop CSP lets plugin code fetch from the web but not run remote scripts", async ({
  page,
}) => {
  await page.route("**/*", (route) =>
    route.request().resourceType() === "document"
      ? route.fulfill({
          contentType: "text/html",
          headers: { "Content-Security-Policy": config.app.security.csp },
          body: "<!doctype html><title>Plugin network policy</title>",
        })
      : route.fulfill({
          contentType: "text/javascript",
          headers: { "Access-Control-Allow-Origin": "*" },
          body: "window.remoteScriptRan = true",
        }),
  )
  await page.goto("http://tauri.localhost/")

  for (const [url, allowed] of [
    ["https://example.test/data", true],
    ["http://localhost:11434/api", true],
    ["http://example.test/data", false],
  ] as const) {
    const reached = await page.evaluate(
      (address) =>
        fetch(address).then(
          (response) => response.ok,
          () => false,
        ),
      url,
    )
    expect(reached, url).toBe(allowed)
  }

  const ran = await page.evaluate(
    () =>
      new Promise<boolean>((resolve) => {
        const script = document.createElement("script")
        script.onload = () => resolve(true)
        script.onerror = () => resolve(false)
        script.src = "https://example.test/remote.js"
        document.body.append(script)
      }),
  )
  expect(ran).toBe(false)
})

// Every element that could load something from the web by itself, without `fetch`. The fixture
// answers each address, so "not requested" can only be the work of the policy.
async function requestRemoteContent(page: Page, policy: string | null) {
  const requested: string[] = []
  // Web addresses only: answering the worker's own `blob:` address would replace its code.
  await page.route(/^https?:/u, (route) => {
    const url = route.request().url()
    if (url === "http://tauri.localhost/") {
      return route.fulfill({
        contentType: "text/html",
        headers: policy ? { "Content-Security-Policy": policy } : {},
        body: "<!doctype html><title>Remote content policy</title><p id=text>text</p>",
      })
    }
    requested.push(url)
    return route.fulfill({
      headers: { "Access-Control-Allow-Origin": "*" },
      contentType: "text/javascript",
      body: "",
    })
  })
  await page.goto("http://tauri.localhost/")

  const ran = await page.evaluate(async () => {
    const at = (name: string) => `https://example.test/${name}`
    const holder = document.createElement("div")
    // Every kind of host is covered: a loopback address is open to `fetch` only.
    holder.innerHTML = `
      <img src="${at("img")}">
      <img src="http://127.0.0.1:11434/local-img">
      <img srcset="${at("srcset")} 1x">
      <picture><source srcset="${at("picture")}"><img src="data:,"></picture>
      <svg><image href="${at("svg-image")}" width="2" height="2"/></svg>
      <video src="${at("video")}" poster="${at("poster")}" preload="auto"></video>
      <audio preload="auto"><source src="${at("audio")}"></audio>
      <iframe src="${at("frame")}"></iframe>
      <object data="${at("object")}"></object>
      <embed src="${at("embed")}">
      <link rel="stylesheet" href="${at("sheet")}">
      <style>@import "${at("import")}"; #text { background: url("${at("background")}") }</style>`
    document.body.append(holder)
    const imported = await import(/* @vite-ignore */ at("module.js")).then(
      () => true,
      () => false,
    )
    const source = `
      try { importScripts("${at("worker-import.js")}"); postMessage("imported") }
      catch { postMessage("refused") }`
    const worker = await new Promise<string>((resolve) => {
      const blob = URL.createObjectURL(new Blob([source], { type: "text/javascript" }))
      const instance = new Worker(blob)
      instance.onmessage = (event) => resolve(String(event.data))
      instance.onerror = () => resolve("failed")
    })
    await new Promise((resolve) => setTimeout(resolve, 500))
    return { imported, worker }
  })
  return { ...ran, requested: requested.map((url) => url.split("/").pop()) }
}

test("the desktop CSP keeps remote pictures, media, frames, styles and scripts from being requested", async ({
  page,
}) => {
  const result = await requestRemoteContent(page, config.app.security.csp)
  expect(result).toEqual({ imported: false, worker: "refused", requested: [] })
})

test("the same remote content is requested without the desktop CSP", async ({ page }) => {
  const result = await requestRemoteContent(page, null)
  expect(result).toMatchObject({ imported: true, worker: "imported" })
  for (const name of [
    "img",
    "local-img",
    "srcset",
    "picture",
    "svg-image",
    "video",
    "poster",
    "audio",
    "frame",
    "object",
    "embed",
    "sheet",
    "import",
    "background",
    "module.js",
    "worker-import.js",
  ])
    expect.soft(result.requested, name).toContain(name)
})

test("the desktop CSP lets plugin code load a font over HTTPS only", async ({ page }) => {
  const requested: string[] = []
  await page.route("**/*", (route) => {
    if (route.request().resourceType() === "document")
      return route.fulfill({
        contentType: "text/html",
        headers: { "Content-Security-Policy": config.app.security.csp },
        body: "<!doctype html><title>Font policy</title>",
      })
    requested.push(route.request().url())
    return route.fulfill({
      headers: { "Access-Control-Allow-Origin": "*" },
      contentType: "font/woff2",
      body: "",
    })
  })
  await page.goto("http://tauri.localhost/")
  for (const url of ["https://example.test/a.woff2", "http://example.test/a.woff2"]) {
    await page.evaluate(
      (address) =>
        new FontFace("Probe", `url("${address}")`).load().then(
          () => undefined,
          () => undefined,
        ),
      url,
    )
  }
  // The font itself is empty on purpose: only the request matters.
  expect(requested).toEqual(["https://example.test/a.woff2"])
})

// `font-src https:` is for the whole window, not for plugins alone, and a Mermaid diagram brings
// its own style sheet. Only the library's cleaning keeps a font address in a note from being
// requested when the note is opened, so an update of the library must not lose it.
test("a diagram in a note cannot make the window request a remote font", async ({ page }) => {
  const rule = (name: string) =>
    `@font-face { font-family: ${name}; src: url(https://example.test/${name}.woff2) }`
  const css = [
    rule("Plain"),
    `@media all { ${rule("Nested")} }`,
    rule("Escaped").replace("@font-face", "@\\66ont-face"),
    "text, span, p, div { font-family: Plain, Nested, Escaped !important }",
  ].join(" ")
  const note = [
    "```mermaid",
    `%%{init: ${JSON.stringify({ themeCSS: css })}}%%`,
    "graph TD",
    `  A["<style>${rule("Label")} * { font-family: Label }</style>Start"] --> B[End]`,
    "```",
    "",
  ].join("\n")
  const remote: string[] = []
  // The suite aborts outside addresses itself, so count the attempts, not the answers.
  page.on("request", (request) => {
    if (request.url().startsWith("https://example.test/")) remote.push(request.url())
  })
  await seedVault(page, { Diagram: note })
  await openInLive(page, "Diagram")
  await expect(liveEditor(page).locator(".amby-code-block svg")).toBeVisible()
  await page.waitForTimeout(500)
  expect(remote).toEqual([])

  // The same rule in an ordinary style element is requested: the check above can fail.
  await page.evaluate((text) => {
    const style = document.createElement("style")
    style.textContent = `${text} #font-control { font-family: PositiveControl }`
    const sample = document.createElement("p")
    sample.id = "font-control"
    sample.textContent = "PositiveControl"
    document.body.append(style, sample)
  }, rule("PositiveControl"))
  await expect.poll(() => remote).toEqual(["https://example.test/PositiveControl.woff2"])
})
