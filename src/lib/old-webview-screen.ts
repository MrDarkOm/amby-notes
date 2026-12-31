// What an Android phone shows when its system web view is too old to run Amby. The application code
// does not even parse there, so without this the window stays black. vite.config.ts adds the script to
// index.html of the Android build only, before the application code.
import { de } from "../locales/de"
import { en } from "../locales/en"
import { es } from "../locales/es"
import { fr } from "../locales/fr"
import { it } from "../locales/it"
import { ja } from "../locales/ja"
import { ko } from "../locales/ko"
import { pl } from "../locales/pl"
import { ptBR } from "../locales/pt-BR"
import { ru } from "../locales/ru"
import { tr } from "../locales/tr"
import { uk } from "../locales/uk"
import { zhCN } from "../locales/zh-CN"

type Message = { title: string; line: string; safe: string }

export function oldWebViewMessages(): Record<string, Message> {
  const languages = { de, en, es, fr, it, ja, ko, pl, "pt-BR": ptBR, ru, tr, uk, "zh-CN": zhCN }
  return Object.fromEntries(
    Object.entries(languages).map(([code, { startup }]) => [code, startup.oldWebView]),
  )
}

/**
 * Runs in the old web view itself, so it is written in ES5 and is not compiled. `color-mix` came with
 * Chromium 111, the oldest engine the build (Vite's default target) and the styles are made for.
 */
export function oldWebViewScript(): string {
  return `;(function () {
  if (window.CSS && window.CSS.supports("color", "color-mix(in srgb, red, blue)")) return
  var messages = ${JSON.stringify(oldWebViewMessages())}
  var phone = String(navigator.language || "en")
  var code = "en"
  for (var key in messages) {
    if (key.split("-")[0] === phone.split("-")[0].toLowerCase()) code = key
  }
  document.documentElement.lang = code
  var root = document.getElementById("root")
  root.setAttribute("style", "box-sizing:border-box;min-height:100vh;padding:96px 24px 48px;font:17px/1.5 sans-serif;background:#1c1c1e;color:#f2f2f7")
  function add(tag, text, style) {
    var element = document.createElement(tag)
    element.textContent = text
    element.setAttribute("style", style)
    root.appendChild(element)
  }
  add("h1", messages[code].title, "margin:0 0 16px;font-size:24px;line-height:1.3")
  add("p", messages[code].line, "margin:0 0 16px")
  add("p", messages[code].safe, "margin:0;color:#aeaeb2")
  document.body.style.margin = "0"
  window.stop()
})()
`
}
