import { expect, test } from "@playwright/test"
const accents = ["rose", "violet", "sky", "teal", "emerald", "amber"]

test("stock themes resolve their colour roles and meet the contrast thresholds", async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem("amby:g:settings.json", JSON.stringify({ prefs: { theme: "light" } }))
  })
  await page.goto("/")
  await expect(page.locator("html")).toHaveAttribute("data-amby-theme", "light")
  const results = await page.evaluate((accents) => {
    const root = document.documentElement
    const savedClass = root.className
    const savedAccent = root.getAttribute("data-accent")
    const canvas = document.createElement("canvas")
    canvas.width = canvas.height = 1
    const context = canvas.getContext("2d", { willReadFrequently: true })!
    const style = getComputedStyle(root)
    const failures: string[] = []
    const color = (token: string) => {
      const value = style.getPropertyValue(`--color-${token}`).trim()
      if (!CSS.supports("color", value)) throw new Error(`Invalid or missing ${token}: ${value}`)
      return value
    }
    function luminance() {
      const [r, g, b] = Array.from(context.getImageData(0, 0, 1, 1).data, (channel) => {
        const value = channel / 255
        return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
      })
      return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    function paint(value: string) {
      context.fillStyle = value
      context.fillRect(0, 0, 1, 1)
    }
    function contrast(label: string, foreground: string, backgrounds: string[], threshold = 4.5) {
      context.clearRect(0, 0, 1, 1)
      for (const background of backgrounds) paint(color(background))
      const background = luminance()
      paint(color(foreground))
      const text = luminance()
      const ratio = (Math.max(text, background) + 0.05) / (Math.min(text, background) + 0.05)
      if (ratio < threshold) failures.push(`${label}: ${ratio.toFixed(2)} < ${threshold}`)
    }
    try {
      for (const dark of [false, true]) {
        const mode = dark ? "dark" : "light"
        root.classList.toggle("dark", dark)
        root.removeAttribute("data-accent")
        const fallback = color("accent")
        const editorText = color("editor-fg")
        if (editorText !== color("fg") || color("panel-bg") !== color("editor-bg")) {
          failures.push(`${mode}: component aliases differ from their shared roles`)
        }
        for (const accent of accents) {
          root.dataset.accent = accent
          const label = `${mode}/${accent}`
          if (accent === "rose" && color("accent") !== fallback) {
            failures.push(`${label}: differs from the default accent`)
          }
          contrast(`${label} filled button`, "fg-on-accent", ["surface", "accent"])
          contrast(`${label} accented hover`, "fg-on-accent", ["surface", "accent-hover"])
          contrast(`${label} editor link`, "editor-link", ["editor-bg"])
          contrast(`${label} inline code`, "code-fg", ["editor-bg", "code-bg"])
          contrast(`${label} interface link`, "accent-fg", ["surface"])
          contrast(`${label} focus ring`, "focus", ["surface-overlay"], 3)
        }
        contrast(`${mode} editor body`, "editor-fg", ["editor-bg"])
        contrast(`${mode} editor placeholder`, "editor-placeholder", ["editor-bg"])
        contrast(`${mode} destructive button`, "fg-on-danger", ["surface", "danger"])
        for (const status of ["danger", "decision", "warning", "info", "success"]) {
          contrast(`${mode} ${status} message`, `${status}-fg`, ["surface", `${status}-soft`])
        }
      }
    } finally {
      root.className = savedClass
      if (savedAccent === null) root.removeAttribute("data-accent")
      else root.setAttribute("data-accent", savedAccent)
    }
    return failures
  }, accents)

  expect(results).toEqual([])
})
