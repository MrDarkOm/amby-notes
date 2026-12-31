import { describe, expect, it } from "vitest"
import { searchedAddress, typedAddress } from "./web-tab"

describe("an address typed into the search window", () => {
  it.each([
    "example.com",
    "www.example.com/a?b=1",
    "https://intranet",
    "localhost:3000",
    "сайт.рф",
  ])("offers %s", (text) => expect(searchedAddress(text)).toBe(typedAddress(text)))
  it.each(["roadmap", "my notes.com", "#tag", "1.5", ""])("does not offer %s", (text) =>
    expect(searchedAddress(text)).toBeNull(),
  )
})
