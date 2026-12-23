"use client"

import { IconButton } from "@/components/ui/icon-button"
import * as React from "react"
import { useTranslation } from "react-i18next"
import { Check, CloudCheck } from "lucide-react"
import { Button } from "@/components/ui/button"
import { userColorStyle } from "@/themes/user-color-style"
import { cn } from "@/lib/utils"
import { SUPPORTED_LANGUAGES } from "@/lib/i18n"
import { BUILTIN_THEME_FAMILIES, type ThemeModePreference } from "@/lib/themes"
import { ACCENT_HEX } from "@/themes/palettes"
import { resolveSyncPort, unavailableSyncPort } from "@/lib/sync/sync-port"
import { ACCENTS, type AccentId } from "../app-config"
import { useSettingsStore } from "../use-settings-store"
import { EmptyStateHeader } from "../vault/empty-state-header"
import { StarterPicker } from "../modules/starter-picker"
import { ConnectWizard } from "../sync/connect-wizard"
import { DEFAULT_STARTER_ID, type StarterId } from "../starter-presets"

type Step = "language" | "preset" | "appearance" | "sync"
const STEPS: Step[] = ["language", "preset", "appearance", "sync"]

/** What "Skip" and the wizard start with: the standard modules, the Amby theme in the system's
 *  mode with the rose accent, and no sync. */
const WELCOME_DEFAULTS = {
  starter: DEFAULT_STARTER_ID,
  theme: "system",
  accent: "rose" as AccentId,
}

type FamilyId = (typeof BUILTIN_THEME_FAMILIES)[number]["id"]
const FAMILY_LABEL_KEYS: Record<FamilyId, string> = {
  amby: "settings.appearance.themeStandard",
  catppuccin: "settings.appearance.themeCatppuccin",
  gruvbox: "settings.appearance.themeMaterialGruvbox",
}
const MODES: ThemeModePreference[] = ["light", "dark", "system"]

function familyAndMode(themeId: string): { family: FamilyId; mode: ThemeModePreference } {
  for (const family of BUILTIN_THEME_FAMILIES) {
    for (const [mode, id] of Object.entries(family.variants)) {
      if (id === themeId) return { family: family.id, mode: mode as ThemeModePreference }
    }
  }
  return { family: "amby", mode: "system" }
}

function themeFor(family: FamilyId, mode: ThemeModePreference): string {
  const def = BUILTIN_THEME_FAMILIES.find((item) => item.id === family) ?? BUILTIN_THEME_FAMILIES[0]
  return def.variants[mode] ?? def.variants.dark ?? "dark"
}

const choiceClass = (selected: boolean, centered = false) =>
  cn(
    "h-auto min-w-0 shrink rounded-xl border px-4 py-3 whitespace-normal focus-visible:ring-2 focus-visible:ring-focus",
    centered ? "text-center" : "text-left",
    selected
      ? "border-accent bg-accent/5 font-medium text-fg ring-1 ring-accent"
      : "border-line bg-surface-raised font-normal text-fg hover:bg-surface-hover/40",
  )

/**
 * The first launch: language, the starting set of modules, the look, and an offer to connect
 * sync. The module choice is a preference used whenever Amby initializes a vault.
 */
export function WelcomeWizard() {
  const { t } = useTranslation()
  const prefs = useSettingsStore((s) => s.prefs)
  const setPrefs = useSettingsStore((s) => s.setPrefs)
  const [step, setStep] = React.useState<Step>("language")
  const [starter, setStarter] = React.useState<StarterId>(WELCOME_DEFAULTS.starter)
  const [connecting, setConnecting] = React.useState(false)
  const [connected, setConnected] = React.useState(false)
  const port = React.useMemo(() => resolveSyncPort(), [])
  const syncAvailable = port !== unavailableSyncPort

  // The wizard opens with its defaults applied, so the screen already looks as "Skip" leaves it.
  React.useEffect(() => {
    void useSettingsStore
      .getState()
      .setPrefs({ theme: WELCOME_DEFAULTS.theme, accent: WELCOME_DEFAULTS.accent })
  }, [])

  const finish = (chosenStarter: StarterId, syncOffer: boolean) =>
    setPrefs({
      onboarding: {
        completed: true,
        starter: chosenStarter,
        syncOfferPending: syncOffer,
      },
    })

  const skip = () =>
    void setPrefs({
      theme: WELCOME_DEFAULTS.theme,
      accent: WELCOME_DEFAULTS.accent,
      onboarding: {
        completed: true,
        starter: WELCOME_DEFAULTS.starter,
        syncOfferPending: false,
      },
    })

  const index = STEPS.indexOf(step)
  const next = () => setStep(STEPS[Math.min(index + 1, STEPS.length - 1)])
  const back = () => setStep(STEPS[Math.max(index - 1, 0)])
  const { family, mode } = familyAndMode(prefs.theme)
  const familyDef = BUILTIN_THEME_FAMILIES.find((item) => item.id === family)

  return (
    <div data-glass-frame="" className="flex h-screen flex-col bg-surface">
      <EmptyStateHeader />
      <div className="amby-startup-content">
        <main aria-labelledby="welcome-step-title" className="amby-startup-panel gap-4">
          <header className="flex flex-col gap-1.5">
            <p className="text-2xs font-medium uppercase tracking-wider text-fg-muted">
              {t("welcome.title")} ·{" "}
              {t("welcome.stepOf", { current: index + 1, total: STEPS.length })}
            </p>
            <h1 id="welcome-step-title" className="text-xl font-semibold text-fg">
              {t(`welcome.${step}.title`)}
            </h1>
            <p className="text-sm leading-relaxed text-fg-muted">
              {t(`welcome.${step}.description`)}
            </p>
            <div className="mt-2 flex gap-1.5" aria-hidden>
              {STEPS.map((item, i) => (
                <span
                  key={item}
                  className={cn(
                    "h-1 flex-1 rounded-full",
                    i <= index ? "bg-accent" : "bg-surface-sunken",
                  )}
                />
              ))}
            </div>
          </header>

          {step === "language" && (
            <div className="flex flex-col gap-3">
              <div role="radiogroup" className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {SUPPORTED_LANGUAGES.map((item) => {
                  const selected = prefs.language === item.code
                  return (
                    <Button
                      variant={null}
                      size={null}
                      key={item.code}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      lang={item.code}
                      onClick={() => void setPrefs({ language: item.code })}
                      className={choiceClass(selected)}
                    >
                      {selected && <Check className="size-4 text-accent" aria-hidden />}
                      {item.nativeName}
                    </Button>
                  )
                })}
              </div>
              <p className="text-xs leading-relaxed text-fg-muted">
                {t("welcome.language.skipHint")}
              </p>
            </div>
          )}

          {step === "preset" && <StarterPicker selectedId={starter} onSelect={setStarter} />}

          {step === "appearance" && (
            <div className="flex flex-col gap-5">
              <fieldset className="flex flex-col gap-2">
                <legend className="mb-2 text-xs/[inherit] font-medium text-fg">
                  {t("welcome.appearance.theme")}
                </legend>
                <div role="radiogroup" className="grid grid-cols-3 gap-2">
                  {BUILTIN_THEME_FAMILIES.map((item) => (
                    <Button
                      variant={null}
                      size={null}
                      key={item.id}
                      type="button"
                      role="radio"
                      aria-checked={family === item.id}
                      onClick={() => void setPrefs({ theme: themeFor(item.id, mode) })}
                      className={choiceClass(family === item.id, true)}
                    >
                      {t(FAMILY_LABEL_KEYS[item.id])}
                    </Button>
                  ))}
                </div>
              </fieldset>
              <fieldset className="flex flex-col gap-2">
                <legend className="mb-2 text-xs/[inherit] font-medium text-fg">
                  {t("welcome.appearance.mode")}
                </legend>
                <div role="radiogroup" className="grid grid-cols-3 gap-2">
                  {MODES.filter((item) => familyDef?.variants[item]).map((item) => (
                    <Button
                      variant={null}
                      size={null}
                      key={item}
                      type="button"
                      role="radio"
                      aria-checked={mode === item}
                      onClick={() => void setPrefs({ theme: themeFor(family, item) })}
                      className={choiceClass(mode === item, true)}
                    >
                      {t(`welcome.appearance.${item}`)}
                    </Button>
                  ))}
                </div>
              </fieldset>
              <fieldset className="flex flex-col gap-2">
                <legend className="mb-2 text-xs/[inherit] font-medium text-fg">
                  {t("welcome.appearance.accent")}
                </legend>
                <div role="radiogroup" className="flex flex-wrap items-center gap-2.5">
                  {ACCENTS.map((accent) => {
                    const selected = prefs.accent === accent
                    const label = t(`welcome.appearance.accents.${accent}`)
                    return (
                      <IconButton
                        variant={null}
                        size="icon-sm"
                        key={accent}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        label={label}
                        onClick={() => void setPrefs({ accent })}
                        style={userColorStyle({ background: ACCENT_HEX[accent] })}
                        className={cn(
                          "rounded-full ring-2 ring-offset-2 ring-offset-surface-raised focus-visible:ring-2 focus-visible:ring-focus",
                          selected ? "ring-fg/80" : "ring-transparent hover:ring-fg/30",
                        )}
                      >
                        {selected && <Check className="size-4 text-fg-on-accent" aria-hidden />}
                      </IconButton>
                    )
                  })}
                </div>
              </fieldset>
            </div>
          )}

          {step === "sync" && (
            <div className="flex flex-col gap-3">
              {!syncAvailable ? (
                <p className="text-sm text-fg-muted">{t("welcome.sync.unavailable")}</p>
              ) : connected ? (
                <p
                  role="status"
                  className="flex items-start gap-2 rounded-lg border border-line px-3 py-2 text-sm text-fg"
                >
                  <CloudCheck className="mt-0.5 size-4 shrink-0 text-accent" aria-hidden />
                  {t("welcome.sync.connected")}
                </p>
              ) : connecting ? (
                <div className="sync-settings-page">
                  <ConnectWizard
                    port={port}
                    onConnected={() => {
                      setConnected(true)
                      setConnecting(false)
                    }}
                    defaultDeviceName={t("sync.wizard.defaultDeviceName", {
                      platform: typeof navigator === "undefined" ? "" : navigator.platform,
                    })}
                  />
                </div>
              ) : (
                <>
                  <p className="text-sm leading-relaxed text-fg-muted">{t("welcome.sync.later")}</p>
                  <Button
                    variant="outline"
                    className="self-start"
                    onClick={() => setConnecting(true)}
                  >
                    {t("welcome.sync.connect")}
                  </Button>
                </>
              )}
            </div>
          )}

          <footer className="mt-auto flex items-center justify-between gap-2 border-t border-line pt-3">
            {step === "language" ? (
              <Button variant="ghost" onClick={skip}>
                {t("welcome.skip")}
              </Button>
            ) : (
              <Button variant="ghost" onClick={back}>
                {t("welcome.back")}
              </Button>
            )}
            {step === "sync" ? (
              <Button onClick={() => void finish(starter, connected)}>
                {connected ? t("welcome.finish") : t("welcome.sync.without")}
              </Button>
            ) : (
              <Button onClick={next}>{t("welcome.next")}</Button>
            )}
          </footer>
        </main>
      </div>
    </div>
  )
}
