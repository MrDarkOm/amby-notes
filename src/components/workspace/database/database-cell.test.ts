import { describe, expect, it } from "vitest"
import {
  databaseCellText,
  encodeDatabaseCellDraft,
  normalizeNumberDraft,
  readDatabaseCellValue,
  sanitizeNumberDraft,
} from "./database-cell-value"

describe("database cell values", () => {
  it("reads typed values without exposing malformed row JSON", () => {
    expect(
      readDatabaseCellValue('{"property":{"type":"text","value":"hello"}}', "property"),
    ).toEqual({ type: "text", value: "hello" })
    expect(readDatabaseCellValue("not json", "property")).toBeNull()
  })

  it("encodes supported drafts with the durable PropertyValue shape", () => {
    expect(encodeDatabaseCellDraft("text", "hello")).toBe('{"type":"text","value":"hello"}')
    expect(encodeDatabaseCellDraft("number", "12.50")).toBe('{"type":"number","decimal":"12.50"}')
    expect(encodeDatabaseCellDraft("number", "-12,5")).toBe('{"type":"number","decimal":"-12.5"}')
    expect(encodeDatabaseCellDraft("number", "123abc")).toBeUndefined()
    expect(encodeDatabaseCellDraft("date", "2026-09-04")).toBe(
      '{"type":"date","start":"2026-09-04","end":null,"timeZone":null}',
    )
    expect(encodeDatabaseCellDraft("url", "https://example.com")).toBe(
      '{"type":"url","value":"https://example.com"}',
    )
    expect(encodeDatabaseCellDraft("text", "")).toBeUndefined()
  })

  it("sanitizes and validates number drafts without allowing letters", () => {
    expect(sanitizeNumberDraft("123абв45")).toBe("12345")
    expect(sanitizeNumberDraft("-12,3.4-5")).toBe("-12,3.45")
    expect(sanitizeNumberDraft("1 000,5 ₽")).toBe("1 000,5 ")
    expect(sanitizeNumberDraft(" -5-")).toBe(" -5")
    expect(sanitizeNumberDraft("abc")).toBe("")
    expect(normalizeNumberDraft("  42,5 ")).toBe("42.5")
    expect(normalizeNumberDraft(".5")).toBe(".5")
    expect(normalizeNumberDraft("")).toBe("")
    expect(normalizeNumberDraft("-")).toBeNull()
    expect(normalizeNumberDraft(".")).toBeNull()
    expect(normalizeNumberDraft("12a")).toBeNull()
  })

  it("reads pasted numbers with digit groups", () => {
    expect(normalizeNumberDraft("1 000")).toBe("1000")
    expect(normalizeNumberDraft("-1\u00a0234\u00a0567,8")).toBe("-1234567.8")
    expect(normalizeNumberDraft("1,000.5")).toBe("1000.5")
    expect(normalizeNumberDraft("1.000,5")).toBe("1000.5")
    expect(normalizeNumberDraft("1,000,000")).toBe("1000000")
    expect(normalizeNumberDraft("5,")).toBe("5")
    expect(normalizeNumberDraft("12 34")).toBeNull()
    expect(normalizeNumberDraft("1,000,5")).toBeNull()
  })

  it("reads a single comma by the language of the interface", () => {
    expect(normalizeNumberDraft("1,000")).toBe("1.000")
    expect(normalizeNumberDraft("1,000", true)).toBe("1000")
    expect(normalizeNumberDraft("0,500", true)).toBe("0.500")
    expect(normalizeNumberDraft("12,5", true)).toBe("12.5")
  })

  it("projects typed stored values into editable text", () => {
    expect(databaseCellText({ type: "number", decimal: "9007199254740993" }, "number")).toBe(
      "9007199254740993",
    )
    expect(databaseCellText({ type: "date", start: "2026-09-04" }, "date")).toBe("2026-09-04")
  })
})
