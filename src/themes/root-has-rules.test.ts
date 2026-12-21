import { readFileSync, readdirSync } from "node:fs"
import { describe, expect, it } from "vitest"

const dir = new URL("./", import.meta.url)

// Allowed exceptions: a root-level :has() restyles the whole document whenever any element is
// inserted or removed (about 90 ms in a 10,000-block note while typing). The dock strip rules
// cost about 1 ms, so they stay as they are. Entries are "file: selector start".
const ALLOWED = [
  'areas/window-chrome.css: html[data-native-glass="true"]:has([data-dock-strip="left"]',
  'areas/window-chrome.css: html[data-native-glass="true"]:has([data-dock-strip="right"]',
  'areas/window-chrome.css: html:has([data-dock-strip="left"]',
  'areas/window-chrome.css: html:has([data-dock-strip="right"]',
]

/** Every `:has(` whose subject compound is html, body or :root, with or without attributes. */
function rootHasSubjects(css: string): string[] {
  const found: string[] = []
  const re =
    /(?:^|[\s,{}>+~])((?:html|body|:root)(?:\[[^\]]*\]|[.#:][\w-]+(?:\([^)]*\))?)*):has\(/gu
  for (const match of css.matchAll(re)) {
    const start = (match.index ?? 0) + match[0].length - match[1].length - ":has(".length
    found.push(css.slice(start, start + 120).replace(/\s+/gu, " "))
  }
  return found
}

describe("theme root :has() rules", () => {
  it("never use html, body or :root as the subject of :has()", () => {
    const offenders: string[] = []
    const files = readdirSync(dir, { recursive: true })
      .map((name) => String(name).replace(/\\/gu, "/"))
      .filter((name) => name.endsWith(".css"))
      .sort()
    for (const file of files) {
      const css = readFileSync(new URL(file, dir), "utf8").replace(/\/\*[\s\S]*?\*\//gu, "")
      for (const subject of rootHasSubjects(css)) {
        const key = `${file}: ${subject}`
        if (!ALLOWED.some((allowed) => key.startsWith(allowed))) offenders.push(key)
      }
    }
    expect(offenders).toEqual([])
  })

  it("every allowed exception still exists", () => {
    const css = readFileSync(new URL("areas/window-chrome.css", dir), "utf8")
    const subjects = rootHasSubjects(css).map((s) => `areas/window-chrome.css: ${s}`)
    for (const allowed of ALLOWED) {
      expect(subjects.some((s) => s.startsWith(allowed))).toBe(true)
    }
  })

  // scripts/postcss-density-scale.mjs adds `html[data-density="compact"]` in front of a selector. In
  // front of another `html` compound the rule would match nothing, so the phone marker is on body.
  it("keeps the phone marker usable behind the compact density prefix", () => {
    const css = readFileSync(new URL("areas/mobile.css", dir), "utf8")
    expect(css).toContain("body[data-mobile-root]")
    expect(css).not.toMatch(/html\[data-mobile-root\]/u)
  })
})
