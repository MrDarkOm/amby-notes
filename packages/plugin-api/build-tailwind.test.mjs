import assert from "node:assert/strict"
import test from "node:test"
import { buildTailwindUtilities } from "./build-tailwind.mjs"

test("buildTailwindUtilities resets default Tailwind palette and emits Amby v2 token utilities", async () => {
  const css = await buildTailwindUtilities({
    pluginId: "example.tokens",
    content: [
      {
        raw: "bg-red-500 text-white bg-slate-200 bg-surface-raised text-fg-muted border-line bg-accent/20",
      },
    ],
  })

  // Default Tailwind palette classes must generate no rules after `--color-*: initial;`.
  assert.doesNotMatch(css, /\.bg-red-500\b/u)
  assert.doesNotMatch(css, /\.text-white\b/u)
  assert.doesNotMatch(css, /\.bg-slate-200\b/u)

  // Semantic Amby tokens must generate rules reading live CSS custom properties (plain @theme).
  assert.match(css, /\.bg-surface-raised\b/u)
  assert.match(css, /var\(--color-surface-raised\b/u)
  assert.match(css, /\.text-fg-muted\b/u)
  assert.match(css, /var\(--color-fg-muted\b/u)
  assert.match(css, /\.border-line\b/u)
  assert.match(css, /var\(--color-line\b/u)
  assert.match(css, /\.bg-accent\\\/20\b/u)
})

test("scopes selector lists and variants, while preserving at-rules and stripping important", async () => {
  const css = await buildTailwindUtilities({
    pluginId: "example.tokens",
    content: [
      {
        raw: "w-full! hover:flex sm:hidden dark:block supports-grid:grid [&_span]:block before:block",
      },
    ],
  })
  const scope = ':where([data-amby-plugin="example.tokens"], [data-amby-plugin="example.tokens"] *)'
  assert.ok(css.includes(scope))
  for (const selector of [
    ".w-full\\!",
    ".hover\\:flex",
    ".sm\\:hidden",
    ".dark\\:block",
    ".supports-grid\\:grid",
    "span",
    ".before\\:block",
  ]) {
    assert.ok(
      css.split("\n").some((line) => line.includes(selector) && line.includes(scope)),
      selector,
    )
  }
  assert.ok(
    css.includes(`.before\\:block${scope}:before`) ||
      css.includes(`.before\\:block${scope}::before`),
  )
  assert.match(css, /:where\(\.dark, \.dark \*\)/u)
  assert.match(css, /@media/u)
  assert.match(css, /@supports/u)
  assert.doesNotMatch(css, /!important/u)
})

test("empty or unknown candidates produce no stylesheet", async () => {
  assert.equal(await buildTailwindUtilities({ pluginId: "example.empty", content: [] }), "")
  assert.equal(
    await buildTailwindUtilities({ pluginId: "example.empty", content: [{ raw: "bg-red-500" }] }),
    "",
  )
})

test("plugin @theme declarations generate utilities that read live token values", async () => {
  const css = await buildTailwindUtilities({
    pluginId: "example.tokens",
    content: [{ raw: "bg-plugin-example-tokens-card" }],
    themeCss: "@theme { --color-plugin-example-tokens-card: transparent; }",
  })
  assert.match(css, /background-color: var\(--color-plugin-example-tokens-card, transparent\)/u)
  assert.doesNotMatch(css, /--color-plugin-example-tokens-card:/u)
})

test("emits the shadow steps and named z layers and drops the default shadow sizes", async () => {
  const css = await buildTailwindUtilities({
    pluginId: "example.tokens",
    content: [{ raw: "shadow-3 shadow-md z-popover z-drag z-50" }],
  })

  assert.match(css, /\.shadow-3\b/u)
  assert.match(css, /\.shadow-3\b[^}]*0 10px 15px -3px/u)
  assert.doesNotMatch(css, /\.shadow-md\b/u)
  assert.match(css, /\.z-popover\b[^}]*var\(--z-popover\)/u)
  assert.match(css, /\.z-drag\b[^}]*var\(--z-drag\)/u)
})
