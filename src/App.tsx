import * as React from "react"
import { EmojiPickerWarmup } from "./components/workspace/emoji-picker-warmup"
import { Workspace } from "./components/workspace/workspace"
import { ExternalConflictDialog } from "./components/workspace/external-conflict-dialog"
import { ThemeProvider } from "./components/theme-provider"
import { TooltipProvider } from "./components/ui/tooltip-provider"
import { ConfirmDialogHost } from "./components/confirm-dialog-host"
import {
  useApplyPreferences,
  useSettingsStore,
  useWindowStatePersistence,
} from "./components/workspace/use-settings-store"
import { StandaloneSettingsWindow } from "./components/workspace/settings-dialog"
import { MotionConfig } from "motion/react"
import { MotionPulse } from "./lib/motion"
import { motionTransitions } from "./lib/motion-config"
import { runAutomaticAppUpdate, type StartupUpdateResult } from "./lib/app-updater"
import { isTauri } from "./lib/storage"

// Shown once, on the first launch: kept out of the startup bundle.
const WelcomeWizard = React.lazy(() =>
  import("./components/workspace/welcome/welcome-wizard").then((module) => ({
    default: module.WelcomeWizard,
  })),
)

const startParams = new URLSearchParams(window.location.search)
const isSettingsWindow = startParams.get("ambyView") === "settings"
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

function PreferencesGate() {
  const preferencesReady = useApplyPreferences()
  const windowStateReady = useWindowStatePersistence(!isSettingsWindow)
  const autoUpdate = useSettingsStore((state) => state.prefs.updates.autoUpdate)
  const updateChannel = useSettingsStore((state) => state.prefs.updates.channel)
  const onboardingDone = useSettingsStore((state) => state.prefs.onboarding.completed)
  const startupUpdateRef = React.useRef<Promise<StartupUpdateResult> | null>(null)
  const [startupUpdateReady, setStartupUpdateReady] = React.useState(isSettingsWindow)

  React.useEffect(() => {
    if (!preferencesReady || isSettingsWindow) return
    // Snapshot the hydrated preference once. Enabling automatic updates while
    // notes are open takes effect on the next launch, avoiding a surprise exit.
    startupUpdateRef.current ??= autoUpdate
      ? runAutomaticAppUpdate(updateChannel)
      : Promise.resolve("ready")
    let cancelled = false
    void startupUpdateRef.current.then((result) => {
      if (!cancelled && result === "ready") setStartupUpdateReady(true)
    })
    return () => {
      cancelled = true
    }
  }, [autoUpdate, preferencesReady, updateChannel])

  if (!preferencesReady || !windowStateReady || !startupUpdateReady) return <StartupPulse />
  if (isSettingsWindow) return <StandaloneSettingsWindow />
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
      <ExternalConflictDialog />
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
