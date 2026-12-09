;(function () {
  try {
    var stored =
      globalThis.localStorage.getItem("amby:theme-mode") ||
      globalThis.localStorage.getItem("theme") ||
      "dark"
    var background = globalThis.localStorage.getItem("amby:theme-background")
    if (background) {
      var trimmed = background.trim()
      if (/^(?:#[0-9a-f]{3,8}|(?:hsl|rgb|oklch)a?\([0-9.%+\-\s/,a-z]+\))$/i.test(trimmed)) {
        globalThis.document.documentElement.style.setProperty("--color-surface", trimmed)
      } else if (/^[0-9.%+\-\s/]+$/.test(trimmed)) {
        // One-time v1 read tolerance: wrap legacy bare HSL triplets saved before Stage 3
        // so the first reload after upgrading does not flash white.
        globalThis.document.documentElement.style.setProperty(
          "--color-surface",
          "hsl(" + trimmed + ")",
        )
      }
    }
    var dark =
      stored === "dark" ||
      (stored === "system" && globalThis.matchMedia("(prefers-color-scheme: dark)").matches)
    globalThis.document.documentElement.classList.toggle("dark", dark)
    globalThis.document.documentElement.style.colorScheme = dark ? "dark" : "light"
  } catch {
    globalThis.document.documentElement.classList.add("dark")
    globalThis.document.documentElement.style.colorScheme = "dark"
  }
})()
