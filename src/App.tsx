import * as React from "react"
import { useTranslation } from "react-i18next"
import { ThemeProvider } from "./components/theme-provider"
import { TooltipProvider } from "./components/ui/tooltip-provider"
import { ConfirmDialogHost } from "./components/confirm-dialog-host"
import {
  useApplyPreferences,
  useSettingsStore,
  useWindowStatePersistence,
} from "./components/workspace/use-settings-store"
import { MotionConfig } from "motion/react"
import { MotionPulse } from "./lib/motion"
import { motionTransitions } from "./lib/motion-config"
import {
  runAutomaticAppUpdate,
  type StartupUpdateResult,
  type UpdateInstallProgress,
} from "./lib/app-updater"
import { isTauri } from "./lib/storage"
import { isAndroidShell } from "./lib/platform"
import { EmojiPickerWarmup } from "./components/workspace/emoji-picker-warmup"
import { AppIconThemeSync } from "./components/workspace/settings/app-icon-theme-sync"
import { Workspace } from "./components/workspace/workspace"
import { VaultPreparing } from "./components/workspace/vault-preparing"
import { ExternalConflictDialog } from "./components/workspace/external-conflict-dialog"

// Shown once, on the first launch: kept out of the startup bundle.
const WelcomeWizard = React.lazy(() =>
  import("./components/workspace/welcome/welcome-wizard").then((module) => ({
    default: module.WelcomeWizard,
  })),
)

const startParams = new URLSearchParams(window.location.search)
// The design reference is a development tool. The `import.meta.env.DEV` guard lets the bundler drop the
// import, so the page is not part of a production build.
const isDesignReference = import.meta.env.DEV && startParams.get("ambyView") === "design-reference"
const DesignReference = import.meta.env.DEV
  ? React.lazy(() => import("./dev/design-reference"))
  : null
/** The welcome wizard belongs to the desktop app; the browser build shows it on `?ambyWelcome`. */
const welcomeAllowed = isTauri() || startParams.has("ambyWelcome")

function StartupPulse() {
  return (
    <main
      aria-busy="true"
      data-glass-frame=""
      className="flex h-screen items-center justify-center bg-surface text-fg-muted"
    >
      <MotionPulse className="size-5 rounded-full bg-surface-sunken" />
    </main>
  )
}

/** An update at the start can take a minute on a slow network: the window says so instead of staying empty. */
function StartupUpdateScreen({ progress }: { progress: UpdateInstallProgress }) {
  const { t } = useTranslation()
  const percent = progress.phase === "downloading" ? progress.percent : null
  return (
    <main
      aria-busy="true"
      data-glass-frame=""
      className="flex h-screen flex-col items-center justify-center gap-4 bg-surface text-sm text-fg-muted"
    >
      <p className="tabular-nums">
        {percent !== null
          ? t("settings.updates.downloadingProgress", { progress: percent })
          : progress.phase === "downloading"
            ? t("settings.updates.downloading")
            : progress.phase === "restarting"
              ? t("settings.updates.restarting")
              : t("settings.updates.installing")}
      </p>
      {percent !== null ? (
        <div
          role="progressbar"
          aria-label={t("settings.updates.downloading")}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          className="h-1 w-56 overflow-hidden rounded-full bg-surface-sunken"
        >
          <div className="h-full rounded-full bg-accent" style={{ width: `${percent}%` }} />
        </div>
      ) : (
        <MotionPulse className="size-5 rounded-full bg-surface-sunken" />
      )}
    </main>
  )
}

function PreferencesGate() {
  const preferencesReady = useApplyPreferences()
  const windowStateReady = useWindowStatePersistence(true)
  const autoUpdate = useSettingsStore((state) => state.prefs.updates.autoUpdate)
  const updateChannel = useSettingsStore((state) => state.prefs.updates.channel)
  const onboardingDone = useSettingsStore((state) => state.prefs.onboarding.completed)
  const startupUpdateRef = React.useRef<Promise<StartupUpdateResult> | null>(null)
  const [startupUpdateReady, setStartupUpdateReady] = React.useState(false)
  const [updateProgress, setUpdateProgress] = React.useState<UpdateInstallProgress | null>(null)

  // Android says that an update exists and waits for the person. The launch never waits for it.
  const androidCheckStarted = React.useRef(false)
  React.useEffect(() => {
    if (!preferencesReady || androidCheckStarted.current) return
    androidCheckStarted.current = true
    if (!autoUpdate || import.meta.env.DEV || !isTauri() || !isAndroidShell()) return
    void import("./components/workspace/mobile/android-update-startup").then((module) =>
      module.checkForUpdateOnStart(updateChannel),
    )
  }, [autoUpdate, preferencesReady, updateChannel])

  React.useEffect(() => {
    if (!preferencesReady) return
    // Snapshot the hydrated preference once. Enabling automatic updates while
    // notes are open takes effect on the next launch, avoiding a surprise exit.
    startupUpdateRef.current ??= autoUpdate
      ? runAutomaticAppUpdate(updateChannel, setUpdateProgress)
      : Promise.resolve("ready")
    let cancelled = false
    void startupUpdateRef.current.then((result) => {
      if (!cancelled && result === "ready") setStartupUpdateReady(true)
    })
    return () => {
      cancelled = true
    }
  }, [autoUpdate, preferencesReady, updateChannel])

  if (preferencesReady && windowStateReady && !startupUpdateReady && updateProgress) {
    return <StartupUpdateScreen progress={updateProgress} />
  }
  if (!preferencesReady || !windowStateReady || !startupUpdateReady) return <StartupPulse />
  if (welcomeAllowed && !onboardingDone) {
    return (
      <React.Suspense fallback={<StartupPulse />}>
        <WelcomeWizard />
      </React.Suspense>
    )
  }
  return (
    <>
      <Workspace />
      <EmojiPickerWarmup />
      <AppIconThemeSync />
      <ExternalConflictDialog />
      <VaultPreparing />
    </>
  )
}

export default function App() {
  if (isDesignReference && DesignReference) {
    return (
      <React.Suspense fallback={<StartupPulse />}>
        <DesignReference />
      </React.Suspense>
    )
  }
  return (
    <ThemeProvider attribute="class" defaultTheme="dark" enableSystem={true}>
      <MotionConfig reducedMotion="user" transition={motionTransitions.default}>
        <PreferencesGate />
        {/* The questions of the application (docs/notices.md, section 9): in every window and before any vault is open. */}
        <ConfirmDialogHost />
        <TooltipProvider />
      </MotionConfig>
    </ThemeProvider>
  )
}
