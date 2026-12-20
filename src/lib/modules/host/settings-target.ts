export const SETTINGS_SECTION_IDS = [
  "general",
  "appearance",
  "interface",
  "editor",
  "shortcuts",
  "modules",
  "plugins",
  "sync",
  "about",
] as const

export type SettingsSectionId = (typeof SETTINGS_SECTION_IDS)[number]

export interface SettingsNavigationTarget {
  section: SettingsSectionId
  moduleId?: string
}
