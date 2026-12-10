/**
 * Prepares a README that GitHub rendered (`application/vnd.github.html`) for the store's
 * details pane. GitHub has already sanitized it; this is a second, local pass because the
 * HTML comes from the network:
 * - active and embedding elements are removed, and only presentational attributes are kept;
 * - links become absolute http(s) URLs (opened in the browser) or in-page anchors;
 * - images keep their absolute address in `data-readme-src`. The pane loads each one through
 *   the desktop backend as a `data:` URL, so the CSP stays closed to remote images.
 */
const REMOVED_ELEMENTS =
  "script, style, link, meta, base, iframe, frame, frameset, object, embed, form, input, button, textarea, select, option, template, noscript, svg, math, video, audio, source, track, canvas, dialog"

const KEPT_ATTRIBUTES = new Set([
  "href",
  "alt",
  "title",
  "width",
  "height",
  "align",
  "colspan",
  "rowspan",
  "open",
  "class",
  "id",
  "dir",
  "lang",
  "start",
  "type",
  "checked",
  "disabled",
  "datetime",
])

export function prepareGithubReadme(html: string, repo: string): string {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, "text/html")
  const body = doc.body
  const blobBase = `https://github.com/${repo}/blob/HEAD/`
  const rawBase = `https://raw.githubusercontent.com/${repo}/HEAD/`

  for (const element of Array.from(body.querySelectorAll(REMOVED_ELEMENTS))) {
    // Task-list checkboxes stay as a plain, inert mark.
    if (element instanceof HTMLInputElement && element.type === "checkbox") {
      element.replaceWith(doc.createTextNode(element.checked ? "☑ " : "☐ "))
    } else {
      element.remove()
    }
  }

  for (const element of Array.from(body.querySelectorAll("*"))) {
    const src = element.tagName === "IMG" ? element.getAttribute("src") : null
    for (const { name } of Array.from(element.attributes)) {
      if (!KEPT_ATTRIBUTES.has(name.toLowerCase())) element.removeAttribute(name)
    }
    if (element.tagName === "IMG") {
      const absolute = src ? absoluteHttpUrl(src, rawBase) : null
      if (absolute) element.setAttribute("data-readme-src", absolute)
      element.setAttribute("loading", "lazy")
    }
    if (element.tagName === "A") {
      const href = element.getAttribute("href") ?? ""
      if (href.startsWith("#")) {
        element.setAttribute("data-readme-anchor", href.slice(1))
        element.removeAttribute("href")
      } else {
        const absolute = absoluteHttpUrl(href, blobBase)
        if (absolute) {
          element.setAttribute("href", absolute)
          element.setAttribute("data-readme-link", "")
        } else {
          element.removeAttribute("href")
        }
      }
    }
  }

  return body.innerHTML
}

function absoluteHttpUrl(value: string, base: string): string | null {
  if (!value) return null
  try {
    const url = new URL(value, base)
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null
  } catch {
    return null
  }
}
