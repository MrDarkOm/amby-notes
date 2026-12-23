import { settingsRepository } from "@/lib/storage"
import { addSettingsMember } from "@/lib/storage/settings-json"
import { convertThemeV1 } from "@/themes/convert-theme-v1"
import { parseThemeDefinition, type ThemeDefinitionV2 } from "@/themes/theme-definition"
import { useAppNoticesStore } from "./notices/use-app-notices-store"

interface ThemeMigrationOutcome {
  from: 1
  at: string
  converted: number
  partial: number
  /** Absent in completed migration records that predate this count. */
  mergedOrDropped?: number
  failed: number
  failedIds: (string | null)[]
  backup: string
}

export interface ThemeLibraryV2 {
  version: 2
  themes: ThemeDefinitionV2[]
  migration?: ThemeMigrationOutcome
}

export const EMPTY_THEME_LIBRARY: ThemeLibraryV2 = { version: 2, themes: [] }

export function readThemeLibrary(raw: unknown): ThemeLibraryV2 | undefined {
  if (!raw || typeof raw !== "object" || !("version" in raw) || raw.version !== 2) return undefined
  const { themes, ...library } = raw as ThemeLibraryV2
  return {
    ...library,
    themes: Array.isArray(themes)
      ? themes
          .map(parseThemeDefinition)
          .filter((theme): theme is ThemeDefinitionV2 => theme !== null)
      : [],
  }
}

function originalId(entry: unknown): string | null {
  return entry && typeof entry === "object" && "id" in entry && typeof entry.id === "string"
    ? entry.id
    : null
}

function preflight(raw: unknown) {
  const themes: ThemeDefinitionV2[] = []
  const failedIds: (string | null)[] = []
  let converted = 0
  let partial = 0
  let mergedOrDropped = 0
  if (raw !== undefined && !Array.isArray(raw)) {
    return { themes, converted, partial, mergedOrDropped, failed: 1, failedIds: [originalId(raw)] }
  }
  for (const entry of raw ?? []) {
    const result = convertThemeV1(entry)
    mergedOrDropped += result.byDesign.length
    if (!result.theme) {
      failedIds.push(originalId(entry))
      continue
    }
    themes.push(result.theme)
    if (result.skippedTokens.length > 0) partial++
    else converted++
  }
  return { themes, converted, partial, mergedOrDropped, failed: failedIds.length, failedIds }
}

/** Called inside the settings write queue. A compare failure requires a new read and preflight. */
export async function migrateThemeLibrary(file: string, raw: string, legacyThemes: unknown) {
  const { themes, ...counts } = preflight(legacyThemes)
  const backup = await settingsRepository.backupGlobalSettings(file, raw)
  const migration: ThemeMigrationOutcome = {
    from: 1,
    at: new Date().toISOString(),
    ...counts,
    backup,
  }
  const library: ThemeLibraryV2 = { version: 2, themes, migration }
  const next = addSettingsMember(raw, "themeLibrary", library)
  if (!(await settingsRepository.compareWriteGlobalRaw(file, raw, next))) return null

  if (counts.partial || counts.failed) {
    useAppNoticesStore.getState().post({
      id: "theme-library-migration-v2",
      level: "warning",
      titleKey: "notices.app.themeMigration.title",
      lineKey: "notices.app.themeMigration.line",
      params: { partial: counts.partial, failed: counts.failed },
    })
  }
  return library
}
