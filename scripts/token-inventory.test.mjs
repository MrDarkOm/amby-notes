import assert from "node:assert/strict"
import test from "node:test"

import { analyzeInventory, parseThemeBridge, parseThemeTokensList } from "./token-inventory.mjs"

test("parseThemeBridge maps @theme inline bridge tokens back to underlying custom properties", () => {
  const themeCss = `
@theme inline {
  --color-border: hsl(var(--border));
  --color-muted-foreground: hsl(var(--muted-foreground));
  --radius-lg: var(--radius);
  --radius-md: calc(var(--radius) - 2px);
}
`
  const bridge = parseThemeBridge(themeCss)
  assert.deepEqual(bridge.colorNameToVar.get("border"), "--border")
  assert.deepEqual(bridge.colorNameToVar.get("muted-foreground"), "--muted-foreground")
  assert.deepEqual(bridge.radiusNameToVar.get("lg"), "--radius")
  assert.deepEqual(bridge.radiusNameToVar.get("md"), "--radius")
})

test("parseThemeTokensList extracts THEME_TOKENS names from src/themes/index.ts", () => {
  const src = `
export const THEME_TOKENS = [
  "--background",
  "--muted-foreground",
  "--notice-danger-bg",
] as const
`
  const tokens = parseThemeTokensList(src)
  assert.deepEqual([...tokens], ["--background", "--muted-foreground", "--notice-danger-bg"])
})

test("analyzeInventory detects dead @layer base duplicates, winning values, and CSS/TS/Tailwind uses", () => {
  const cssFiles = [
    {
      path: "src/themes/tokens/color.css",
      content: `
@layer base {
  :root {
    --background: 0 0% 100%;
    --only-base: #111;
  }
  .dark {
    --background: 0 0% 18%;
    --muted-foreground: 240 5% 65%;
  }
}
:root {
  --background: 220 20% 97%;
  --muted-foreground: 222 10% 43%;
}
.dark {
  --background: 0 0% 18%;
  --muted-foreground: 0 0% 68%;
}
`,
    },
    {
      path: "src/themes/areas/sample.css",
      content: `
.card {
  background: hsl(var(--background));
  color: var(--only-base);
}
`,
    },
  ]

  const tsFiles = [
    {
      path: "src/components/sample.tsx",
      content: `
export function Sample() {
  return (
    <div
      className="bg-background text-muted-foreground hover:bg-background/50"
      style={{ borderColor: "var(--only-base)" }}
      data-token="--background"
    />
  )
}
`,
    },
  ]

  const themeCss = `
@theme inline {
  --color-background: hsl(var(--background));
  --color-muted-foreground: hsl(var(--muted-foreground));
}
`
  const themeTokens = new Set(["--background", "--muted-foreground"])
  const result = analyzeInventory({ cssFiles, tsFiles, themeCss, themeTokens })

  const bg = result.tokens.find((t) => t.name === "--background")
  assert.ok(bg)
  assert.equal(bg.lightWinner, "220 20% 97%")
  assert.equal(bg.darkWinner, "0 0% 18%")
  assert.equal(bg.deadBaseDuplicateLight, true)
  assert.equal(bg.deadBaseConflictLight, true)
  assert.equal(bg.deadBaseDuplicateDark, true)
  assert.equal(bg.deadBaseConflictDark, false)
  assert.equal(bg.inThemeTokens, true)
  assert.equal(bg.uses.cssVar, 1)
  assert.equal(bg.uses.tsString, 1)
  assert.equal(bg.uses.twUtility, 2)

  const mutedFg = result.tokens.find((t) => t.name === "--muted-foreground")
  assert.ok(mutedFg)
  assert.equal(mutedFg.deadBaseConflictDark, true)
  assert.equal(mutedFg.uses.twUtility, 1)

  const onlyBase = result.tokens.find((t) => t.name === "--only-base")
  assert.ok(onlyBase)
  assert.equal(onlyBase.deadBaseDuplicateLight, false)
  assert.equal(onlyBase.inThemeTokens, false)
  assert.equal(onlyBase.uses.cssVar, 1)
  assert.equal(onlyBase.uses.tsVar, 1)
})
