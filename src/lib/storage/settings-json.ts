/** Locate the last top-level value of a key in an already validated JSON object. */
export function settingsMember(raw: string, key: string): { start: number; end: number } | null {
  const tokens = /"(?:[^"\\]|\\[\s\S])*"|[{}[\],:]/gu
  let depth = 0
  let previous = ""
  let member: { start: number; end: number } | null = null
  let matchedStart: number | undefined
  for (const token of raw.matchAll(tokens)) {
    const value = token[0]
    if (depth === 1 && matchedStart !== undefined && (value === "}" || value === ",")) {
      member = { start: matchedStart, end: token.index }
      matchedStart = undefined
    }
    if (
      depth === 1 &&
      (previous === "{" || previous === ",") &&
      value.startsWith('"') &&
      JSON.parse(value) === key
    ) {
      matchedStart = raw.indexOf(":", token.index + value.length) + 1
    }
    if (value === "{" || value === "[") depth++
    if (value === "}" || value === "]") depth--
    previous = value
  }
  if (!member) return null
  while (/\s/u.test(raw[member.start])) member.start++
  while (/\s/u.test(raw[member.end - 1])) member.end--
  return member
}

export function settingsJson(data: unknown, original: string | null): string {
  let text = JSON.stringify(data, null, 2)
  if (original?.includes("\r\n")) text = text.replace(/\n/gu, "\r\n")
  if (original?.startsWith("\uFEFF")) text = "\uFEFF" + text
  return text + (original?.match(/(?:\r?\n)+$/u)?.[0] ?? "")
}

/** Add a top-level key without reserializing any existing values. */
export function addSettingsMember(raw: string, key: string, value: unknown): string {
  const close = raw.lastIndexOf("}")
  const newline = raw.includes("\r\n") ? "\r\n" : "\n"
  const start = raw.slice(0, close).trimEnd()
  const comma = start.endsWith("{") ? "" : ","
  const field = JSON.stringify(value, null, 2).replace(/\n/gu, newline + "  ")
  return `${start}${comma}${newline}  ${JSON.stringify(key)}: ${field}${newline}${raw.slice(close)}`
}
