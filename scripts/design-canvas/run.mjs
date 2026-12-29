// Copies the app's screens into files for a design canvas and checks each copy against the app.
// Usage: npm run design:canvas [-- '<regex of screen ids>']. See README.md beside this file.
import crypto from "node:crypto"
import fs from "node:fs"
import { stripTypeScriptTypes } from "node:module"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { webkit } from "@playwright/test"
import { build, createServer, preview } from "vite"
import { NOTES } from "./demo.mjs"
import { dialogs } from "./dialogs.mjs"
import { inPage } from "./page-copy.mjs"
import { screens } from "./screens.mjs"

const ROOT = fileURLToPath(new URL("../..", import.meta.url))
const OUT = path.join(ROOT, "node_modules/.cache/amby-design-canvas")
const PROJECT = path.join(OUT, "canvas/project")
const PORTS = { web: 1457, dev: 1458 }
const PHONE_AGENT =
  "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Mobile Safari/537.36"
const PAGES = [
  ["main", "Главное окно"],
  ["panels", "Панели и разделы"],
  ["modals", "Модалки и меню"],
  ["settings", "Настройки"],
  ["database", "Базы данных"],
  ["android", "Android"],
  ["platforms", "Платформы"],
  ["dark", "Тёмная тема"],
  ["system", "Дизайн-система"],
  ["dialogs", "Диалоги"],
  ["sync", "Синхронизация и копии"],
  ["start", "Запуск, хранилища, холст"],
]

/** The desktop imitation of the browser tests, switched to the light theme. */
async function desktopMock() {
  const source = fs.readFileSync(path.join(ROOT, "tests/e2e/database-desktop-mock.ts"), "utf8")
  const marker = 'language: "ru",'
  if (!source.includes(marker)) throw new Error("desktop mock: settings marker not found")
  const file = path.join(OUT, "desktop-mock.mjs")
  fs.writeFileSync(file, stripTypeScriptTypes(source.replace(marker, `${marker} theme: "light",`)))
  return import(pathToFileURL(file).href)
}

let browser
let mock

async function open({ env = "web", theme = "light", os = "mac", phone = false, h = 800 }) {
  const size = phone ? { width: 390, height: 844 } : { width: 1280, height: h }
  const context = await browser.newContext({
    locale: "ru-RU",
    colorScheme: theme,
    reducedMotion: "reduce",
    deviceScaleFactor: 1,
    viewport: size,
    baseURL: `http://localhost:${env === "dev" ? PORTS.dev : PORTS.web}`,
    ...(phone ? { hasTouch: true, isMobile: true, userAgent: PHONE_AGENT } : {}),
  })
  const page = await context.newPage()
  page.setDefaultTimeout(8000)
  await page.route(
    (url) => url.protocol !== "blob:" && url.hostname !== "localhost",
    (route) => route.abort(),
  )
  if (os === "win") {
    await page.addInitScript(() =>
      Object.defineProperty(navigator, "platform", { get: () => "Win32" }),
    )
  }
  return { context, page, w: size.width, h: size.height }
}

/** Fills the browser vault once per context and opens the app. */
async function seed(page, { theme = "light", notes = NOTES, files = {}, onboarded = true }) {
  await page.addInitScript(
    ({ theme, notes, files, onboarded }) => {
      if (sessionStorage.getItem("design-canvas")) return
      sessionStorage.setItem("design-canvas", "1")
      const prefs = { theme, language: "ru" }
      if (onboarded) prefs.onboarding = { completed: true }
      localStorage.setItem("amby:g:settings.json", JSON.stringify({ prefs }))
      const tree = Object.keys(notes).map((name) => ({
        id: `web-vault/${name}.md`,
        path: `web-vault/${name}.md`,
        name,
        type: "file",
        icon: "file",
      }))
      localStorage.setItem("amby:tree", JSON.stringify(tree))
      for (const [name, text] of Object.entries(notes)) {
        localStorage.setItem(`amby:file:web-vault/${name}.md`, text)
      }
      for (const [key, value] of Object.entries(files)) localStorage.setItem(key, value)
    },
    { theme, notes, files, onboarded },
  )
  await page.goto("/")
  await page.waitForTimeout(2500)
}

function asset(data, extension) {
  const name = crypto.createHash("sha1").update(data).digest("hex").slice(0, 10) + extension
  fs.writeFileSync(path.join(PROJECT, "assets", name), data)
  return `./assets/${name}`
}

/** Writes the artboard, its preview copy and the app's screenshot. */
async function emit({ page, w, h }, screen) {
  await page.waitForTimeout(700)
  if (!screen.keepFocus) await page.evaluate(() => document.activeElement?.blur())
  await page.waitForTimeout(400)
  // Bitmaps drawn by script (graph, charts) become files beside the artboard.
  const bitmaps = await page.evaluate(() =>
    [...document.querySelectorAll("canvas")].map((canvas, index) => {
      canvas.setAttribute("data-bitmap", index)
      return canvas.toDataURL().split(",")[1]
    }),
  )
  await page.screenshot({
    path: path.join(OUT, "shots", `${screen.id}.png`),
    animations: "disabled",
    caret: "hide",
  })
  await page.evaluate(() => {
    for (const canvas of document.querySelectorAll("canvas[data-bitmap]")) {
      const image = document.createElement("img")
      for (const a of canvas.attributes) image.setAttribute(a.name, a.value)
      image.setAttribute("src", `asset-bitmap:${canvas.getAttribute("data-bitmap")}`)
      canvas.replaceWith(image)
    }
  })
  // The emoji picker draws into a shadow tree, which markup cannot carry: keep it as a picture.
  const picker = page.locator("amby-emoji-picker").filter({ visible: true })
  const box = (await picker.count()) ? await picker.first().boundingBox() : null
  if (box && box.x >= 0 && box.y >= 0) {
    bitmaps.push((await picker.first().screenshot()).toString("base64"))
    await picker.first().evaluate((element, index) => {
      const image = document.createElement("img")
      image.setAttribute("src", `asset-bitmap:${index}`)
      image.style.cssText = `display:block;width:${element.offsetWidth}px;height:${element.offsetHeight}px`
      element.replaceWith(image)
    }, bitmaps.length - 1)
  }
  let { css, html } = await page.evaluate(inPage, [w, h])
  html = html.replace(/asset-bitmap:(\d+)/g, (_, i) =>
    asset(Buffer.from(bitmaps[i], "base64"), ".png"),
  )
  // A canvas file may not hold data: addresses.
  html = html.replace(/data:image\/svg\+xml;utf8,([^"')]+)(?=")/g, (all, body) =>
    body.includes("900") ? asset(decodeURIComponent(body), ".svg") : all,
  )
  for (const [, address] of [...html.matchAll(/<img[^>]*?\ssrc="(\/[^"]+|http:[^"]+)"/g)]) {
    const response = await page.request.get(new URL(address, page.url()).href)
    if (!response.ok()) continue
    const extension = path.extname(address.split("?")[0]) || ".png"
    html = html.split(`src="${address}"`).join(`src="${asset(await response.body(), extension)}"`)
  }
  // An artboard is not the picture's origin: with this attribute the picture would stay empty.
  html = html.replace(/ crossorigin="[^"]*"/g, "")
  if (screen.lights) {
    // macOS draws these itself, so the page has no markup for them.
    const dot = (color) =>
      `<i style="width:12px;height:12px;border-radius:50%;background:${color}"></i>`
    html = html.replace(
      /<\/div>$/,
      `<div style="position:absolute;left:14px;top:16px;display:flex;gap:8px;z-index:99999">${dot("#ff5f57")}${dot("#febc2e")}${dot("#28c840")}</div></div>`,
    )
  }
  html = html.replace(/\{\{/g, "{&#8203;{")
  const cssName = `c-${crypto.createHash("sha1").update(css).digest("hex").slice(0, 8)}.css`
  fs.writeFileSync(path.join(PROJECT, cssName), css)
  const link = `<link rel="stylesheet" href="./${cssName}">`
  fs.writeFileSync(
    path.join(PROJECT, `${screen.id}.dc.html`),
    `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<title>${screen.title}</title>
<script src="./support.js"></script>
${link}
</head>
<body>
<x-dc>
<helmet><style>body{margin:0}</style></helmet>
${html}
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{"$preview":{"width":${w},"height":${h}}}'>
class Component extends DCLogic {}
</script>
</body>
</html>
`,
  )
  const local = (text) => text.replaceAll("./", "../canvas/project/")
  fs.writeFileSync(
    path.join(OUT, "preview", `${screen.id}.html`),
    `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${local(link)}<style>body{margin:0}</style></head><body>${local(html)}</body></html>`,
  )
}

/** Percentage of pixels in which the copy differs visibly from the app. */
async function compare(comparer, screen, { w, h }) {
  const context = await browser.newContext({
    viewport: { width: w, height: h },
    deviceScaleFactor: 1,
    colorScheme: screen.theme || "light",
    reducedMotion: "reduce",
    ...(screen.phone ? { hasTouch: true, isMobile: true } : {}),
  })
  const page = await context.newPage()
  await page.goto(pathToFileURL(path.join(OUT, "preview", `${screen.id}.html`)).href)
  await page.waitForTimeout(400)
  const copy = await page.screenshot({ animations: "disabled" })
  await context.close()
  const original = fs.readFileSync(path.join(OUT, "shots", `${screen.id}.png`))
  const uri = (data) => `data:image/png;base64,${data.toString("base64")}`
  return comparer.evaluate(
    async ([a, b]) => {
      const load = (src) =>
        new Promise((done) => {
          const image = new Image()
          image.onload = () => done(image)
          image.src = src
        })
      const [x, y] = await Promise.all([load(a), load(b)])
      const canvas = document.createElement("canvas")
      canvas.width = x.width
      canvas.height = x.height
      const g = canvas.getContext("2d", { willReadFrequently: true })
      const pixels = (image) => {
        g.drawImage(image, 0, 0)
        return g.getImageData(0, 0, canvas.width, canvas.height).data
      }
      const first = pixels(x)
      const second = pixels(y)
      let different = 0
      for (let i = 0; i < first.length; i += 4) {
        const delta = [0, 1, 2].map((c) => Math.abs(first[i + c] - second[i + c]))
        if (Math.max(...delta) > 24) different += 1
      }
      return Number(((different * 400) / first.length).toFixed(2))
    },
    [uri(original), uri(copy)],
  )
}

function collect() {
  const list = []
  screens((page, id, title, options, steps) =>
    list.push({
      page,
      id,
      title,
      ...options,
      run: async (session) => {
        const { env = "web" } = options
        if (env === "desk") {
          await mock.openWideDatabase(session.page, { width: session.w, height: session.h })
          await session.page.waitForTimeout(2500)
        } else {
          await seed(session.page, { theme: options.theme })
        }
        await steps(session.page)
      },
    }),
  )
  dialogs((page, id, title, options, steps) =>
    list.push({
      page,
      id,
      title,
      phone: options.phone,
      run: async (session) => {
        await seed(session.page, {
          notes: options.notes,
          files: options.files,
          onboarded: options.seed !== false,
        })
        await steps(session.page)
      },
      env: "dev",
    }),
  )
  return list
}

function writeIndex(done) {
  const boards = {}
  for (const [pageId] of PAGES) {
    const columns = pageId === "android" ? 6 : 4
    done
      .filter((b) => b.page === pageId)
      .forEach((b, i) => {
        boards[`${b.id}.dc.html`] = {
          x: (i % columns) * (b.w + 80),
          y: Math.floor(i / columns) * (b.h + 120),
          w: b.w,
          h: b.h,
          title: b.title,
          page: pageId,
        }
      })
  }
  const index = {
    v: 3,
    createdOnFiles: { v: 1, at: new Date().toISOString() },
    title: "Amby — интерфейс",
    launch: { view: "canvas", page: "main" },
    pages: PAGES.map(([id, name]) => ({ id, name })),
    boards,
    order: Object.keys(boards),
    notes: {},
    designSystems: [],
  }
  fs.writeFileSync(path.join(PROJECT, "canvas.json"), JSON.stringify(index))
}

process.chdir(ROOT)
fs.rmSync(OUT, { recursive: true, force: true })
for (const dir of ["canvas/project/assets", "shots", "preview"]) {
  fs.mkdirSync(path.join(OUT, dir), { recursive: true })
}
const only = process.argv[2] ? new RegExp(process.argv[2]) : null
const dist = path.join(OUT, "dist")
let built, dev
let failed = 0
try {
  await build({ logLevel: "error", build: { outDir: dist } })
  built = await preview({
    logLevel: "error",
    build: { outDir: dist },
    preview: { port: PORTS.web, strictPort: true },
  })
  dev = await createServer({ logLevel: "error", server: { port: PORTS.dev, strictPort: true } })
  await dev.listen()
  mock = await desktopMock()
  browser = await webkit.launch()
  const comparer = await (await browser.newContext()).newPage()
  const done = []
  for (const screen of collect()) {
    if (only && !only.test(screen.id)) continue
    let session
    try {
      session = await open(screen)
      await screen.run(session)
      await emit(session, screen)
      const difference = await compare(comparer, screen, session)
      done.push({ ...screen, w: session.w, h: session.h })
      console.log(`${screen.id}  ${difference}%`)
    } catch (error) {
      failed += 1
      console.log(`${screen.id}  FAILED  ${error.message.split("\n")[0]}`)
    }
    await session?.context.close()
  }
  writeIndex(done)
  console.log(`${done.length} screens in ${PROJECT}, ${failed} failed`)
} finally {
  await browser?.close()
  await dev?.close()
  await built?.close()
}
process.exit(failed ? 1 : 0)
