import { readdirSync, readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const dir = import.meta.dirname
const read = (path: string) => readFileSync(resolve(dir, path), "utf8")

type Rgb = [number, number, number]

const linear = (value: number) => Math.min(1, Math.max(0, value))
const toLinearRgb = (value: number) =>
  value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4

function oklch(l: number, c: number, h: number): Rgb {
  const a = c * Math.cos((h * Math.PI) / 180)
  const b = c * Math.sin((h * Math.PI) / 180)
  const lp = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const mp = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const sp = (l - 0.0894841775 * a - 1.291485548 * b) ** 3
  return [
    linear(4.0767416621 * lp - 3.3077115913 * mp + 0.2309699292 * sp),
    linear(-1.2684380046 * lp + 2.6097574011 * mp - 0.3413193965 * sp),
    linear(-0.0041960863 * lp - 0.7034186147 * mp + 1.707614701 * sp),
  ]
}

function parseColor(value: string): Rgb {
  const hex = /^#([0-9a-f]{6})$/i.exec(value.trim())
  if (hex) {
    const n = parseInt(hex[1], 16)
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => toLinearRgb(v / 255)) as Rgb
  }
  const ok = /^oklch\(\s*([\d.]+)%\s+([\d.]+)\s+([\d.]+)\s*\)$/.exec(value.trim())
  if (ok) return oklch(Number(ok[1]) / 100, Number(ok[2]), Number(ok[3]))
  throw new Error(`Unsupported colour ${value}`)
}

const luminance = ([r, g, b]: Rgb) => 0.2126 * r + 0.7152 * g + 0.0722 * b
const contrast = (a: Rgb, b: Rgb) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

/** The first declaration of `name` inside the block that starts at `selector`. */
function declared(css: string, selector: string, name: string): string {
  const start = css.indexOf(selector)
  const block = css.slice(start, css.indexOf("\n}", start))
  const match = new RegExp(`${name}:\\s*([^;]+);`).exec(block)
  if (!match) throw new Error(`${name} not found in ${selector}`)
  return match[1]
}

const themeCss = read("../../packages/plugin-api/theme.css")
const colorCss = read("tokens/color.css")
const roles = ["--color-fg-muted", "--color-fg-subtle"] as const
const grounds = ["--color-surface", "--color-surface-sunken", "--color-editor-bg"] as const
const defaults = {
  light: (token: string) => declared(themeCss, "@theme", token),
  dark: (token: string) => declared(colorCss, ".dark {", token),
}

describe("built-in theme text contrast", () => {
  const files = readdirSync(resolve(dir, "builtin")).filter((file) => file.endsWith(".json"))
  for (const file of files) {
    const theme = JSON.parse(read(`builtin/${file}`)) as {
      mode: "light" | "dark"
      tokens: Record<string, string>
    }
    const value = (token: string) => {
      const own = theme.tokens[token]
      return own && !own.startsWith("var(") ? own : defaults[theme.mode](token)
    }
    for (const role of roles) {
      const floor = role === "--color-fg-muted" ? 4.5 : 3
      it(`${file}: ${role} is at least ${floor}:1 on surface, sunken and editor`, () => {
        for (const ground of grounds) {
          expect(
            contrast(parseColor(value(role)), parseColor(value(ground))),
            `${role} on ${ground}`,
          ).toBeGreaterThanOrEqual(floor)
        }
      })
    }
  }
})
