import * as React from "react"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/primitives"
import { Switch } from "@/components/ui/switch"
import {
  isAndroidUpdateBusy,
  useAndroidUpdateStore,
  type AndroidUpdateState,
} from "@/lib/android-update-store"
import { getCurrentAppVersion, isAppUpdaterAvailable } from "@/lib/app-updater"
import { errorType, logger } from "@/lib/logger"
import * as updaterPort from "@/lib/storage/updater-port"
import { ManualDownloadLink } from "../manual-download-link"
import { useAppNoticesStore } from "../notices/use-app-notices-store"
import { Row } from "../settings/settings-common"
import { UpdateChannelRow } from "../settings/settings-updates"
import { useSettingsStore } from "../use-settings-store"
import { UPDATE_NOTICE_ID } from "./android-update-startup"

function useStatus(state: AndroidUpdateState, version: string): React.ReactNode {
  const { t } = useTranslation()
  if (!isAppUpdaterAvailable()) return t("settings.updates.android.installedOnly")
  switch (state.phase) {
    case "idle":
      return t("settings.updates.checkHint")
    case "checking":
      return t("settings.updates.checking")
    case "current":
      return t("settings.updates.current")
    case "available":
      return t("settings.updates.available", { version })
    case "downloading":
      return state.percent === null
        ? t("settings.updates.downloading")
        : t("settings.updates.downloadingProgress", { progress: state.percent })
    case "installing":
      return t("settings.updates.installing")
    case "confirming":
      return t("settings.updates.android.confirming")
    case "restarting":
      return t("settings.updates.android.installed")
    case "metered":
      return t("settings.updates.android.needsWifi")
    case "permission":
      return t("settings.updates.android.permission")
    case "flushError":
      return t("settings.updates.flushError", { version })
    case "error":
      return t("settings.updates.error")
    case "installError":
      if (state.code === "conflict") return t("settings.updates.android.conflict", { version })
      if (state.code === "storage") return t("settings.updates.android.storage", { version })
      if (state.code === "blocked") return t("settings.updates.android.blocked", { version })
      return (
        <>
          {t("settings.updates.installError", { version })} <ManualDownloadLink version={version} />
        </>
      )
  }
}

/** Updates of the Android app: the preferences of the desktop, and the steps Android needs. */
export function AndroidUpdateSettings({ showVersion = true }: { showVersion?: boolean }) {
  const { t } = useTranslation()
  const prefs = useSettingsStore((state) => state.prefs)
  const setPrefs = useSettingsStore((state) => state.setPrefs)
  const { update, channel, state, check, install, cancel, reset } = useAndroidUpdateStore()
  const [currentVersion, setCurrentVersion] = React.useState("")
  const busy = isAndroidUpdateBusy(state)
  const supported = isAppUpdaterAvailable()
  const status = useStatus(state, update?.version ?? "")

  React.useEffect(() => {
    let alive = true
    void getCurrentAppVersion().then((version) => alive && setCurrentVersion(version))
    return () => {
      alive = false
    }
  }, [])

  // An update belongs to the channel it was found on.
  React.useEffect(() => {
    if (!channel || channel === prefs.updates.channel || busy) return
    reset()
    useAppNoticesStore.getState().dismiss(UPDATE_NOTICE_ID)
  }, [busy, channel, prefs.updates.channel, reset])

  const save = (updates: Partial<typeof prefs.updates>) =>
    void setPrefs({ updates: { ...prefs.updates, ...updates } })

  const openInstallSettings = async () => {
    try {
      await updaterPort.openAndroidInstallSettings()
    } catch (error) {
      logger.warn("updater.install_failed", { errorType: errorType(error) })
    }
  }

  const cancellable = ["downloading", "installing", "confirming"].includes(state.phase)

  return (
    <div className="amby-mobile-card" data-android-updates="">
      {showVersion && (
        <Row label={t("settings.updates.currentVersion")}>
          <span className="text-ui text-fg-muted">{currentVersion}</span>
        </Row>
      )}
      <Row label={t("settings.updates.android.autoCheck")}>
        <Switch
          aria-label={t("settings.updates.android.autoCheck")}
          checked={prefs.updates.autoUpdate}
          onCheckedChange={(autoUpdate) => save({ autoUpdate })}
        />
      </Row>
      <Row
        label={t("settings.updates.android.mobileData")}
        help={t("settings.updates.android.mobileDataHint")}
      >
        <Switch
          aria-label={t("settings.updates.android.mobileData")}
          checked={prefs.updates.mobileData}
          // A running download keeps the choice it started with.
          disabled={busy}
          onCheckedChange={(mobileData) => save({ mobileData })}
        />
      </Row>
      <UpdateChannelRow
        channel={prefs.updates.channel}
        disabled={busy}
        onChange={(next) => save({ channel: next })}
      />
      <Row label={t("settings.updates.check")} hint={<span aria-live="polite">{status}</span>}>
        <div className="flex flex-wrap items-center gap-2">
          {busy && <Spinner className="[&_svg]:size-4" />}
          {state.phase === "permission" && (
            <Button type="button" variant="outline" onClick={() => void openInstallSettings()}>
              {t("settings.updates.android.openSettings")}
            </Button>
          )}
          {cancellable ? (
            <Button type="button" variant="outline" onClick={() => void cancel()}>
              {t("common.cancel")}
            </Button>
          ) : (
            <Button
              type="button"
              variant="outline"
              disabled={!supported || busy}
              onClick={() => void check(prefs.updates.channel)}
            >
              {t("settings.updates.checkAction")}
            </Button>
          )}
          {update && !busy && (
            <Button type="button" onClick={() => void install(prefs.updates.mobileData)}>
              {t("settings.updates.android.updateTo", { version: update.version })}
            </Button>
          )}
        </div>
      </Row>
    </div>
  )
}
