import * as React from "react"
import { useSettingsStore } from "../use-settings-store"

/** Offer to enable vault sync once after connecting an account in the welcome wizard. */
export function useVaultSyncOffer(vault: string | null, openSyncSettings: () => void): void {
  React.useEffect(() => {
    if (!vault) return
    const { prefs, setPrefs } = useSettingsStore.getState()
    if (!prefs.onboarding.syncOfferPending) return
    void setPrefs({ onboarding: { ...prefs.onboarding, syncOfferPending: false } }).catch(() => {
      // The settings writer already reports this save failure.
    })
    openSyncSettings()
  }, [openSyncSettings, vault])
}
