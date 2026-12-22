import { describe, expect, it } from "vitest"
import type { DatabaseRow } from "@/lib/storage"
import { defaultTitleWidth, MIN_TITLE_WIDTH } from "./table-columns"

const widthOf = (...titles: string[]) =>
  defaultTitleWidth(titles.map((title) => ({ title })) as DatabaseRow[])
/** Padding, border, page icon and the open button of the title cell. */
const CELL_CHROME = 68

describe("defaultTitleWidth", () => {
  it("fits the whole title, not only its longest word", () => {
    // "Record 002" is about 75px of text at the table's font.
    expect(widthOf("Record 002")).toBeGreaterThanOrEqual(75 + CELL_CHROME)
    expect(widthOf("one two three four five")).toBeGreaterThan(widthOf("three"))
  })

  it("takes the longest of the titles", () => {
    expect(widthOf("a", "A rather long title here")).toBe(widthOf("A rather long title here"))
  })

  // Text widths as WebKit draws them at the table's font (14px, medium).
  it.each([
    ["Latin", "Quarterly planning review", 169],
    ["Cyrillic", "Квартальный обзор планов ", 192],
    ["Cyrillic with wide letters", "Широкая южная жизнь мышей", 212],
    ["capitals", "ОТЧЁТ ПО ПРОДАЖАМ ЗА ГОД", 216],
    ["wide Latin", "Mammoth Warehouse Windows", 208],
  ])("does not cut 25 characters of %s below the maximum", (_, title, textWidth) => {
    expect(widthOf(title)).toBeGreaterThanOrEqual(Math.min(360, textWidth + CELL_CHROME))
  })

  it("stays between the minimum and 360px", () => {
    expect(widthOf()).toBeGreaterThanOrEqual(MIN_TITLE_WIDTH)
    expect(widthOf("W".repeat(200))).toBe(360)
  })
})
