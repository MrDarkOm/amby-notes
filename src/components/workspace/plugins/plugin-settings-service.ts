import type { PluginSettingsService } from "@/lib/modules/host/plugin-settings"
import { loadWorkspaceConfig, updateModuleSettings } from "../app-config"
import { useSettingsStore } from "../use-settings-store"

/** Vault settings live in `workspace.json` under the plugin's ID, device settings in `settings.json`. */
export const pluginSettingsService: PluginSettingsService = {
  read: async (scope, moduleId) => {
    if (scope === "vault") return (await loadWorkspaceConfig()).moduleSettings?.[moduleId]
    if (!useSettingsStore.getState().hydrated) await useSettingsStore.getState().hydrate()
    return useSettingsStore.getState().prefs.pluginSettings[moduleId]
  },
  update: async (scope, moduleId, change) => {
    if (scope === "vault") return updateModuleSettings(moduleId, change)
    if (!useSettingsStore.getState().hydrated) await useSettingsStore.getState().hydrate()
    // Read and replaced without a pause between, so two quick updates both stay.
    const { prefs, setPrefs } = useSettingsStore.getState()
    const next = change(prefs.pluginSettings[moduleId])
    await setPrefs({ pluginSettings: { ...prefs.pluginSettings, [moduleId]: next } })
  },
}
