/** Matches JavaScript's `\s` (WhiteSpace + LineTerminator) for a UTF-16 code unit. */
function isWhitespace(code: number): boolean {
  if (code <= 0x20) {
    return (
      code === 0x20 ||
      code === 0x09 ||
      code === 0x0a ||
      code === 0x0d ||
      code === 0x0b ||
      code === 0x0c
    )
  }
  if (code < 0x00a0) return false
  return (
    code === 0x00a0 ||
    code === 0xfeff ||
    code === 0x1680 ||
    (code >= 0x2000 && code <= 0x200a) ||
    code === 0x2028 ||
    code === 0x2029 ||
    code === 0x202f ||
    code === 0x205f ||
    code === 0x3000
  )
}

/**
 * Counts words in a single pass without intermediate string/array allocations.
 * Equivalent to stripping `/^\s{0,3}#{1,6}\s+/u` from each `\n`-delimited line
 * and counting whitespace-separated tokens.
 */
export function countWords(text: string): number {
  const len = text.length
  let i = 0
  let words = 0
  let atLineStart = true
  let inWord = false

  while (i < len) {
    const code = text.charCodeAt(i)
    if (atLineStart) {
      let j = i
      let lead = 0
      while (lead < 3 && j < len) {
        const c = text.charCodeAt(j)
        if (c === 0x0a || !isWhitespace(c)) break
        lead++
        j++
      }
      let hashes = 0
      while (hashes < 6 && j < len && text.charCodeAt(j) === 0x23) {
        hashes++
        j++
      }
      if (hashes > 0 && j < len) {
        const after = text.charCodeAt(j)
        if (after !== 0x0a && isWhitespace(after)) {
          j++
          while (j < len) {
            const c = text.charCodeAt(j)
            if (c === 0x0a || !isWhitespace(c)) break
            j++
          }
          i = j
          atLineStart = false
          inWord = false
          continue
        }
      }
      atLineStart = false
    }

    if (code === 0x0a) {
      inWord = false
      atLineStart = true
      i++
      continue
    }

    if (isWhitespace(code)) {
      inWord = false
    } else if (!inWord) {
      words++
      inWord = true
    }
    i++
  }

  return words
}
