// Injected only into a disposable measurement build. The fixture uses English.
/* global document, performance, requestAnimationFrame, setTimeout, PointerEvent, KeyboardEvent */
import { emit } from "@tauri-apps/api/event"
const query = (s) => document.querySelector(s)
const visible = (s) =>
  [...document.querySelectorAll(s)].find((node) => node.getClientRects().length)
const delay = (ms) => new Promise((r) => setTimeout(r, ms))
const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
const result = {}
let stage = "starting"
const wait = async (name, find) => {
  stage = name
  const start = performance.now()
  while (performance.now() - start < 8000) {
    const found = find()
    if (found) return found
    await delay(12)
  }
  throw Error("timeout " + name)
}
const select = (s, re) =>
  [...document.querySelectorAll(s)].find(
    (e) =>
      e.getClientRects().length &&
      re.test((e.getAttribute("aria-label") || e.title || e.innerText || "").trim()),
  )
const row = () => select("[role=treeitem]", /StartupFixture/)
const editor = () => visible(".ProseMirror[contenteditable=true]")
const clickMenu = async () => {
  const menu = await wait("more", () => select("button", /^More actions$/))
  menu.dispatchEvent(
    new PointerEvent("pointerdown", { button: 0, pointerType: "mouse", bubbles: true }),
  )
  await delay(60)
  if (!query("[role=menuitem]")) menu.click()
}
const run = async () => {
  const first = await wait("shell", row)
  result.shell = Date.now()
  first.click()
  await wait("editor", editor)
  result.editable = Date.now()
  await delay(400)
  const icon = await wait("icon", () => select("button", /^Change icon$/))
  let start = performance.now()
  icon.click()
  await wait("picker", () => visible(".amby-emoji-picker-panel [data-amby-emoji-picker]"))
  await frame()
  result.picker = performance.now() - start
  document.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true }),
  )
  await delay(150)
  if (visible(".amby-emoji-picker-panel")) icon.click()
  await delay(100)
  await clickMenu()
  const source = await wait("source action", () => select("[role=menuitem]", /^Source code/))
  start = performance.now()
  source.click()
  const cm = await wait("source", () => visible(".cm-editor .cm-content[contenteditable=true]"))
  await frame()
  result.source = performance.now() - start
  await delay(200)
  cm.focus()
  start = performance.now()
  document.execCommand("insertText", false, "M0sample")
  await wait("typing", () => cm.textContent.includes("M0sample"))
  await frame()
  result.type = performance.now() - start
  await delay(1500)
  const close = await wait("close", () => select("[data-tab-item-key] button", /^Close tab/))
  close.click()
  await wait("closed", () => !visible(".cm-editor"))
  await delay(1000)
  const reopen = await wait("reopen", row)
  start = performance.now()
  reopen.click()
  await wait("warm", () => editor() || visible(".cm-editor .cm-content"))
  await frame()
  result.warm = performance.now() - start
  const last = await wait("close again", () => select("[data-tab-item-key] button", /^Close tab/))
  last.click()
  await wait("closed again", () => !visible(".cm-editor,.ProseMirror"))
  await delay(1200)
  result.ok = true
}
run()
  .catch(() => {
    result.failed = stage
  })
  .finally(() => emit("amby:startup-sample", result))
