// @vitest-environment happy-dom
import { describe, expect, it } from "vitest"

import { prepareGithubReadme } from "./readme-html"

const parse = (html: string) => {
  const host = document.createElement("div")
  host.innerHTML = prepareGithubReadme(html, "alice/kanban")
  return host
}

describe("prepareGithubReadme", () => {
  it("keeps GitHub's structure: headings, tables, code and details", () => {
    const host = parse(
      '<div class="markdown-heading"><h2 class="heading-element">Usage</h2></div><table><tr><td colspan="2">x</td></tr></table><pre><span class="pl-k">const</span></pre><details open><summary>More</summary>y</details>',
    )
    expect(host.querySelector("h2")?.textContent).toBe("Usage")
    expect(host.querySelector("td")?.getAttribute("colspan")).toBe("2")
    expect(host.querySelector(".pl-k")?.textContent).toBe("const")
    expect(host.querySelector("details")?.hasAttribute("open")).toBe(true)
  })

  it("removes active content and event handlers", () => {
    const host = parse(
      '<script>alert(1)</script><iframe></iframe><p onclick="x()" style="color:red">hi</p><form><button>b</button></form>',
    )
    expect(host.querySelector("script, iframe, form, button")).toBeNull()
    const p = host.querySelector("p")!
    expect(p.getAttribute("onclick")).toBeNull()
    expect(p.getAttribute("style")).toBeNull()
  })

  it("moves images to data-readme-src with absolute addresses", () => {
    const host = parse(
      '<img src="docs/shot.png" alt="Board"><img src="https://camo.githubusercontent.com/a" width="120"><img src="javascript:x">',
    )
    const [relative, camo, unsafe] = Array.from(host.querySelectorAll("img"))
    expect(relative.getAttribute("src")).toBeNull()
    expect(relative.getAttribute("data-readme-src")).toBe(
      "https://raw.githubusercontent.com/alice/kanban/HEAD/docs/shot.png",
    )
    expect(relative.getAttribute("alt")).toBe("Board")
    expect(camo.getAttribute("data-readme-src")).toBe("https://camo.githubusercontent.com/a")
    expect(camo.getAttribute("width")).toBe("120")
    expect(unsafe.getAttribute("data-readme-src")).toBeNull()
  })

  it("makes links absolute, keeps in-page anchors and drops unsafe links", () => {
    const host = parse(
      '<a href="docs/usage.md">docs</a><a href="https://example.com">site</a><a href="javascript:alert(1)">bad</a><a href="#install">top</a>',
    )
    const [docs, site, bad, anchor] = Array.from(host.querySelectorAll("a"))
    expect(docs.getAttribute("href")).toBe(
      "https://github.com/alice/kanban/blob/HEAD/docs/usage.md",
    )
    expect(site.hasAttribute("data-readme-link")).toBe(true)
    expect(bad.hasAttribute("href")).toBe(false)
    expect(anchor.getAttribute("data-readme-anchor")).toBe("install")
    expect(anchor.hasAttribute("href")).toBe(false)
  })

  it("turns task-list checkboxes into inert marks", () => {
    const host = parse('<ul><li><input type="checkbox" checked disabled> done</li></ul>')
    expect(host.querySelector("input")).toBeNull()
    expect(host.textContent).toContain("☑")
  })
})
