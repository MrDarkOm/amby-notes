// @vitest-environment happy-dom
// The page an Android phone shows when its system web view is too old to run Amby.
import { beforeEach, expect, it, vi } from "vitest"
import { SUPPORTED_LANGUAGES } from "@/locales/resources"
import { oldWebViewMessages, oldWebViewScript } from "./old-webview-screen"

const stop = vi.fn()

function run(modern: boolean, language: string) {
  new Function("window", "document", "navigator", oldWebViewScript())(
    { CSS: { supports: () => modern }, stop },
    document,
    { language },
  )
}

beforeEach(() => {
  document.body.innerHTML = '<div id="root"></div>'
  document.documentElement.lang = "en"
  stop.mockClear()
})

it("does nothing in a web view that can run Amby", () => {
  run(true, "en-US")
  expect(document.body.innerHTML).toBe('<div id="root"></div>')
  expect(stop).not.toHaveBeenCalled()
})

it.each([
  ["ru-RU", "ru"],
  ["pt-PT", "pt-BR"],
  ["zh-TW", "zh-CN"],
  ["de", "de"],
  ["sv-SE", "en"],
])("explains itself in the language of the phone: %s", (phone, expected) => {
  run(false, phone)
  const { title, line, safe } = oldWebViewMessages()[expected]!
  expect(document.querySelector("h1")!.textContent).toBe(title)
  expect(document.body.textContent).toBe(title + line + safe)
  expect(document.documentElement.lang).toBe(expected)
  expect(stop).toHaveBeenCalledTimes(1)
})

it("has every language and names the component to update", () => {
  const messages = oldWebViewMessages()
  expect(Object.keys(messages).sort()).toEqual(SUPPORTED_LANGUAGES.map(({ code }) => code).sort())
  for (const { line } of Object.values(messages)) expect(line).toContain("Android System WebView")
})

it("uses only syntax that the oldest supported web view reads", () => {
  const code = oldWebViewScript().replace(/"(?:[^"\\]|\\.)*"/g, '""')
  expect(code).not.toMatch(/=>|`|\?\.|\?\?|\b(?:const|let|class|async)\b|\.\.\./)
})
