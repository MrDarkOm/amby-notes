/**
 * Development-only reference of the design system: every registry token with its value under each
 * built-in theme, the scale samples, and every shared component. Reached with `?ambyView=design-reference`
 * in a development build; `App.tsx` references this module only behind `import.meta.env.DEV`, so it is
 * not part of the production bundle. It is a checking tool, not a product screen, so its text is English.
 */
import * as React from "react"
import { applyThemeTokensToElement } from "@/components/workspace/theme-application"
import { DEFAULT_PREFS } from "@/components/workspace/app-config"
import { Button } from "@/components/ui/button"
import { isTauri } from "@/lib/storage"
import { BUILTIN_THEMES, type BuiltinTheme } from "@/lib/themes"
import { TOKEN_REGISTRY, type TokenSpec } from "@/themes/tokens"
import { userColorStyle } from "@/themes/user-color-style"
import { ComponentShowcase } from "./design-reference-components"
import { useThemeValues } from "./use-theme-values"
import { DESIGN_REFERENCE_RETURN_KEY } from "./design-reference-return"

const CONCRETE_THEMES = BUILTIN_THEMES.filter((theme) => theme.mode !== "system")
const CATEGORIES = ["color", "type", "space", "elevation", "motion"] as const
const RADII = ["--radius-sm", "--radius-md", "--radius-lg", "--radius"]
const SHADOWS = ["--shadow-1", "--shadow-2", "--shadow-3", "--shadow-4"]
const Z_LAYERS = [
  "base",
  "sticky",
  "dialog",
  "popover",
  "dropdown",
  "toast",
  "tooltip",
  "drag",
] as const

function ValueCell({ spec, value }: { spec: TokenSpec; value: string | undefined }) {
  if (!value) return <td className="px-2 py-1 text-fg-subtle">-</td>
  return (
    <td className="px-2 py-1 align-top">
      <div className="flex items-center gap-1.5">
        {spec.kind === "color" && (
          <span
            aria-hidden="true"
            className="size-4 shrink-0 rounded-sm border border-line"
            style={userColorStyle({ backgroundColor: value })}
          />
        )}
        <code className="min-w-0 text-2xs break-all">{value}</code>
      </div>
    </td>
  )
}

function TokenTable({
  category,
  themes,
  values,
}: {
  category: (typeof CATEGORIES)[number]
  themes: readonly BuiltinTheme[]
  values: ReturnType<typeof useThemeValues>
}) {
  const specs = TOKEN_REGISTRY.filter((spec) => spec.category === category)
  if (specs.length === 0) return null
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-sm font-medium text-fg">
        {category} ({specs.length})
      </h3>
      <div className="overflow-x-auto rounded-lg border border-line">
        <table className="w-full border-collapse text-left text-xs">
          <thead className="bg-surface-raised text-fg-muted">
            <tr>
              <th className="px-2 py-1.5 font-medium">Token</th>
              <th className="px-2 py-1.5 font-medium">Kind / tier</th>
              {themes.map((theme) => (
                <th key={theme.id} className="px-2 py-1.5 font-medium">
                  {theme.id}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-line-subtle">
            {specs.map((spec) => (
              <tr key={spec.name}>
                <td className="px-2 py-1 align-top">
                  <code className="text-2xs break-all">{spec.name}</code>
                  <div className="text-2xs text-fg-muted">{spec.description}</div>
                </td>
                <td className="px-2 py-1 align-top whitespace-nowrap text-fg-muted">
                  {spec.kind} / {spec.tier}
                  {spec.themable ? " / themable" : ""}
                </td>
                {themes.map((theme) => (
                  <ValueCell key={theme.id} spec={spec} value={values[theme.id]?.[spec.name]} />
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}

function Samples() {
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-4">
        {RADII.map((name) => (
          <div key={name} className="flex flex-col items-center gap-1 text-2xs text-fg-muted">
            <div
              className="size-14 border border-line-strong bg-surface-sunken"
              style={{ borderRadius: `var(${name})` }}
            />
            {name}
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-end gap-6">
        {SHADOWS.map((name) => (
          <div key={name} className="flex flex-col items-center gap-2 text-2xs text-fg-muted">
            <div
              className="size-16 rounded-md bg-surface-raised"
              style={{ boxShadow: `var(${name})` }}
            />
            {name}
          </div>
        ))}
      </div>
      <div className="flex flex-wrap gap-2 text-2xs text-fg-muted">
        z layers, bottom to top:
        {Z_LAYERS.map((layer) => (
          <code key={layer} className="rounded-sm bg-surface-sunken px-1">
            z-{layer}
          </code>
        ))}
      </div>
    </div>
  )
}

export default function DesignReference() {
  const [returnTo] = React.useState(() => sessionStorage.getItem(DESIGN_REFERENCE_RETURN_KEY))
  const [themeId, setThemeId] = React.useState(CONCRETE_THEMES[0].id)
  const theme = CONCRETE_THEMES.find((item) => item.id === themeId) ?? CONCRETE_THEMES[0]
  const values = useThemeValues(CONCRETE_THEMES)
  const pageRef = React.useRef<HTMLDivElement>(null)

  // The reference owns the page: nothing of the app's own theme may leak into the probes.
  React.useLayoutEffect(() => {
    document.documentElement.classList.remove("dark", "light")
    document.documentElement.removeAttribute("style")
  }, [])

  React.useLayoutEffect(() => {
    const page = pageRef.current
    if (page) applyThemeTokensToElement(page.style, theme, { accent: DEFAULT_PREFS.accent })
  }, [theme])

  return (
    <div
      ref={pageRef}
      // The app shell turns off page scrolling, so the reference scrolls inside its own viewport.
      className={`${theme.mode === "dark" ? "dark" : "light"} h-dvh overflow-y-auto bg-surface text-fg`}
    >
      <header
        // In the desktop window the header sits under the native title bar: clear the window
        // buttons and let the bar drag the window.
        data-tauri-drag-region={isTauri() ? "" : undefined}
        className={`sticky top-0 z-sticky flex flex-wrap items-center gap-2 border-b border-line bg-surface-raised py-3 pr-6 ${isTauri() ? "pl-24" : "pl-6"}`}
      >
        {returnTo && (
          <Button variant="outline" size="sm" onClick={() => window.location.assign(returnTo)}>
            Back to the app
          </Button>
        )}
        <h1 className="mr-4 text-lg font-semibold">Design reference</h1>
        {CONCRETE_THEMES.map((item) => (
          <Button
            key={item.id}
            size="sm"
            variant={item.id === theme.id ? "default" : "outline"}
            aria-pressed={item.id === theme.id}
            onClick={() => setThemeId(item.id)}
          >
            {item.id}
          </Button>
        ))}
      </header>
      <main className="mx-auto flex max-w-7xl flex-col gap-8 px-6 py-6">
        <section className="flex flex-col gap-3">
          <h2 className="text-md font-semibold">Components under {theme.id}</h2>
          <ComponentShowcase />
        </section>
        <section className="flex flex-col gap-3">
          <h2 className="text-md font-semibold">Scales under {theme.id}</h2>
          <Samples />
        </section>
        <section className="flex flex-col gap-4">
          <h2 className="text-md font-semibold">Tokens in every built-in theme</h2>
          {CATEGORIES.map((category) => (
            <TokenTable
              key={category}
              category={category}
              themes={CONCRETE_THEMES}
              values={values}
            />
          ))}
        </section>
      </main>
    </div>
  )
}
