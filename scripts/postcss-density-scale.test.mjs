import assert from "node:assert/strict"
import test from "node:test"
import postcss from "postcss"

import { densityScalePlugin } from "./postcss-density-scale.mjs"

async function transform(css) {
  const result = await postcss([densityScalePlugin()]).process(css, { from: undefined })
  return result.css
}

test("scales positive Tailwind 4 calc(var(--spacing) * n) utilities with minimum floor", async () => {
  const css = await transform(`
    @layer utilities {
      .p-3 {
        padding: calc(var(--spacing) * 3);
      }
      .gap-2 {
        gap: calc(var(--spacing) * 2);
      }
      .mt-4 {
        margin-top: calc(var(--spacing) * 4);
      }
    }
  `)

  assert.match(
    css,
    /html\[data-density="compact"\] \.p-3\s*\{\s*padding:\s*max\(var\(--app-density-padding-min, 0\.25rem\), calc\(\(calc\(var\(--spacing\) \* 3\)\) \* var\(--app-density-spacing-scale, 0\.5\)\)\)/,
  )
  assert.match(
    css,
    /html\[data-density="compact"\] \.gap-2\s*\{\s*gap:\s*max\(var\(--app-density-gap-min, 0\.25rem\), calc\(\(calc\(var\(--spacing\) \* 2\)\) \* var\(--app-density-spacing-scale, 0\.5\)\)\)/,
  )
  assert.match(
    css,
    /html\[data-density="compact"\] \.mt-4\s*\{\s*margin-top:\s*max\(var\(--app-density-margin-min, 0\.125rem\), calc\(\(calc\(var\(--spacing\) \* 4\)\) \* var\(--app-density-spacing-scale, 0\.5\)\)\)/,
  )
})

test("scales negative Tailwind 4 calc(var(--spacing) * -n) and calc(len * -1) margins without clamping to positive minimum", async () => {
  const css = await transform(`
    @layer utilities {
      .-mt-2 {
        margin-top: calc(var(--spacing) * -2);
      }
      .-mt-\\[10px\\] {
        margin-top: calc(10px * -1);
      }
      .-ml-1 {
        margin-left: -0.25rem;
      }
    }
  `)

  assert.match(
    css,
    /html\[data-density="compact"\] \.-mt-2\s*\{\s*margin-top:\s*calc\(\(calc\(var\(--spacing\) \* -2\)\) \* var\(--app-density-spacing-scale, 0\.5\)\)/,
  )
  assert.doesNotMatch(css, /html\[data-density="compact"\] \.-mt-2\s*\{\s*margin-top:\s*max\(/)

  assert.match(
    css,
    /html\[data-density="compact"\] \.-mt-\\\[10px\\\]\s*\{\s*margin-top:\s*calc\(\(calc\(10px \* -1\)\) \* var\(--app-density-spacing-scale, 0\.5\)\)/,
  )
  assert.doesNotMatch(
    css,
    /html\[data-density="compact"\] \.-mt-\\\[10px\\\]\s*\{\s*margin-top:\s*max\(/,
  )

  assert.match(
    css,
    /html\[data-density="compact"\] \.-ml-1\s*\{\s*margin-left:\s*calc\(\(-0\.25rem\) \* var\(--app-density-spacing-scale, 0\.5\)\)/,
  )
})

test("preserves zero and keyword spacing values unchanged", async () => {
  const css = await transform(`
    .box {
      margin: 0 auto;
      padding: 0px 1rem;
    }
  `)

  assert.match(
    css,
    /html\[data-density="compact"\] \.box\s*\{\s*margin:\s*0 auto;\s*padding:\s*0px max\(var\(--app-density-padding-min, 0\.25rem\), calc\(\(1rem\) \* var\(--app-density-spacing-scale, 0\.5\)\)\)/,
  )
})

test("scales Tailwind 4 space-y rules without adding a minimum floor to the zero reverse side", async () => {
  const css = await transform(`
    @layer utilities {
      :where(.space-y-6 > :not(:last-child)) {
        --tw-space-y-reverse: 0;
        margin-block-start: calc(calc(var(--spacing) * 6) * var(--tw-space-y-reverse));
        margin-block-end: calc(calc(var(--spacing) * 6) * calc(1 - var(--tw-space-y-reverse)));
      }
    }
  `)

  assert.match(
    css,
    /margin-block-start:\s*calc\(\(calc\(calc\(var\(--spacing\) \* 6\) \* var\(--tw-space-y-reverse\)\)\) \* var\(--app-density-spacing-scale, 0\.5\)\)/,
  )
  assert.doesNotMatch(css, /margin-block-start:\s*max\(/)
  assert.match(
    css,
    /margin-block-end:\s*max\(var\(--app-density-margin-min, 0\.125rem\), calc\(\(calc\(calc\(var\(--spacing\) \* 6\) \* calc\(1 - var\(--tw-space-y-reverse\)\)\)\) \* var\(--app-density-spacing-scale, 0\.5\)\)\)/,
  )
})

test("skips document content and existing compact rules", async () => {
  const css = await transform(`
    .amby-tiptap p { margin: 1rem; }
    html[data-density="compact"] .amby-tree-row { gap: 0.375rem; }
  `)

  assert.doesNotMatch(css, /html\[data-density="compact"\] \.amby-tiptap/)
  assert.doesNotMatch(css, /html\[data-density="compact"\] html\[data-density="compact"\]/)
})
