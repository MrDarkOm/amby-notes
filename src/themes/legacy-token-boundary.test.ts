import { expect, it } from "vitest"
import { readSources } from "@/lib/read-sources.test-support"
import { V1_TOKEN_MAP } from "./v1-token-map"

/** Where the old names belong: the conversion of version 1 themes and its tests. */
const allowed = [
  /^themes\/v1-token-map\.ts$/u,
  /^themes\/convert-theme-v1(?:\.test)?\.ts$/u,
  /^themes\/fixtures\/v1\/[^/]+\.json$/u,
  /^components\/workspace\/app-config\.test\.ts$/u,
  /^components\/workspace\/settings\/settings-theme-library\.test\.tsx$/u,
]

const sources = Object.entries(readSources(".", [".css", ".ts", ".tsx", ".json"])).filter(
  ([file]) => !allowed.some((path) => path.test(file)),
)

it("keeps retired token names at the legacy conversion and persistence boundaries", () => {
  const retired = new Set(
    Object.entries(V1_TOKEN_MAP)
      .filter(([, spec]) => spec.action !== "keep")
      .map(([name]) => name),
  )
  const leaks = sources.flatMap(([file, source]) =>
    [...new Set(source.match(/(?<![\w-])--[\w-]+/gu))]
      .filter((name) => retired.has(name))
      .map((name) => `${file}: ${name}`),
  )
  expect(leaks).toEqual([])
})
