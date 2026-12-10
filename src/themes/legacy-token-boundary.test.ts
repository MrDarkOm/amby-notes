import { expect, it } from "vitest"
import { V1_TOKEN_MAP } from "./v1-token-map"

const sources = import.meta.glob<string>(
  [
    "../**/*.{css,ts,tsx,json}",
    "!./v1-token-map.ts",
    "!./convert-theme-v1{,.test}.ts",
    "!./fixtures/v1/*.json",
    "!../components/workspace/app-config.test.ts",
    "!../components/workspace/settings/settings-theme-library.test.tsx",
  ],
  { eager: true, import: "default", query: "?raw" },
)

it("keeps retired token names at the legacy conversion and persistence boundaries", () => {
  const retired = new Set(
    Object.entries(V1_TOKEN_MAP)
      .filter(([, spec]) => spec.action !== "keep")
      .map(([name]) => name),
  )
  const leaks = Object.entries(sources).flatMap(([file, source]) =>
    [...new Set(source.match(/(?<![\w-])--[\w-]+/gu))]
      .filter((name) => retired.has(name))
      .map((name) => `${file}: ${name}`),
  )
  expect(leaks).toEqual([])
})
