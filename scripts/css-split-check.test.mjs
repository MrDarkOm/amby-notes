import assert from "node:assert/strict"
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"

import { compareCss, resolveCssEntry } from "./css-split-check.mjs"

test("passes on an identical pure split with comments and whitespace differences", () => {
  const oldCss = `
@layer base {
  :root {
    --bg: #fff;
    --space-md: 12px;
  }
  button {
    cursor: pointer;
  }
}
.card {
  padding: var(--space-md);
  background: var(--bg);
}
.card-title {
  font-weight: 600;
}
`
  const newSources = [
    {
      file: "tokens/color.css",
      css: `
@layer base {
  :root {
    --bg: #fff;
  }
}
`,
    },
    {
      file: "tokens/space.css",
      css: `
@layer base {
  :root {
    --space-md: 12px;
  }
}
`,
    },
    {
      file: "base/reset.css",
      css: `
@layer base {
  button { cursor: pointer; }
}
`,
    },
    {
      file: "components/card.css",
      css: `
/* Moved card rules */
.card {
  padding: var(--space-md);
  background: var(--bg);
}
.card-title {
  font-weight: 600;
}
`,
    },
  ]

  const result = compareCss(oldCss, newSources)
  assert.equal(result.ok, true)
  assert.deepEqual(result.missingRules, [])
  assert.deepEqual(result.extraRules, [])
  assert.deepEqual(result.missingCustomProps, [])
  assert.deepEqual(result.extraCustomProps, [])
  assert.deepEqual(result.changedCustomProps, [])
  assert.deepEqual(result.orderSensitivePairs, [])
})

test("fails when a rule is lost or edited during the split", () => {
  const oldCss = `
.alpha {
  color: red;
}
.beta {
  color: blue;
}
`
  const newCss = `
.alpha {
  color: red;
}
`
  const result = compareCss(oldCss, [{ file: "areas/a.css", css: newCss }])
  assert.equal(result.ok, false)
  assert.equal(result.missingRules.length, 1)
  assert.equal(result.missingRules[0].selector, ".beta")
})

test("reports a swapped conflicting pair with equal specificity, common property, and shared rightmost token", () => {
  const oldCss = `
.btn.primary {
  background-color: blue;
  color: white;
}
.btn.danger {
  background-color: red;
}
`
  const newCss = `
.btn.danger {
  background-color: red;
}
.btn.primary {
  background-color: blue;
  color: white;
}
`
  const result = compareCss(oldCss, [{ file: "components/btn.css", css: newCss }])
  assert.equal(result.ok, false)
  assert.deepEqual(result.missingRules, [])
  assert.deepEqual(result.extraRules, [])
  assert.equal(result.orderSensitivePairs.length, 1)
  assert.equal(result.orderSensitivePairs[0].firstSelector, ".btn.primary")
  assert.equal(result.orderSensitivePairs[0].secondSelector, ".btn.danger")
  assert.deepEqual(result.orderSensitivePairs[0].sharedProperties, ["background-color"])
  assert.deepEqual(result.orderSensitivePairs[0].sharedTokens, [".btn"])
})

test("does not flag swapped rules that differ in layer, at-rule, specificity, property, or rightmost token", () => {
  const oldCss = `
@layer base {
  .item { color: black; }
}
.item { color: blue; }
.item.special { color: green; }
.other { color: purple; }
.box { margin: 4px; }
.box.padded { padding: 8px; }
@media (max-width: 600px) {
  .item { color: orange; }
}
`
  const newCss = `
@media (max-width: 600px) {
  .item { color: orange; }
}
.box.padded { padding: 8px; }
.box { margin: 4px; }
.other { color: purple; }
.item.special { color: green; }
.item { color: blue; }
@layer base {
  .item { color: black; }
}
`
  const result = compareCss(oldCss, [{ file: "areas/all.css", css: newCss }])
  assert.equal(result.ok, true)
  assert.deepEqual(result.orderSensitivePairs, [])
})

test("detects shorthand/longhand overlap and custom-property override conflicts", () => {
  const oldCss = `
:root {
  --accent: #111;
}
:root {
  --accent: #222;
}
.panel.compact {
  padding: 8px;
}
.panel.wide {
  padding-left: 16px;
}
`
  const newCss = `
:root {
  --accent: #222;
}
.panel.wide {
  padding-left: 16px;
}
.panel.compact {
  padding: 8px;
}
`
  const result = compareCss(oldCss, [{ file: "areas/panel.css", css: newCss }])
  assert.equal(result.ok, false)
  assert.equal(result.changedCustomProps.length, 0)
  assert.equal(result.overriddenCustomProps.length, 1)
  assert.equal(result.overriddenCustomProps[0].prop, "--accent")
  assert.equal(result.overriddenCustomProps[0].overriddenValue, "#111")
  assert.equal(result.overriddenCustomProps[0].keptValue, "#222")
  assert.equal(result.orderSensitivePairs.length, 1)
  assert.equal(result.orderSensitivePairs[0].firstSelector, ".panel.compact")
  assert.equal(result.orderSensitivePairs[0].secondSelector, ".panel.wide")
})

test("resolveCssEntry follows local @import statements in order and skips external imports", () => {
  const dir = mkdtempSync(join(tmpdir(), "css-split-check-"))
  try {
    mkdirSync(join(dir, "tokens"))
    mkdirSync(join(dir, "areas"))
    writeFileSync(
      join(dir, "index.css"),
      `
@layer theme, base, components, plugins, utilities;
@import "tailwindcss" source(none);
@import "../../packages/plugin-api/theme.css";
@source "../../index.html";
@import "./tokens/color.css";
@import "./areas/main.css";
`,
    )
    writeFileSync(join(dir, "tokens/color.css"), ":root { --c: #000; }\n")
    writeFileSync(join(dir, "areas/main.css"), ".main { color: var(--c); }\n")

    const sources = resolveCssEntry(join(dir, "index.css"))
    assert.equal(sources.length, 2)
    assert.match(sources[0].file, /tokens\/color\.css$/)
    assert.match(sources[1].file, /areas\/main\.css$/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
