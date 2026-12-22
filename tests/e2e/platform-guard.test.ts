import { readFileSync, readdirSync } from "node:fs"
import { describe, expect, it } from "vitest"

const dir = new URL("./", import.meta.url)

// `ControlOrMeta` is allowed; a bare Meta or Control, or a check of the system, is not.
const HOST_SPECIFIC =
  /(["'`+])(?:Meta|Control)(?=["'`+])|process\.platform|modifiers:\s*\[\s*["'](?:Meta|Control)["']/u

describe("browser specs", () => {
  it("take the keys of the system from platform.ts", () => {
    const offenders: string[] = []
    for (const name of readdirSync(dir, { recursive: true }).map(String)) {
      const file = name.replace(/\\/gu, "/")
      if (!file.endsWith(".ts") || file === "platform.ts" || file === "platform-guard.test.ts")
        continue
      readFileSync(new URL(file, dir), "utf8")
        .split("\n")
        .forEach((line, index) => {
          if (HOST_SPECIFIC.test(line)) offenders.push(`${file}:${index + 1}: ${line.trim()}`)
        })
    }
    expect(offenders).toEqual([])
  })
})
