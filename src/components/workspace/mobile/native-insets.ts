declare global {
  interface Window {
    /** Called by MainActivity whenever the system bars or the keyboard change (CSS pixels). */
    __ambyApplyInsets?: (top: number, bottom: number) => void
  }
}

const TOP = "--amby-inset-top"
const BOTTOM = "--amby-inset-bottom"

function apply(top: number, bottom: number) {
  const style = document.documentElement.style
  style.setProperty(TOP, `${Math.max(0, top)}px`)
  style.setProperty(BOTTOM, `${Math.max(0, bottom)}px`)
}

/** Above this relative luminance black icons contrast better than white ones (WCAG). */
const LIGHT_LUMINANCE = 0.179

/** Luminance of any CSS colour the web view understands; null if it cannot be measured. */
function luminance(context: CanvasRenderingContext2D | null, color: string): number | null {
  if (!context || !color) return null
  context.clearRect(0, 0, 1, 1)
  context.fillStyle = "transparent"
  context.fillStyle = color
  context.fillRect(0, 0, 1, 1)
  const [r = 0, g = 0, b = 0, a = 0] = context.getImageData(0, 0, 1, 1).data
  if (a === 0) return null
  const linear = (channel: number) => {
    const value = channel / 255
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)
}

/**
 * Keeps the system-bar icons readable on the system strips, whatever the Android theme is. The strips are painted
 * with the editor background, so that colour is measured; the `dark` class is the fallback. Theme switches change
 * the root's class or inline tokens, which is what is observed.
 */
function followThemeInSystemBars(setLight: (light: boolean) => void): () => void {
  const root = document.documentElement
  const probe = document.createElement("div")
  probe.hidden = true
  probe.style.backgroundColor = "var(--color-editor-bg)"
  root.appendChild(probe)
  const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true })
  let sent: boolean | undefined
  const sync = () => {
    const measured = luminance(context, getComputedStyle(probe).backgroundColor)
    const light = measured === null ? !root.classList.contains("dark") : measured > LIGHT_LUMINANCE
    if (light === sent) return
    sent = light
    setLight(light)
  }
  const observer = new MutationObserver(sync)
  observer.observe(root, { attributes: true, attributeFilter: ["class", "style", "data-theme"] })
  sync()
  return () => {
    observer.disconnect()
    probe.remove()
  }
}

/**
 * The Android web view runs edge to edge but reports no `env(safe-area-inset-*)`, so the native shell hands over
 * the system-bar heights. They become `--amby-inset-top/bottom`, which the mobile CSS reads through
 * `--amby-safe-top/bottom`. Also matches the bar icons to the theme if the shell supports it. A no-op outside the
 * Android shell; returns the cleanup.
 */
export function installNativeInsets(): () => void {
  const bridge = window.AmbyAndroid
  if (!bridge?.insets) return () => {}
  const stopFollowing = bridge.setSystemBarsLight
    ? followThemeInSystemBars((light) => bridge.setSystemBarsLight?.(light))
    : undefined
  window.__ambyApplyInsets = apply
  const [top, bottom] = bridge.insets().split(",").map(Number)
  if (Number.isFinite(top) && Number.isFinite(bottom)) apply(top!, bottom!)
  return () => {
    stopFollowing?.()
    if (window.__ambyApplyInsets === apply) delete window.__ambyApplyInsets
    document.documentElement.style.removeProperty(TOP)
    document.documentElement.style.removeProperty(BOTTOM)
  }
}
