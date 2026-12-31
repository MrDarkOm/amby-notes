// Native check of the built-in browser module (card 36): the real application in a real window, driven by
// a fixed list of steps (scripts/run-native-web-tab.mjs). Nothing is read from a file and run.
import "../../src/main"
import { emit, listen } from "@tauri-apps/api/event"
import i18n from "@/lib/i18n"
import { readFile, writeFile } from "@/lib/storage"
import { clearWebData, listWebHistory, openWebView } from "@/lib/storage/web-view"
import { useVaultStore } from "@/components/workspace/use-vault-store"
import { useTabsStore } from "@/components/workspace/use-tabs-store"
import { useWebTabStore } from "../../src/components/workspace/web-tab/web-tab-store"
import { useOverlaysStore } from "@/components/workspace/use-overlays-store"
import { usePanelSectionsStore } from "@/components/workspace/panels/panel-sections-store"
import { findCovering } from "@/components/workspace/web-tab/overlay-occlusion"
import { moduleHost } from "@/lib/modules/host/module-host"

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const file = (relative: string) => `${useVaultStore.getState().vault}/${relative}`
const results: Record<string, unknown> = {}
const failures: string[] = []

interface PageFacts {
  x: number
  y: number
  width: number
  height: number
  hidden: boolean
  focused: boolean
  persistentStore: boolean
  pid: number
}
interface Facts {
  webviewWindows: string[]
  mainIsWebviewWindow: boolean
  quitPlan: string
  pages: Record<string, PageFacts>
  notes: string[]
}

async function waitFor<T>(what: string, find: () => T | null | undefined | false, ms = 20000) {
  const started = Date.now()
  for (;;) {
    const found = find()
    if (found) return found as T
    if (Date.now() - started > ms) throw new Error(`Timed out waiting for ${what}`)
    await sleep(100)
  }
}

const pending = new Map<number, (value: unknown) => void>()
let asked = 0
async function probe<T>(kind: string, more: Record<string, unknown> = {}): Promise<T> {
  const number = ++asked
  const answer = new Promise<unknown>((resolve) => pending.set(number, resolve))
  await emit("amby:web-probe", { kind, number, ...more })
  const late = sleep(15000).then(() => Promise.reject(new Error(`no answer to ${kind}`)))
  return (await Promise.race([answer, late])) as T
}
const facts = () => probe<Facts>("facts")
const run = <T>(tabId: string, script: string) => probe<T>("eval", { tabId, script })

/** Scripts cannot await inside an evaluation, so the page keeps the answer until it is asked. */
async function runAsync<T>(tabId: string, body: string): Promise<T> {
  await run(
    tabId,
    `window.__r=undefined;(async()=>{${body}})().then(v=>window.__r={v},e=>window.__r={v:"threw "+e.name});0`,
  )
  for (let i = 0; i < 80; i += 1) {
    const answer = await run<{ v: T } | null>(tabId, "window.__r ?? null")
    if (answer) return answer.v
    await sleep(100)
  }
  return "no answer" as T
}

let step = 0
async function mark(name: string, message = "") {
  step += 1
  await writeFile(file("shot-state.json"), JSON.stringify({ step, name, message }))
  await waitForAsync(async () => {
    const ack = JSON.parse(await readFile(file("shot-ack.json"))) as { step: number }
    return ack.step >= step
  })
}
async function waitForAsync(find: () => Promise<boolean>, ms = 60000) {
  const started = Date.now()
  while (!(await find().catch(() => false))) {
    if (Date.now() - started > ms) throw new Error("Timed out waiting for the runner")
    await sleep(150)
  }
}

function check(name: string, passed: boolean, detail: unknown = "") {
  results[name] = passed ? "pass" : { fail: detail }
  if (!passed) failures.push(name)
}

const tabKey = () => useTabsStore.getState().activeTabKey
const frames = () => Array.from(document.querySelectorAll<HTMLElement>(".amby-web-tab-frame"))
const page = async (key = tabKey()) => (await facts()).pages[key]

async function until(_name: string, test: () => Promise<boolean>, ms = 8000) {
  const started = Date.now()
  let passed = false
  while (!passed && Date.now() - started < ms) {
    passed = await test().catch(() => false)
    if (!passed) await sleep(100)
  }
  return passed
}

/** The page hides while `open` has something over it and comes back after `close`. */
async function overlay(name: string, open: () => unknown, close: () => unknown) {
  const key = tabKey()
  await open()
  const hidden = await until(name, async () => (await page(key)).hidden, 4000)
  const covering = frames()[0] ? findCovering(frames()[0]) : null
  if (hidden) await mark(name)
  await close()
  const back = await until(name, async () => !(await page(key)).hidden, 6000)
  const left = back || !frames()[0] ? null : findCovering(frames()[0])
  check(`overlay ${name}`, hidden && back, {
    hidden,
    back,
    covering: covering?.outerHTML.slice(0, 200),
    menus: document.querySelectorAll('[role="menu"]').length,
    stays: left && {
      html: left.outerHTML.slice(0, 200),
      opacity: getComputedStyle(left).opacity,
      animations: left.getAnimations().map((a) => a.playState),
    },
  })
}

const escape = () => {
  const target = document.activeElement ?? document.body
  target.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
}

const notice = () => document.querySelector(".amby-web-tab-frame [role='alert']")

const input = () => document.querySelector<HTMLInputElement>(".amby-web-tab-address")!
const type = (value: string) => {
  const element = input()
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(element, value)
  element.dispatchEvent(new Event("input", { bubbles: true }))
}
const enter = () =>
  input().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }))

function openCreateMenu() {
  const trigger = document.querySelector<HTMLElement>('[data-help-target="create"]')!
  trigger.dispatchEvent(
    new PointerEvent("pointerdown", {
      bubbles: true,
      cancelable: true,
      button: 0,
      ctrlKey: false,
      pointerType: "mouse",
    }),
  )
  trigger.click()
}

const newTabButton = () => document.querySelector<HTMLElement>('[data-spotlight-origin="new-tab"]')

async function openWebTab(address: string) {
  const previousKey = tabKey()
  newTabButton()!.click()
  const search = await waitFor("search field", () =>
    document.querySelector<HTMLInputElement>('[role="dialog"] input[role="combobox"]'),
  )
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(search, address)
  search.dispatchEvent(new Event("input", { bubbles: true }))
  const row = await waitFor("Open in browser row", () =>
    Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"] [role="option"]')).find(
      (option) => option.textContent?.includes(i18n.t("webTab.openInBrowser")),
    ),
  )
  row.click()
  await waitFor("the new web tab", () => (tabKey() !== previousKey ? input() : null))
}

async function setBrowserEnabled(enabled: boolean) {
  const overlays = useOverlaysStore.getState()
  overlays.openSettings({ section: "modules", moduleId: "browser" })
  const label = i18n.t("settings.modules.browser")
  const toggle = await waitFor("Browser module switch", () =>
    Array.from(document.querySelectorAll<HTMLButtonElement>('[role="switch"]')).find(
      (element) => element.getAttribute("aria-label") === label && !element.disabled,
    ),
  )
  check(
    `Browser switch starts ${enabled ? "off" : "on"}`,
    toggle.getAttribute("aria-checked") === String(!enabled),
  )
  toggle.click()
  await waitFor(
    "Browser switch state",
    () => toggle.getAttribute("aria-checked") === String(enabled),
  )
  await waitFor(
    "Browser module contributions",
    () => Boolean(moduleHost.tabKinds.get("web")) === enabled,
  )
  overlays.setSettingsOpen(false)
  await waitFor("Settings to close", () => !toggle.isConnected)
}

async function disabledBrowserCheck(address: string) {
  check("disabled browser has no registered tab kind", !moduleHost.tabKinds.get("web"))
  check(
    "disabled browser has no native views",
    await until(
      "native views destroyed",
      async () => Object.keys((await facts()).pages).length === 0,
    ),
  )
  const result = await openWebView(
    "disabled-browser",
    address,
    { x: 0, y: 0, width: 20, height: 20 },
    false,
  ).then(
    () => "opened",
    (error: unknown) => (error instanceof Error ? error.message : String(error)),
  )
  check("disabled browser refuses native view creation", result === "moduleDisabled", result)
  check("disabled browser has no web page action", !useWebTabStore.getState().openWebPage)
}

async function scenario() {
  await listen<{ number: number; value: unknown }>("amby:web-probe-reply", (event) => {
    pending.get(event.payload.number)?.(event.payload.value)
    pending.delete(event.payload.number)
  })
  await waitFor("the open vault", () => useVaultStore.getState().vault)
  const config = JSON.parse(await readFile(file("director-config.json"))) as {
    origin: string
  }
  const { origin } = config
  const vaultPath = useVaultStore.getState().vault!
  await sleep(1500)
  await disabledBrowserCheck(`${origin}/`)
  await setBrowserEnabled(true)
  await mark("memory-0-pages")

  // ── Create, bounds, main window unchanged ─────────────────────────────
  await openWebTab(`${origin}/`)
  const key = tabKey()
  await waitFor("the frame", () => frames()[0])
  check("view created", await until("created", async () => Boolean(await page(key))))
  await until("loaded", async () => (await run<string>(key, "document.title")) === "First page")
  const first = await facts()
  const rect = frames()[0].getBoundingClientRect()
  const view = first.pages[key]
  const near = (a: number, b: number) => Math.abs(a - b) <= 1
  check(
    "view lies on the placeholder",
    near(view.x, rect.x) &&
      near(view.y, rect.y) &&
      near(view.width, rect.width) &&
      near(view.height, rect.height),
    { view, rect },
  )
  const size = await run<number[]>(key, "[innerWidth, innerHeight]")
  check("page size matches", near(size[0], rect.width) && near(size[1], rect.height), {
    size,
    rect,
  })
  check("nothing covers an idle page", !view.hidden && !findCovering(frames()[0]), {
    covering: findCovering(frames()[0])?.outerHTML.slice(0, 300),
  })
  check(
    "main window stays a webview window",
    first.mainIsWebviewWindow && first.quitPlan === 'CloseWindows(["main"])',
    first,
  )
  check("page store is persistent and its own", view.persistentStore === true, view)
  await mark("page-open")
  await mark("memory-1-page")

  // ── Security ─────────────────────────────────────────────────────────────────
  const bridge = await run<string[]>(
    key,
    "[typeof window.__TAURI_INTERNALS__, typeof window.__TAURI__, typeof window.ipc, typeof window.webkit?.messageHandlers?.ipc]",
  )
  check(
    "no bridge in the page",
    bridge.every((t) => t === "undefined"),
    bridge,
  )
  const secret = encodeURIComponent(`${vaultPath}/Secret.txt`)
  for (const url of [
    `asset://localhost/${secret}`,
    `http://asset.localhost/${secret}`,
    "ipc://localhost/list_files",
    "tauri://localhost/index.html",
  ]) {
    const answer = await runAsync<string>(
      key,
      `const r = await fetch(${JSON.stringify(url)}); return "status " + r.status + " " + (await r.text()).slice(0, 40)`,
    )
    check(`fetch refused ${url.split("/localhost")[0]}`, answer.startsWith("threw"), answer)
  }
  const image = await runAsync<string>(
    key,
    `return await new Promise(done => { const i = new Image(); i.onload = () => done("loaded"); i.onerror = () => done("error"); i.src = "asset://localhost/${secret}" })`,
  )
  check("asset image refused", image === "error", image)
  const location = () => run<string>(key, "location.href")
  const port = new URL(origin).port
  for (const [name, script] of [
    ["localhost", `location.href="http://localhost:${port}/secret"`],
    ["dev url", `location.href="http://localhost:1420/"`],
    ["private address", `location.href="http://192.168.0.1/"`],
    ["tauri", `location.href="tauri://localhost/index.html"`],
    ["file", `location.href="file:///etc/hosts"`],
    ["data", `location.href="data:text/html,x"`],
    ["redirect to localhost", `location.href="/redirect-local"`],
  ]) {
    await run(key, `${script};0`)
    await sleep(700)
    const now = await location()
    check(`navigation refused: ${name}`, now === `${origin}/`, now)
  }
  const frame = await runAsync<string>(
    key,
    `const f = document.createElement("iframe"); f.src = "http://localhost:${port}/secret"; document.body.append(f); await new Promise(r => setTimeout(r, 800)); f.remove(); return "tried"`,
  )
  check("frame tried", frame === "tried", frame)

  // Test unprompted page scripts (inline <script> on load + setTimeout) rather than calling
  // `window.open` directly inside `evaluateJavaScript`, because WebKit's `evaluateJavaScript:`
  // hardcodes `forceUserGesture:YES` (`WKWebView.mm`) and treats synchronous eval calls as a click.
  // `location.replace` keeps `history.length` unchanged for the Back check below.
  await run(key, "location.replace('/auto-popup');0")
  await until(
    "auto-popup script ran",
    async () =>
      (await run<string>(key, "document.title + '|' + typeof window.__timerPopup")) ===
      "Auto popup|string",
  )
  await sleep(400)
  const autoPopup = await run<string>(key, "window.__autoPopup")
  const timerPopup = await run<string>(key, "window.__timerPopup")
  // Even with `evaluateJavaScript`'s forced user gesture, disallowed targets stay blocked.
  const disallowedPopup = await runAsync<string>(
    key,
    `const a = window.open("file:///etc/hosts"); const b = window.open("http://localhost:${port}/secret"); await new Promise(r => setTimeout(r, 300)); return String(a) + "|" + String(b)`,
  )
  const afterPopup = await facts()
  const toBrowser = afterPopup.notes.filter((n) => n.startsWith("browser "))
  check(
    "scripted popups without a click are denied and do not reach the browser",
    autoPopup === "null" &&
      timerPopup === "null" &&
      disallowedPopup === "null|null" &&
      toBrowser.length === 0 &&
      Object.keys(afterPopup.pages).length === 1,
    { autoPopup, timerPopup, disallowedPopup, toBrowser },
  )
  await run(key, "location.replace('/');0")
  await until(
    "returned to first page",
    async () =>
      (await run<string>(key, "document.title + document.readyState")) === "First pagecomplete",
  )
  await run(key, "document.getElementById('download').click();0")
  await sleep(1000)
  check("download link leaves the page", (await location()) === `${origin}/`, await location())
  await run(key, "location.href='/file.bin';0")
  await sleep(1000)
  check(
    "download by navigation leaves the page",
    (await location()) === `${origin}/`,
    await location(),
  )
  results["download handler"] = (await facts()).notes.filter((n) => n === "download refused").length

  results["camera"] = await runAsync<string>(
    key,
    `if (!navigator.mediaDevices) return "no mediaDevices"; const s = await navigator.mediaDevices.getUserMedia({ video: true }); s.getTracks().forEach(t => t.stop()); return "GRANTED"`,
  )
  results["microphone"] = await runAsync<string>(
    key,
    `if (!navigator.mediaDevices) return "no mediaDevices"; const s = await navigator.mediaDevices.getUserMedia({ audio: true }); s.getTracks().forEach(t => t.stop()); return "GRANTED"`,
  )
  results["location"] = await runAsync<string>(
    key,
    `return await new Promise(done => { setTimeout(() => done("no answer in 5 s"), 5000); navigator.geolocation.getCurrentPosition(() => done("GRANTED"), e => done("error " + e.code)) })`,
  )
  results["notifications"] = await runAsync<string>(
    key,
    `return typeof Notification === "undefined" ? "no Notification API" : await Notification.requestPermission()`,
  )
  for (const name of ["camera", "microphone", "location", "notifications"])
    check(`${name} not granted`, !/granted/i.test(String(results[name])), results[name])
  results["permission handler"] = (await facts()).notes.filter(
    (n) => n === "permission refused",
  ).length

  // ── Overlays ─────────────────────────────────────────────────────────────────
  await overlay(
    "settings",
    () => useOverlaysStore.setState({ settingsOpen: true }),
    () => useOverlaysStore.setState({ settingsOpen: false }),
  )
  await overlay(
    "quick-open",
    () => useOverlaysStore.setState({ quickOpenMode: "new" }),
    () => useOverlaysStore.setState({ quickOpenMode: null }),
  )
  // Header "Create" is a Radix DropdownMenuTrigger (`NewItemMenu`), which opens on primary
  // `pointerdown` (not a bare synthetic `.click()`).
  await overlay("new-dialog", openCreateMenu, async () => {
    escape()
  })
  // Also verify the fallback centered `NewItemModal` dialog (`requestCreate("dialog")`).
  await overlay(
    "new-item-modal",
    () => usePanelSectionsStore.getState().requestCreate("dialog"),
    async () => {
      escape()
    },
  )
  const tab = () => document.querySelector<HTMLElement>(`[data-tab-item-key="${tabKey()}"]`)
  await overlay(
    "tab-context-menu",
    () => {
      const r = tab()!.getBoundingClientRect()
      const element = document.elementFromPoint(r.left + 10, r.top + r.height / 2)!
      element.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          button: 2,
          clientX: r.left + 10,
          clientY: r.bottom - 2,
        }),
      )
    },
    escape,
  )
  const synthetic = async (box: Partial<CSSStyleDeclaration>, name: string) => {
    const element = document.createElement("div")
    Object.assign(
      element.style,
      { position: "fixed", background: "#c00", zIndex: "999", pointerEvents: "none" },
      box,
    )
    await overlay(
      name,
      () => document.body.append(element),
      () => element.remove(),
    )
  }
  const area = frames()[0].getBoundingClientRect()
  await synthetic(
    { left: `${area.left + 40}px`, top: `${area.top + 40}px`, width: "90px", height: "24px" },
    "small-floating-box",
  )
  const beside = document.createElement("div")
  Object.assign(beside.style, {
    position: "fixed",
    background: "#c00",
    left: "0px",
    top: "0px",
    width: "40px",
    height: "20px",
  })
  document.body.append(beside)
  await sleep(500)
  check("a box beside the page does not hide it", !(await page(key)).hidden)
  beside.remove()

  const openButton = () =>
    document.querySelector<HTMLElement>(".amby-web-tab-bar button:last-of-type")!
  const hover = (element: Element, type: "pointerover" | "pointerout") =>
    element.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: "mouse" }))
  await overlay(
    "tooltip",
    () => hover(openButton(), "pointerover"),
    () => hover(openButton(), "pointerout"),
  )

  // A tab dragged over its own page: the drop zone and the ghost are ordinary HTML.
  const origin0 = tab()!.getBoundingClientRect()
  const start = { clientX: origin0.left + 20, clientY: origin0.top + origin0.height / 2 }
  const pointer = { bubbles: true, button: 0, isPrimary: true, pointerId: 1, pointerType: "mouse" }
  const move = async (clientX: number, clientY: number) => {
    document.dispatchEvent(
      new PointerEvent("pointermove", { ...pointer, buttons: 1, clientX, clientY }),
    )
    await sleep(80)
  }
  await overlay(
    "tab-drag",
    async () => {
      const target = frames()[0].getBoundingClientRect()
      document
        .elementFromPoint(start.clientX, start.clientY)!
        .dispatchEvent(new PointerEvent("pointerdown", { ...pointer, buttons: 1, ...start }))
      await sleep(80)
      await move(start.clientX + 30, start.clientY + 30)
      await move(target.left + target.width / 2, target.top + target.height / 2)
    },
    async () => {
      await move(start.clientX, start.clientY)
      document.dispatchEvent(new PointerEvent("pointerup", { ...pointer, ...start }))
      // The app swallows the click a real release would send; without it the next click is eaten.
      document.body.click()
    },
  )

  // ── Focus ────────────────────────────────────────────────────────────────────
  await probe("focusPage", { tabId: key })
  const focused = (await page(key)).focused
  useOverlaysStore.setState({ quickOpenMode: "new" })
  await sleep(700)
  const afterHide = (await page(key)).focused
  useOverlaysStore.setState({ quickOpenMode: null })
  await sleep(500)
  check("focus leaves a hidden page", focused && !afterHide, { focused, afterHide })

  // ── Layout: sidebar, resize, split, two pages ────────────────────────────────
  const follows = async (name: string) => {
    const passed = await until(name, async () => {
      const all = await facts()
      const r = frames()[0].getBoundingClientRect()
      const p = all.pages[key]
      return (
        !p.hidden &&
        near(p.x, r.x) &&
        near(p.y, r.y) &&
        near(p.width, r.width) &&
        near(p.height, r.height)
      )
    })
    check(name, passed, {
      view: await page(key),
      rect: frames()[0]?.getBoundingClientRect(),
      covering: frames()[0] ? findCovering(frames()[0])?.outerHTML.slice(0, 300) : "no frame",
      notice: notice()?.textContent,
    })
  }
  await probe("resize", { width: 900, height: 640 })
  await sleep(1000)
  // A tooltip the resize brings back would cover the page, rightly: a press dismisses it.
  document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }))
  await follows("follows a window resize")
  await mark("resized-900x640")
  await probe("resize", { width: 1280, height: 820 })
  await sleep(1000)
  await follows("follows the window back")

  useTabsStore.getState().splitPane("horizontal", {
    target: { kind: "web", fileId: `__web__:${origin}/second`, title: "Second" },
  })
  const two = await until("two pages", async () => {
    const all = Object.values((await facts()).pages)
    return all.length === 2 && all.every((p) => !p.hidden)
  })
  const panes = Object.values((await facts()).pages)
  check(
    "two panes show two pages side by side",
    two && Math.abs(panes[0].x - panes[1].x) > 100,
    panes,
  )
  await mark("split")
  const second = tabKey()
  useTabsStore.getState().closeTab(second)
  check(
    "closing a tab destroys its view",
    await until("closed", async () => Object.keys((await facts()).pages).length === 1),
  )
  await sleep(500)

  // ── Tab switch hides, the page keeps its state ───────────────────────────────
  await run(
    key,
    "window.__kept = 1; document.cookie = 'kept=1'; localStorage.setItem('kept', '1'); 0",
  )
  const webKey = tabKey()
  useTabsStore
    .getState()
    .openItem({ kind: "document", fileId: file("Lifecycle.md"), title: "Lifecycle" }, true)
  await sleep(1000)
  const hiddenOnSwitch = (await page(webKey))?.hidden
  useTabsStore.getState().setActiveTabKey(webKey)
  const shownAgain = await until("shown", async () => !(await page(webKey)).hidden)
  const kept = await run<number>(webKey, "window.__kept ?? 0")
  check(
    "tab switch hides and keeps the page",
    hiddenOnSwitch === true && shownAgain && kept === 1,
    { hiddenOnSwitch, shownAgain, kept },
  )

  // ── Address bar, back ────────────────────────────────────────────────────────
  const before = await run<number>(webKey, "history.length")
  const button = () => document.querySelector<HTMLButtonElement>(".amby-web-tab-bar button")!
  const backBefore = !button().disabled
  await run(webKey, "location.href='/second';0")
  check(
    "address bar follows the page",
    await until("address", async () => input().value === `${origin}/second`),
  )
  await until(
    "arrived",
    async () =>
      (await run<string>(webKey, "document.title + document.readyState")) === "Second pagecomplete",
  )
  await waitFor("Back enabled", () => !button().disabled)
  const history = await run<number>(webKey, "history.length")
  button().click()
  const returned = await until("back", async () => (await location()) === `${origin}/`)
  check("back returns", returned, {
    at: await location().catch(String),
    before,
    history,
    backBefore,
  })

  // ── Offline ──────────────────────────────────────────────────────────────────
  // A name that does not resolve fails the way a missing connection does.
  for (const [name, url] of [["unknown host", "https://offline-check.invalid/"]]) {
    input().focus()
    type(url)
    await sleep(100)
    enter()
    const shown = await until(
      name,
      async () => Boolean(notice()) && (await page(webKey)).hidden,
      20000,
    )
    check(`offline notice: ${name}`, shown, { notice: notice()?.textContent })
    await mark("offline")
  }
  input().focus()
  type("file:///etc/hosts")
  await sleep(100)
  enter()
  check(
    "address bar refuses a file address",
    await until("invalid", async () => input().getAttribute("aria-invalid") === "true"),
  )
  input().focus()
  type(`${origin}/`)
  await sleep(100)
  enter()
  check(
    "recovers after a failed load",
    await until(
      "recover",
      async () => !(await page(webKey)).hidden && (await location()) === `${origin}/`,
    ),
  )

  // ── Cost of the detector in the real app ─────────────────────────────────────
  const elements = document.body.getElementsByTagName("*").length
  const started = performance.now()
  for (let i = 0; i < 50; i += 1) findCovering(frames()[0])
  results["detector"] = { elements, msPerRun: (performance.now() - started) / 50 }

  // ── Five pages, then none ────────────────────────────────────────────────────
  useTabsStore.getState().closeTab(webKey)
  const keys: string[] = []
  for (let i = 1; i <= 5; i += 1) {
    await openWebTab(`${origin}/heavy?${i}`)
    keys.push(tabKey())
    await until(
      `heavy ${i}`,
      async () => (await run<string>(tabKey(), "document.readyState")) === "complete",
    )
    await sleep(300)
  }
  check("five pages are kept", Object.keys((await facts()).pages).length === 5)
  const isolated = await run<string>(
    keys[0],
    "document.cookie + '|' + localStorage.getItem('kept')",
  )
  check("cookies and storage outlive a closed page", isolated === "kept=1|1", isolated)
  await mark("memory-5-pages")
  for (const k of keys) useTabsStore.getState().closeTab(k)
  check(
    "all views destroyed",
    await until("none", async () => Object.keys((await facts()).pages).length === 0),
  )
  await mark("memory-closed")

  // ── History, and clearing with no tab open ───────────────────────────────────
  const visited = (await listWebHistory()).entries
  check(
    "visited pages are recorded with their titles",
    visited.some((e) => e.address === `${origin}/second` && e.title === "Second page") &&
      visited.some((e) => e.title === "Heavy /heavy?5"),
    visited.map((e) => [e.address, e.title]),
  )
  useOverlaysStore.getState().openSettings({ section: "modules", moduleId: "browser" })
  await sleep(1500)
  await mark("browser-settings")
  useOverlaysStore.getState().setSettingsOpen(false)
  await sleep(500)
  const stored = async () => {
    await openWebTab(`${origin}/`)
    const opened = tabKey()
    await until(
      "loaded",
      async () => (await run<string>(opened, "document.readyState")) === "complete",
    )
    const value = await run<string>(opened, "document.cookie + '|' + localStorage.getItem('kept')")
    useTabsStore.getState().closeTab(opened)
    await until("none", async () => Object.keys((await facts()).pages).length === 0)
    return value
  }
  const cleared = (what: "cache" | "siteData") =>
    clearWebData(what).then(
      () => "cleared",
      (error: unknown) => String(error),
    )
  const cacheResult = await cleared("cache")
  const afterCache = await stored()
  check(
    "clearing the cache keeps cookies and storage",
    cacheResult === "cleared" && afterCache === "kept=1|1",
    { cacheResult, afterCache },
  )
  const siteResult = await cleared("siteData")
  const afterSite = await stored()
  check(
    "clearing site data removes cookies and storage",
    siteResult === "cleared" && afterSite === "|null",
    { siteResult, afterSite },
  )
  check(
    "clearing the web store keeps the application's own",
    Boolean(useVaultStore.getState().vault) && Boolean(moduleHost.tabKinds.get("web")),
  )

  // ── Disabling the browser closes its open and pinned tabs ────────────────────
  await openWebTab(`${origin}/`)
  await waitForAsync(async () => Boolean(await page()))
  useTabsStore.getState().setTabPinned(tabKey(), true)
  await setBrowserEnabled(false)
  check(
    "disabling closes pinned web tabs",
    useTabsStore.getState().tabs.every((tab) => tab.kind !== "web"),
  )
  await disabledBrowserCheck(`${origin}/`)
  await setBrowserEnabled(true)

  // ── Vault switch destroys ────────────────────────────────────────────────────
  await openWebTab(`${origin}/`)
  await until("opened", async () => Object.keys((await facts()).pages).length === 1)
  // The flag every vault switch raises first (use-vault-data.ts); a real switch needs the picker.
  useVaultStore.setState({ switching: true })
  check(
    "vault switch destroys the view",
    await until("switched", async () => Object.keys((await facts()).pages).length === 0),
  )
  useVaultStore.setState({ switching: false })
  useTabsStore.getState().closeAllTabs()
  await sleep(500)

  // ── Quit at once after typing, with a web page open ──────────────────────────
  const row = await waitFor("the note in the tree", () =>
    Array.from(document.querySelectorAll<HTMLElement>("[data-tree-item-id]")).find((element) =>
      element.textContent?.includes("Lifecycle"),
    ),
  )
  row.click()
  const editor = await waitFor("the editor", () =>
    document.querySelector<HTMLElement>(".ProseMirror[contenteditable='true']"),
  )
  await sleep(1000)
  useTabsStore.getState().splitPane("horizontal", {
    target: { kind: "web", fileId: `__web__:${origin}/`, title: "Web" },
  })
  await until("page beside the note", async () => Object.keys((await facts()).pages).length === 1)
  await sleep(1000)
  await mark("note-and-page")
  await mark("report", JSON.stringify({ failures, results }, null, 2))
  editor.focus()
  document.execCommand("insertText", false, "typed just before quitting ")
  await emit("amby:web-probe", { kind: "quit", number: 0 })
}

void scenario().catch(async (error: unknown) => {
  await writeFile(
    file("shot-state.json"),
    JSON.stringify({
      step: ++step,
      name: "failed",
      message: `${String(error)}\n${JSON.stringify(results)}`,
    }),
  )
})
