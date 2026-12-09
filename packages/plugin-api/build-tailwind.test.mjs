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
