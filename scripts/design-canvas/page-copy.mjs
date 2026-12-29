// Runs inside the page: returns the current screen as static markup and the CSS it needs.
// Media queries and viewport units are resolved here, because a canvas artboard is not the viewport.
export function inPage([vw, vh]) {
  const fix = (s) =>
    s
      .replace(/(^|[\s,>+~(])(:root|html)(?![\w-])/g, "$1.amby-root")
      .replace(/(^|[\s,>+~(])body(?![\w-])/g, "$1.amby-body")
  const units = (s) =>
    s.replace(
      /(?<![\w-])(-?\d*\.?\d+)[dsl]?v(h|w)\b/g,
      (m, n, a) => (n * (a === "h" ? vh : vw)) / 100 + "px",
    )
  const walk = (r) => {
    const kids = () => [...r.cssRules].map(walk).join("\n")
    if (r.constructor.name === "CSSMediaRule" || (r.media && r.cssRules))
      return matchMedia(r.media.mediaText).matches ? kids() : ""
    if (r.selectorText !== undefined)
      return `${fix(r.selectorText)}{${units(r.style.cssText)}${r.cssRules?.length ? kids() : ""}}`
    if (r.cssRules && !/^@(keyframes|-webkit-keyframes|font-face|property)/.test(r.cssText))
      return `${r.cssText.slice(0, r.cssText.indexOf("{"))}{${kids()}}`
    if (r.style && !r.cssText.startsWith("@")) return units(r.style.cssText)
    return r.cssText
  }
  const css = [...document.styleSheets].map((s) => [...s.cssRules].map(walk).join("\n")).join("\n")
  const clean = (src) => {
    if (src.nodeType === 3) return document.createTextNode(src.data)
    if (src.nodeType !== 1 || /^(SCRIPT|STYLE|NOSCRIPT|IFRAME)$/.test(src.tagName)) return null
    if (getComputedStyle(src).display === "none") return null
    const el = src.cloneNode(false)
    for (const a of [...el.attributes])
      if (/^on|^contenteditable$|^autofocus$/.test(a.name)) el.removeAttribute(a.name)
    if (src.tagName === "INPUT") {
      el.setAttribute("value", src.value)
      if (src.checked) el.setAttribute("checked", "")
      else el.removeAttribute("checked")
    }
    for (const c of src.childNodes) {
      const n = clean(c)
      if (n) el.appendChild(n)
    }
    if (src.tagName === "TEXTAREA") el.textContent = src.value
    return el
  }
  const h = document.documentElement,
    b = document.body
  const wrap = (tag, from, extra) => {
    const d = document.createElement("div")
    for (const a of [...from.attributes]) d.setAttribute(a.name, a.value)
    d.className = (from.getAttribute("class") || "") + " " + extra
    return d
  }
  const root = wrap("div", h, "amby-root"),
    body = wrap("div", b, "amby-body")
  root.removeAttribute("lang")
  root.style.cssText += `;width:${vw}px;height:${vh}px;overflow:hidden;position:relative;transform:translateZ(0)`
  body.style.cssText += `;width:${vw}px;height:${vh}px;position:relative`
  for (const c of b.childNodes) {
    const n = clean(c)
    if (n) body.appendChild(n)
  }
  root.appendChild(body)
  return { css, html: root.outerHTML }
}
