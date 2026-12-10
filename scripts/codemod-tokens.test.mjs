import assert from "node:assert/strict"
import test from "node:test"

import { transformCss, transformTs } from "./codemod-tokens.mjs"

test("transformCss rewrites hsl(var(--x)), alpha color-mix, var(--x), @apply, and token definitions", () => {
  const input = `
:root {
  --background: 220 20% 97%;
  --primary: 262 83% 58%;
  --workspace-bg: transparent;
}
body {
  @apply bg-background text-foreground border-border;
}
.panel {
  background: hsl(var(--background));
  border-color: hsl(var(--primary) / 0.5);
  color: var(--editor-fg);
  caret-color: var(--editor-caret-color, var(--caret-color));
}
`
  const res = transformCss(input, "src/themes/tokens/color.css")
  assert.match(res.output, /--color-surface:\s*hsl\(220 20% 97%\);/u)
  assert.match(res.output, /--color-accent:\s*hsl\(262 83% 58%\);/u)
  assert.doesNotMatch(res.output, /--workspace-bg/u)
  assert.match(res.output, /@apply bg-surface text-fg border-line;/u)
  assert.match(res.output, /background:\s*var\(--color-surface\);/u)
  assert.match(
    res.output,
    /border-color:\s*color-mix\(in srgb, var\(--color-accent\) 50%, transparent\);/u,
  )
  assert.match(res.output, /color:\s*var\(--color-editor-fg\);/u)
  assert.match(res.output, /caret-color:\s*var\(--color-editor-caret\);/u)
  assert.ok(res.changes.length >= 6)
})

test("transformCss refuses to create a self-referential CSS variable cycle", () => {
  const input = `
amby-emoji-picker {
  --color-foreground: hsl(var(--foreground));
  --color-accent: hsl(var(--primary));
}
`
  const res = transformCss(input, "src/themes/areas/emoji.css")
  assert.match(res.output, /--color-foreground:\s*var\(--color-fg\);/u)
  // Self-cycle `--color-accent: var(--color-accent)` must NOT be emitted; flagged in skipped.
  assert.doesNotMatch(res.output, /--color-accent:\s*var\(--color-accent\)/u)
  assert.equal(res.skipped.length, 1)
  assert.match(res.skipped[0].reason, /self-cycle/u)
})

test("transformTs rewrites Tailwind utilities, variants, opacity, and arbitrary var syntax", () => {
  const input = `
import { cn } from "@/lib/utils"
export function Card({ active }: { active: boolean }) {
  return (
    <div
      className={cn(
        "border border-border bg-card text-muted-foreground hover:bg-accent hover:text-accent-foreground",
        "focus-visible:ring-ring/50 bg-(--notice-danger-bg) border-l-(--notice-danger-fg)",
        "bg-[var(--note-surface)] [color:var(--editor-fg)]",
        active && "bg-primary text-primary-foreground",
      )}
      style={{ background: "hsl(var(--background))", borderColor: "hsl(var(--primary) / 0.2)" }}
    />
  )
}
`
  const res = transformTs(input, "src/components/sample.tsx")
  assert.ok(
    res.output.includes(
      '"border border-line bg-surface-raised text-fg-muted hover:bg-surface-hover hover:text-fg"',
    ),
  )
  assert.ok(res.output.includes('"focus-visible:ring-focus/50 bg-danger-soft border-l-danger-fg"'))
  assert.ok(res.output.includes('"bg-editor-bg text-editor-fg"'))
  assert.ok(res.output.includes('"bg-accent text-fg-on-accent"'))
  assert.ok(res.output.includes('background: "var(--color-surface)"'))
  assert.ok(
    res.output.includes('borderColor: "color-mix(in srgb, var(--color-accent) 20%, transparent)"'),
  )
  assert.equal(res.skipped.length, 0)
})

test("transformTs skips non-class contexts (i18n, events, test names, comments, plain words)", () => {
  const input = `
// bg-primary text-muted-foreground should never be touched in comments
import { something } from "bg-primary"
describe("renders bg-muted and text-muted-foreground", () => {
  const label = t("settings.bg-primary")
  window.addEventListener("border-border", () => {})
  const id = "data-bg-accent"
  const plain = "accent primary muted border input ring"
  const rawToken = "--muted-foreground"
  return <div data-testid="bg-card" className="text-foreground" />
})
`
  const res = transformTs(input, "src/components/sample.test.tsx")
  // Only the actual className="text-foreground" is rewritten
  assert.ok(res.output.includes('className="text-fg"'))
  // Non-class strings stay completely untouched
  assert.ok(res.output.includes('describe("renders bg-muted and text-muted-foreground"'))
  assert.ok(res.output.includes('t("settings.bg-primary")'))
  assert.ok(res.output.includes('addEventListener("border-border"'))
  assert.ok(res.output.includes('data-testid="bg-card"'))
  assert.ok(res.output.includes('const plain = "accent primary muted border input ring"'))
  assert.ok(res.output.includes('const rawToken = "--muted-foreground"'))
  // Skipped occurrences are reported explicitly
  assert.ok(res.skipped.length >= 4)
})
