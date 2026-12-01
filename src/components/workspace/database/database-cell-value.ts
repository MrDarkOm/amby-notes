export type StoredDatabaseCellValue = Record<string, unknown> | null

/** A row's stored values parsed once, so many cells of the row can be read from it. */
export function parseDatabaseRowValues(valuesJson: string): Record<string, unknown> | null {
  try {
    return JSON.parse(valuesJson) as Record<string, unknown>
  } catch {
    return null
  }
}

export function pickDatabaseCellValue(
  values: Record<string, unknown> | null,
  propertyId: string,
): StoredDatabaseCellValue {
  const value = values?.[propertyId]
  return value && typeof value === "object" ? (value as Record<string, unknown>) : null
}

export function readDatabaseCellValue(
  valuesJson: string,
  propertyId: string,
): StoredDatabaseCellValue {
  return pickDatabaseCellValue(parseDatabaseRowValues(valuesJson), propertyId)
}

/** A row's values with one cell replaced (or cleared), as the editors would see it. */
export function applyCellValue(valuesJson: string, propertyId: string, valueJson?: string): string {
  let values: Record<string, unknown>
  try {
    const parsed: unknown = JSON.parse(valuesJson)
    values = parsed && typeof parsed === "object" ? { ...(parsed as Record<string, unknown>) } : {}
  } catch {
    values = {}
  }
  if (valueJson) {
    try {
      values[propertyId] = JSON.parse(valueJson)
    } catch {
      return valuesJson
    }
  } else {
    delete values[propertyId]
  }
  return JSON.stringify(values)
}

export function databaseCellText(value: StoredDatabaseCellValue, propertyType: string): string {
  if (!value) return ""
  if (propertyType === "number") return typeof value.decimal === "string" ? value.decimal : ""
  if (propertyType === "date") return typeof value.start === "string" ? value.start : ""
  return typeof value.value === "string" ? value.value : ""
}

/**
 * Keeps what a number can be typed or pasted with: digits, a leading `-`, separators and spaces.
 * Whether they form a number is decided when the cell is committed.
 */
export function sanitizeNumberDraft(raw: string): string {
  return raw.replace(/[^\d\s.,-]/gu, "").replace(/(?<!^\s*)-/gu, "")
}

const PLAIN_NUMBER = /^(?:\d+(?:[.,]\d*)?|[.,]\d+)$/u
/** Digit groups of three behind one repeated separator, then an optional fraction. */
const GROUPED_NUMBER = /^[1-9]\d{0,2}([ .,])\d{3}(?:\1\d{3})*(?:([.,])(\d+))?$/u

/**
 * A decimal draft as it is stored (`.` for the fraction, no digit groups): `""` when cleared, `null`
 * when it is not a number. A single comma is the decimal mark, except with `commaGroups` (English),
 * where `1,000` is a thousand.
 */
export function normalizeNumberDraft(draft: string, commaGroups = false): string | null {
  const text = draft.trim().replace(/\s/gu, " ")
  if (!text) return ""
  const sign = text.startsWith("-") ? "-" : ""
  const digits = text.slice(sign.length)
  if (PLAIN_NUMBER.test(digits)) {
    if (commaGroups && /^[1-9]\d{0,2},\d{3}$/u.test(digits)) return sign + digits.replace(",", "")
    return sign + digits.replace(",", ".").replace(/\.$/u, "")
  }
  const grouped = GROUPED_NUMBER.exec(digits)
  if (!grouped) return null
  const [, group, mark, fraction] = grouped
  if (mark === group) return null
  const whole = (mark ? digits.slice(0, digits.lastIndexOf(mark)) : digits).split(group).join("")
  return sign + whole + (fraction ? `.${fraction}` : "")
}

export function encodeDatabaseCellDraft(propertyType: string, draft: string): string | undefined {
  if (!draft) return undefined
  if (propertyType === "number") {
    const normalized = normalizeNumberDraft(draft)
    if (!normalized) return undefined
    return JSON.stringify({ type: "number", decimal: normalized })
  }
  if (propertyType === "date") {
    return JSON.stringify({ type: "date", start: draft, end: null, timeZone: null })
  }
  return JSON.stringify({ type: propertyType, value: draft })
}
