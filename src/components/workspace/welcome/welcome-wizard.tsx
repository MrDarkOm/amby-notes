"use client"

import * as React from "react"
import { useTranslation } from "react-i18next"
import { Check, CloudCheck } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { SUPPORTED_LANGUAGES } from "@/lib/i18n"
import { BUILTIN_THEME_FAMILIES, type ThemeModePreference } from "@/lib/themes"
import { ACCENT_HEX } from "@/themes/palettes"
import { resolveSyncPort, unavailableSyncPort } from "@/lib/sync/sync-port"
import { ACCENTS, type AccentId, type Language } from "../app-config"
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

const choiceClass = (selected: boolean) =>
  cn(
    "flex items-center justify-center gap-2 rounded-xl border px-4 py-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring",
    selected
      ? "border-primary bg-primary/5 font-medium text-foreground ring-1 ring-primary"
      : "border-border bg-card text-foreground hover:bg-accent/40",
  )

/**
 * The first launch: language, the starting set of modules, the look, and an offer to connect
 * sync. Every choice is a preference; nothing in a vault is touched. The set is used by the first
 * vault the person makes afterwards (see use-new-vault-starter).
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
        firstVaultPending: true,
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
        firstVaultPending: true,
        syncOfferPending: false,
      },
    })

  const index = STEPS.indexOf(step)
  const next = () => setStep(STEPS[Math.min(index + 1, STEPS.length - 1)])
  const back = () => setStep(STEPS[Math.max(index - 1, 0)])
  const { family, mode } = familyAndMode(prefs.theme)
  const familyDef = BUILTIN_THEME_FAMILIES.find((item) => item.id === family)

  return (
    <div className="flex h-screen flex-col bg-background">
      <EmptyStateHeader />
      <div className="flex flex-1 items-start justify-center overflow-y-auto px-5 py-3 sm:items-center">
        <main
          aria-labelledby="welcome-step-title"
          className="flex w-full max-w-xl flex-col gap-4 rounded-2xl border border-border bg-card p-5 shadow-sm"
        >
          <header className="flex flex-col gap-1.5">
            <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
              {t("welcome.title")} ·{" "}
              {t("welcome.stepOf", { current: index + 1, total: STEPS.length })}
            </p>
            <h1 id="welcome-step-title" className="text-xl font-semibold text-foreground">
              {t(`welcome.${step}.title`)}
            </h1>
            <p className="text-sm leading-relaxed text-muted-foreground">
              {t(`welcome.${step}.description`)}
            </p>
            <div className="mt-2 flex gap-1.5" aria-hidden>
              {STEPS.map((item, i) => (
                <span
                  key={item}
                  className={cn("h-1 flex-1 rounded-full", i <= index ? "bg-primary" : "bg-muted")}
                />
              ))}
            </div>
          </header>

          {step === "language" && (
            <div className="flex flex-col gap-3">
              <div role="radiogroup" className="grid grid-cols-2 gap-2">
                {SUPPORTED_LANGUAGES.map((item) => {
                  const selected = prefs.language === item.code
                  return (
                    <button
                      key={item.code}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      lang={item.code}
                      onClick={() => void setPrefs({ language: item.code as Language })}
                      className={choiceClass(selected)}
                    >
                      {selected && <Check className="size-4 text-primary" aria-hidden />}
                      {t(item.labelKey, { lng: item.code })}
                    </button>
                  )
                })}
              </div>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {t("welcome.language.skipHint")}
              </p>
            </div>
          )}

          {step === "preset" && <StarterPicker selectedId={starter} onSelect={setStarter} />}

          {step === "appearance" && (
            <div className="flex flex-col gap-5">
              <fieldset className="flex flex-col gap-2">
                <legend className="mb-2 text-[12px] font-medium text-foreground">
                  {t("welcome.appearance.theme")}
                </legend>
                <div role="radiogroup" className="grid grid-cols-3 gap-2">
                  {BUILTIN_THEME_FAMILIES.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      role="radio"
                      aria-checked={family === item.id}
                      onClick={() => void setPrefs({ theme: themeFor(item.id, mode) })}
                      className={choiceClass(family === item.id)}
                    >
                      {t(FAMILY_LABEL_KEYS[item.id])}
                    </button>
                  ))}
                </div>
              </fieldset>
              <fieldset className="flex flex-col gap-2">
                <legend className="mb-2 text-[12px] font-medium text-foreground">
                  {t("welcome.appearance.mode")}
                </legend>
                <div role="radiogroup" className="grid grid-cols-3 gap-2">
                  {MODES.filter((item) => familyDef?.variants[item]).map((item) => (
                    <button
                      key={item}
                      type="button"
                      role="radio"
                      aria-checked={mode === item}
                      onClick={() => void setPrefs({ theme: themeFor(family, item) })}
                      className={choiceClass(mode === item)}
                    >
                      {t(`welcome.appearance.${item}`)}
                    </button>
                  ))}
                </div>
              </fieldset>
              <fieldset className="flex flex-col gap-2">
                <legend className="mb-2 text-[12px] font-medium text-foreground">
                  {t("welcome.appearance.accent")}
                </legend>
                <div role="radiogroup" className="flex flex-wrap items-center gap-2.5">
                  {ACCENTS.map((accent) => {
                    const selected = prefs.accent === accent
                    const label = t(`welcome.appearance.accents.${accent}`)
                    return (
                      <button
                        key={accent}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        aria-label={label}
                        title={label}
                        onClick={() => void setPrefs({ accent })}
                        style={{ background: ACCENT_HEX[accent] }}
                        className={cn(
                          "flex size-8 items-center justify-center rounded-full outline-none ring-2 ring-offset-2 ring-offset-card focus-visible:ring-ring",
                          selected
                            ? "ring-foreground/80"
                            : "ring-transparent hover:ring-foreground/30",
                        )}
                      >
                        {selected && <Check className="size-4 text-white" aria-hidden />}
                      </button>
                    )
                  })}
                </div>
              </fieldset>
            </div>
          )}

          {step === "sync" && (
            <div className="flex flex-col gap-3">
              {!syncAvailable ? (
                <p className="text-sm text-muted-foreground">{t("welcome.sync.unavailable")}</p>
              ) : connected ? (
                <p
                  role="status"
                  className="flex items-start gap-2 rounded-lg border border-border px-3 py-2 text-sm text-foreground"
                >
                  <CloudCheck className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
                  {t("welcome.sync.connected")}
                </p>
              ) : connecting ? (
                <div className="sync-settings-page max-h-[50vh] overflow-y-auto">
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
                  <p className="text-sm leading-relaxed text-muted-foreground">
                    {t("welcome.sync.later")}
                  </p>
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

          <footer className="flex items-center justify-between gap-2 border-t border-border pt-3">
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
