import { describe, expect, it } from "vitest"

const sources = import.meta.glob("../components/**/*.tsx", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>

/** Only the phone workspace picker requests the system single-choice popup. */
describe("select boundary", () => {
  it("reserves native <select> for the mobile workspace picker", () => {
    const offenders = Object.entries(sources)
      .filter(([file]) => !file.includes(".test."))
      .filter(([, source]) => /<select[\s>]/.test(source))
      .map(([file]) => file)
    expect(offenders).toEqual(["../components/workspace/mobile/mobile-vault-picker.tsx"])
  })
})
