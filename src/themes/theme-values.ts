import { TOKEN_BY_NAME } from "./tokens.ts"

const forbiddenCss =
  /(?:url\s*\(|@import|expression\s*\(|javascript:|[;{}\\]|\/\*|[^\P{Cc}\t\n\r])/iu
const cssWide = /^(?:inherit|initial|unset|revert|revert-layer)$/iu
const number = "[+-]?(?:\\d*\\.\\d+|\\d+)(?:e[+-]?\\d+)?"
const unit = "(?:px|em|rem|ex|ch|cap|ic|lh|rlh|vw|vh|vi|vb|vmin|vmax|cm|mm|q|in|pt|pc)"
const length = new RegExp(`^(${number})(${unit})?$`, "iu")
const radius = new RegExp(`^(${number})(${unit}|%)?$`, "iu")
const numeric = new RegExp(`^${number}$`, "iu")
const percent = new RegExp(`^${number}%$`, "iu")
const angle = new RegExp(`^${number}(?:deg|grad|rad|turn)?$`, "iu")

function cssLength(value: string, pattern: RegExp, signed: boolean): boolean {
  const match = pattern.exec(value)
  if (!match) return false
  const magnitude = Number(match[1])
  return (
    Number.isFinite(magnitude) &&
    (signed || magnitude >= 0) &&
    (Boolean(match[2]) || magnitude === 0)
  )
}

const namedColors = new Set(
  `aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet
  brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan
  darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen
  darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey
  darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite
  forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew
  hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue
  lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon
  lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime
  limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple
  mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue
  mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid
  palegoldenrod palegreen paleturquoise palevioletred papayawhipp peachpuff peru pink plum
  powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen
  seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal
  thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen transparent currentcolor`.split(
    /\s+/u,
  ),
)
const channel = (value: string) => numeric.test(value) || percent.test(value)

// Node and DOM test doubles have no reliable CSS parser. Check literal color syntax
// here so exercising a validator without the browser still rejects malformed colors.
function literalColor(value: string): boolean {
  if (/^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/u.test(value) || namedColors.has(value))
    return true
  const match = /^([a-z]+)\(([^()]*)\)$/u.exec(value)
  if (!match) return false
  const [, fn, args] = match
  const comma = args.includes(",")
  const [values, alpha, extra] = args.split("/")
  if (extra !== undefined || (comma && alpha !== undefined)) return false
  const parts = values.trim().split(comma ? /\s*,\s*/u : /\s+/u)
  const opacity = comma && parts.length === 4 ? parts.pop() : alpha?.trim()
  const rgb = fn === "rgb" || fn === "rgba"
  const hsl = fn === "hsl" || fn === "hsla"
  if (comma && !rgb && !hsl) return false
  if (opacity !== undefined && !channel(opacity) && (comma || opacity !== "none")) return false
  if (fn === "color") {
    const space = parts.shift()
    if (
      !space ||
      !/^(?:a98-rgb|display-p3|prophoto-rgb|rec2020|srgb(?:-linear)?|xyz(?:-d50|-d65)?)$/u.test(
        space,
      )
    )
      return false
  }
  if (parts.length !== 3) return false
  const [first, second, third] = parts
  if (comma && rgb)
    return parts.every((part) => numeric.test(part)) || parts.every((part) => percent.test(part))
  const accepts = (pattern: RegExp, part: string) =>
    pattern.test(part) || (!comma && part === "none")
  if (hsl || fn === "hwb")
    return accepts(angle, first) && accepts(percent, second) && accepts(percent, third)
  if (fn === "lch" || fn === "oklch")
    return (
      parts.slice(0, 2).every((part) => channel(part) || part === "none") && accepts(angle, third)
    )
  return (
    (rgb || fn === "lab" || fn === "oklab" || fn === "color") &&
    parts.every((part) => channel(part) || part === "none")
  )
}

function isColor(value: string, token: string, portable: boolean): boolean {
  const ref = /^var\(\s*(--[a-z0-9-]+)\s*\)$/u.exec(value)?.[1]
  if (ref) return ref !== token && TOKEN_BY_NAME.get(ref)?.kind === "color"
  // CSS.supports accepts unresolved substitution functions in arbitrary positions.
  if (/\b(?:var|env|attr)\s*\(/iu.test(value) || cssWide.test(value)) return false
  if (
    !portable &&
    globalThis.CSS?.supports("color", "red") &&
    !globalThis.CSS.supports("color", "invalid-color")
  )
    return globalThis.CSS.supports("color", value)
  return literalColor(value.toLowerCase())
}

function shadowLayers(value: string): string[][] {
  const layers: string[][] = [[]]
  let depth = 0
  let start = 0
  for (let index = 0; index <= value.length; index++) {
    const char = value[index]
    if (char === "(") depth++
    if (char === ")") depth--
    if (depth < 0) return []
    if (depth !== 0 || (char !== undefined && char !== "," && !/\s/u.test(char))) continue
    if (start < index) layers[layers.length - 1].push(value.slice(start, index))
    if (char === ",") layers.push([])
    start = index + 1
  }
  return depth === 0 ? layers : []
}

function isShadow(value: string, portable: boolean): boolean {
  if (value.toLowerCase() === "none") return true
  const layers = shadowLayers(value)
  return (
    layers.length > 0 &&
    layers.every((layer) => {
      const first = layer.findIndex((part) => cssLength(part, length, true))
      if (first < 0) return false
      let end = first
      while (end < layer.length && cssLength(layer[end], length, true)) end++
      const dimensions = end - first
      if (dimensions < 2 || dimensions > 4) return false
      if (dimensions >= 3 && !cssLength(layer[first + 2], length, false)) return false
      const rest = [...layer.slice(0, first), ...layer.slice(end)]
      const inset = rest.filter((part) => part.toLowerCase() === "inset").length
      const colors = rest.filter((part) => isColor(part, "", portable)).length
      return inset <= 1 && colors <= 1 && rest.length === inset + colors
    })
  )
}

const fontFamily =
  /^(?:"[^"\r\n]+"|'[^'\r\n]+'|[\p{L}_-][\p{L}\p{M}\p{N}_-]*(?:[ \t]+[\p{L}_-][\p{L}\p{M}\p{N}_-]*)*)(?:[ \t]*,[ \t]*(?:"[^"\r\n]+"|'[^'\r\n]+'|[\p{L}_-][\p{L}\p{M}\p{N}_-]*(?:[ \t]+[\p{L}_-][\p{L}\p{M}\p{N}_-]*)*))*$/u

export function validateThemeValue(
  kind: string,
  token: string,
  raw: unknown,
  portable = false,
): string | undefined {
  if (typeof raw !== "string" || raw.length > 240) return undefined
  const value = raw.trim()
  if (!value || forbiddenCss.test(value) || cssWide.test(value)) return undefined
  if (portable) {
    const ref = /^var\(\s*(--[a-z0-9-]+)\s*\)$/u.exec(value)?.[1]
    if (ref) return ref !== token && TOKEN_BY_NAME.get(ref)?.kind === kind ? value : undefined
  }
  switch (kind) {
    case "color":
      return isColor(value, token, portable) ? value : undefined
    case "length":
      return cssLength(value, radius, false) ? value : undefined
    case "shadow":
      return isShadow(value, portable) ? value : undefined
    case "font-family":
      return fontFamily.test(value) ? value : undefined
    default:
      return undefined
  }
}
