import { describe, expect, it } from "vitest"
import { readSources } from "./read-sources.test-support"

const sources = readSources("components", [".tsx"])

/** Only the phone workspace picker requests the system single-choice popup. */
describe("select boundary", () => {
  it("allows native <select> only in the mobile workspace picker", () => {
    const offenders = Object.entries(sources)
      .filter(([file]) => !file.includes(".test."))
      .filter(([, source]) => /<select[\s>]/.test(source))
      .map(([file]) => file)
    const allowed = "components/workspace/mobile/mobile-vault-picker.tsx"
    expect(offenders.filter((file) => file !== allowed)).toEqual([])
  })
})
