import { describe, expect, it } from "vitest"

import { renderPluginReadme } from "./readme-html"

describe("renderPluginReadme", () => {
  it("escapes raw HTML and scripts", () => {
    const html = renderPluginReadme('<script>alert(1)</script>\n\n<img src=x onerror="x()">', "a/b")
    expect(html).not.toContain("<script")
    expect(html).not.toContain("<img")
    expect(html).toContain("&lt;script&gt;")
  })

  it("replaces images with their alt text", () => {
    const html = renderPluginReadme("![Screenshot of the board](https://x.test/a.png)", "a/b")
    expect(html).not.toContain("<img")
    expect(html).toContain("Screenshot of the board")
  })

  it("makes relative links absolute on GitHub and drops unsafe ones", () => {
    const html = renderPluginReadme(
      "[docs](docs/usage.md) [site](https://example.com) [bad](javascript:alert(1)) [top](#intro)",
      "alice/kanban",
    )
    expect(html).toContain('href="https://github.com/alice/kanban/blob/HEAD/docs/usage.md"')
    expect(html).toContain('href="https://example.com/"')
    expect(html).not.toContain('href="javascript:')
    expect(html).not.toContain('href="#intro"')
  })
})
