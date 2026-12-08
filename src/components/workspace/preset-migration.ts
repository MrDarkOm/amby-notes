import { settingsRepository } from "@/lib/storage"
import { errorType, logger } from "@/lib/logger"
import {
  PRESET_MIGRATION_VERSION,
  readWorkspaceModuleConfig,
  STANDARD_CATALOG_REVISION,
  STANDARD_MODULES,
  toCanonicalModuleId,
  type ProfileId,
} from "@/lib/modules"
import type { ActivityButton, PanelId, Side } from "./panel-registry"
import { getPreset, type Preset } from "./presets"
import { ensureOwnPreset } from "./starter-presets"
import type { LayoutConfig } from "./app-config"

export { PRESET_MIGRATION_VERSION }
export const PRESET_MIGRATION_ID = "preset-own-v1"
export const PRESET_MIGRATION_BACKUP_FILE = "migrations/preset-own-v1/backup.json"
export const PRESET_MIGRATION_OUTCOME_FILE = "migrations/preset-own-v1/outcome.json"

const WORKSPACE_FILE = "workspace.json"
const BUILTIN_IDS = new Set(["minimal", "simple", "standard"])

export interface PresetMigrationOutcomeRecord {
  version: number
  migrationId: typeof PRESET_MIGRATION_ID
  status: "in_progress" | "completed" | "rolled_back" | "failed"
  previousActivePresetId: string | null
  migratedPresetId: string | null
  createdPreset: boolean
  backupFile: typeof PRESET_MIGRATION_BACKUP_FILE
  startedAt: string
  completedAt?: string
  rolledBackAt?: string
  errorCode?: string
}

export type PresetMigrationPreflight =
  | { status: "already_completed"; migratedPresetId: string }
  | {
      status: "not_needed"
      reason: "missing_workspace" | "already_own_preset"
      activePresetId?: string
    }
  | { status: "blocked"; reason: "invalid_workspace_json" }
  | {
      status: "needs_finalize"
      migratedPresetId: string
      outcome: PresetMigrationOutcomeRecord
    }
  | {
      status: "ready"
      previousActivePresetId: string
      migratedPresetId: string
      createdPreset: boolean
      rawWorkspace: string
      hasExistingBackup: boolean
      nextWorkspaceJson: string
      modules: string[]
      preservedButtons: ActivityButton[] | null
      preservedActiveBySide: Record<Side, PanelId | null>
    }

export type PresetMigrationResult =
  | { status: "already_completed"; migratedPresetId: string }
  | {
      status: "not_needed"
      reason: "missing_workspace" | "already_own_preset"
      activePresetId?: string
    }
  | { status: "blocked"; reason: "invalid_workspace_json" }
  | { status: "completed"; migratedPresetId: string; createdPreset: boolean }
  | { status: "rolled_back"; errorCode: string; rolledBack: boolean }
  | { status: "failed"; errorCode: string; rolledBack: false }

export interface PresetMigrationOptions {
  /** Fallback layout from global settings when panelScope is global and workspace.json has none. */
  fallbackLayout?: LayoutConfig | null
  /** Vault generation bound to the open vault (null in contexts without generation tracking). */
  generation?: number | null
  /** A CLI request can adopt an existing custom preset that predates the marker. */
  adoptUnmarkedOwnPreset?: boolean
  /** Deterministic timestamp override for tests. */
  now?: number
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function parseJsonObject(raw: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(raw.replace(/^\uFEFF/, ""))
    return isPlainRecord(parsed) ? parsed : null
  } catch {
    return null
  }
}

function isSideRecord(value: unknown): value is Record<Side, PanelId | null> {
  if (!isPlainRecord(value)) return false
  return "left" in value || "right" in value
}

function parseOutcome(raw: string | null): PresetMigrationOutcomeRecord | null {
  if (raw === null) return null
  const parsed = parseJsonObject(raw)
  if (!parsed || parsed.migrationId !== PRESET_MIGRATION_ID) return null
  if (
    parsed.status !== "in_progress" &&
    parsed.status !== "completed" &&
    parsed.status !== "rolled_back" &&
    parsed.status !== "failed"
  ) {
    return null
  }
  return parsed as unknown as PresetMigrationOutcomeRecord
}

function resolveEffectiveModules(parsed: Record<string, unknown>, savedActiveId: string): string[] {
  const profile = isPlainRecord(parsed.profile) ? parsed.profile : null
  const isMinimal =
    savedActiveId === "minimal" || savedActiveId === "simple" || profile?.id === "minimal"

  if (Array.isArray(parsed.enabledModules)) {
    const strings = parsed.enabledModules.filter((id): id is string => typeof id === "string")
    if (profile && typeof profile.id === "string") {
      return readWorkspaceModuleConfig(parsed).enabledModules
    }
    return [...new Set(strings.map(toCanonicalModuleId))]
  }

  if (isMinimal) return []
  if (savedActiveId === "standard") return [...STANDARD_MODULES]
  const layout = isPlainRecord(parsed.layout) ? parsed.layout : null
  if (Array.isArray(layout?.activeModules)) {
    return [
      ...new Set(
        layout.activeModules
          .filter((id): id is string => typeof id === "string")
          .map(toCanonicalModuleId),
      ),
    ]
  }
  return [...STANDARD_MODULES]
}

/**
 * Strictly read-only preflight for migrating a vault from a built-in preset to its own preset.
 * Never mutates files on disk.
 */
export async function preflightPresetMigration(
  options: PresetMigrationOptions = {},
): Promise<PresetMigrationPreflight> {
  const rawWorkspace = await settingsRepository.readVaultRaw(WORKSPACE_FILE)
  if (rawWorkspace === null) {
    return { status: "not_needed", reason: "missing_workspace" }
  }

  const parsed = parseJsonObject(rawWorkspace)
  if (!parsed) {
    return { status: "blocked", reason: "invalid_workspace_json" }
  }

  const customPresets = Array.isArray(parsed.customPresets)
    ? (parsed.customPresets as Preset[])
    : []
  const rawLayout = isPlainRecord(parsed.layout) ? parsed.layout : null
  const rawProfile = isPlainRecord(parsed.profile) ? parsed.profile : null
  const savedActiveId =
    (typeof rawLayout?.activePresetId === "string" ? rawLayout.activePresetId : null) ??
    options.fallbackLayout?.activePresetId ??
    (rawProfile?.id === "minimal" ? "minimal" : "standard")

  const hasMigratedVersion =
    typeof parsed.presetMigrationVersion === "number" &&
    parsed.presetMigrationVersion >= PRESET_MIGRATION_VERSION
  const runsOwnPreset =
    !BUILTIN_IDS.has(savedActiveId) && customPresets.some((preset) => preset.id === savedActiveId)

  const outcome = parseOutcome(await settingsRepository.readVaultRaw(PRESET_MIGRATION_OUTCOME_FILE))
  if (outcome?.status === "completed" && hasMigratedVersion && runsOwnPreset) {
    return { status: "already_completed", migratedPresetId: savedActiveId }
  }

  // Crash recovery: workspace.json was already migrated before the completed outcome could be written.
  if (
    outcome?.status === "in_progress" &&
    hasMigratedVersion &&
    runsOwnPreset &&
    outcome.migratedPresetId === savedActiveId
  ) {
    return {
      status: "needs_finalize",
      migratedPresetId: savedActiveId,
      outcome,
    }
  }

  if (runsOwnPreset) {
    if (hasMigratedVersion) {
      return { status: "already_completed", migratedPresetId: savedActiveId }
    }
    if (!options.adoptUnmarkedOwnPreset) {
      return { status: "not_needed", reason: "already_own_preset", activePresetId: savedActiveId }
    }
  }

  // If a previous interrupted attempt already captured the original backup, keep that original
  // backup intact and never overwrite it.
  const existingBackup = await settingsRepository.readVaultRaw(PRESET_MIGRATION_BACKUP_FILE)

  const existingPreset = customPresets.find((preset) => preset.id === savedActiveId)
  const effectiveModules =
    runsOwnPreset &&
    !Array.isArray(parsed.enabledModules) &&
    !Array.isArray(rawLayout?.activeModules)
      ? [...new Set((existingPreset?.activeModules ?? []).map(toCanonicalModuleId))]
      : resolveEffectiveModules(parsed, savedActiveId)
  const fallbackPreset = getPreset(savedActiveId)
  const preservedButtons = Array.isArray(rawLayout?.buttons)
    ? (rawLayout.buttons as ActivityButton[])
    : Array.isArray(options.fallbackLayout?.buttons)
      ? options.fallbackLayout.buttons
      : null
  const preservedActiveBySide: Record<Side, PanelId | null> = isSideRecord(rawLayout?.activeBySide)
    ? { left: rawLayout.activeBySide.left ?? null, right: rawLayout.activeBySide.right ?? null }
    : isSideRecord(options.fallbackLayout?.activeBySide)
      ? {
          left: options.fallbackLayout.activeBySide.left ?? null,
          right: options.fallbackLayout.activeBySide.right ?? null,
        }
      : { ...fallbackPreset.activeBySide }

  const now = options.now ?? Date.now()
  const own = ensureOwnPreset(savedActiveId, customPresets, effectiveModules, now, {
    layout: preservedButtons ?? [],
    activeBySide: preservedActiveBySide,
  })
  const target = own ?? { activeId: savedActiveId, presets: customPresets, created: false }

  const isMinimal =
    savedActiveId === "minimal" || savedActiveId === "simple" || rawProfile?.id === "minimal"
  const nextProfileId: ProfileId =
    rawProfile?.id === "minimal" || rawProfile?.id === "standard" || rawProfile?.id === "custom"
      ? rawProfile.id
      : isMinimal
        ? "minimal"
        : "standard"
  const nextCatalogRevision =
    typeof rawProfile?.catalogRevision === "string" &&
    rawProfile.catalogRevision >= STANDARD_CATALOG_REVISION
      ? rawProfile.catalogRevision
      : STANDARD_CATALOG_REVISION

  const nextWorkspace: Record<string, unknown> = {
    ...parsed,
    schemaVersion: typeof parsed.schemaVersion === "number" ? parsed.schemaVersion : 1,
    presetMigrationVersion: PRESET_MIGRATION_VERSION,
    customPresets: target.presets,
    enabledModules: effectiveModules,
    profile: {
      ...(rawProfile ?? {}),
      id: nextProfileId,
      catalogRevision: nextCatalogRevision,
    },
    layout: {
      ...(rawLayout ?? {}),
      activePresetId: target.activeId,
      activeModules: effectiveModules,
      buttons: preservedButtons,
      activeBySide: preservedActiveBySide,
    },
  }

  return {
    status: "ready",
    previousActivePresetId: savedActiveId,
    migratedPresetId: target.activeId,
    createdPreset: target.created,
    rawWorkspace,
    hasExistingBackup: existingBackup !== null,
    nextWorkspaceJson: JSON.stringify(nextWorkspace, null, 2),
    modules: effectiveModules,
    preservedButtons,
    preservedActiveBySide,
  }
}

/**
 * Restore the pre-migration `workspace.json` verbatim from `.amby/migrations/preset-own-v1/backup.json`
 * and record the rolled-back outcome. Safe to call repeatedly (idempotent).
 */
export async function rollbackPresetMigration(
  generation: number | null = null,
  errorCode?: string,
): Promise<{ ok: boolean; errorCode?: string }> {
  try {
    const backupRaw = await settingsRepository.readVaultRaw(PRESET_MIGRATION_BACKUP_FILE)
    if (backupRaw === null || !parseJsonObject(backupRaw)) {
      logger.warn("preset_migration.rollback_failed", { reason: "backup_missing_or_invalid" })
      return { ok: false, errorCode: "backup_missing_or_invalid" }
    }

    await settingsRepository.writeVaultRaw(WORKSPACE_FILE, backupRaw, generation)

    const previousOutcome = parseOutcome(
      await settingsRepository.readVaultRaw(PRESET_MIGRATION_OUTCOME_FILE),
    )
    const rolledBackRecord: PresetMigrationOutcomeRecord = {
      version: PRESET_MIGRATION_VERSION,
      migrationId: PRESET_MIGRATION_ID,
      status: "rolled_back",
      previousActivePresetId: previousOutcome?.previousActivePresetId ?? null,
      migratedPresetId: previousOutcome?.migratedPresetId ?? null,
      createdPreset: previousOutcome?.createdPreset ?? false,
      backupFile: PRESET_MIGRATION_BACKUP_FILE,
      startedAt: previousOutcome?.startedAt ?? new Date().toISOString(),
      rolledBackAt: new Date().toISOString(),
      ...(errorCode ? { errorCode } : {}),
    }
    try {
      await settingsRepository.writeVaultRaw(
        PRESET_MIGRATION_OUTCOME_FILE,
        JSON.stringify(rolledBackRecord, null, 2),
        generation,
      )
    } catch (outcomeErr) {
      // workspace.json has already been restored to its original bytes; log outcome write failure.
      logger.warn("preset_migration.rollback_failed", {
        stage: "outcome",
        errorType: errorType(outcomeErr),
      })
    }

    logger.info("preset_migration.rolled_back", { errorCode: errorCode ?? "manual" })
    return { ok: true }
  } catch (err) {
    logger.error("preset_migration.rollback_failed", { errorType: errorType(err) })
    return { ok: false, errorCode: "rollback_write_failed" }
  }
}

/**
 * Automatically migrates an existing vault that uses a built-in preset to its own preset ("My preset")
 * with the same modules and layout. Follows persistent migration guarantees: versioned marker,
 * read-only preflight, mandatory backup before mutation, completion detection, outcome record,
 * automatic rollback on failure, and idempotence.
 */
export async function migrateWorkspacePresetOnOpen(
  options: PresetMigrationOptions = {},
): Promise<PresetMigrationResult> {
  const generation = options.generation ?? null
  const preflight = await preflightPresetMigration(options)

  if (preflight.status === "already_completed" || preflight.status === "not_needed") {
    return preflight
  }

  if (preflight.status === "blocked") {
    logger.warn("preset_migration.blocked", { reason: preflight.reason })
    return preflight
  }

  if (preflight.status === "needs_finalize") {
    const completed: PresetMigrationOutcomeRecord = {
      ...preflight.outcome,
      status: "completed",
      completedAt: new Date(options.now ?? Date.now()).toISOString(),
    }
    try {
      await settingsRepository.writeVaultRaw(
        PRESET_MIGRATION_OUTCOME_FILE,
        JSON.stringify(completed, null, 2),
        generation,
      )
      logger.info("preset_migration.completed", {
        migratedPresetId: preflight.migratedPresetId,
        recovered: true,
      })
      return {
        status: "completed",
        migratedPresetId: preflight.migratedPresetId,
        createdPreset: preflight.outcome.createdPreset,
      }
    } catch (err) {
      logger.error("preset_migration.failed", {
        stage: "finalize",
        errorType: errorType(err),
      })
      const rolled = await rollbackPresetMigration(generation, "finalize_failed")
      return { status: "rolled_back", errorCode: "finalize_failed", rolledBack: rolled.ok }
    }
  }

  const startedAt = new Date(options.now ?? Date.now()).toISOString()

  // 1. Mandatory backup of the previous workspace.json before any mutation.
  if (!preflight.hasExistingBackup) {
    try {
      await settingsRepository.writeVaultRaw(
        PRESET_MIGRATION_BACKUP_FILE,
        preflight.rawWorkspace,
        generation,
      )
    } catch (err) {
      logger.error("preset_migration.backup_failed", { errorType: errorType(err) })
      return { status: "failed", errorCode: "backup_failed", rolledBack: false }
    }
  }

  // 2. Record in-progress journal before mutating workspace.json.
  const inProgress: PresetMigrationOutcomeRecord = {
    version: PRESET_MIGRATION_VERSION,
    migrationId: PRESET_MIGRATION_ID,
    status: "in_progress",
    previousActivePresetId: preflight.previousActivePresetId,
    migratedPresetId: preflight.migratedPresetId,
    createdPreset: preflight.createdPreset,
    backupFile: PRESET_MIGRATION_BACKUP_FILE,
    startedAt,
  }
  try {
    await settingsRepository.writeVaultRaw(
      PRESET_MIGRATION_OUTCOME_FILE,
      JSON.stringify(inProgress, null, 2),
      generation,
    )
  } catch (err) {
    logger.error("preset_migration.failed", {
      stage: "in_progress_outcome",
      errorType: errorType(err),
    })
    return { status: "failed", errorCode: "outcome_write_failed", rolledBack: false }
  }

  // 3. Publish migrated workspace.json atomically.
  try {
    await settingsRepository.writeVaultRaw(WORKSPACE_FILE, preflight.nextWorkspaceJson, generation)
  } catch (err) {
    logger.error("preset_migration.failed", {
      stage: "workspace_write",
      errorType: errorType(err),
    })
    const rolled = await rollbackPresetMigration(generation, "workspace_write_failed")
    return { status: "rolled_back", errorCode: "workspace_write_failed", rolledBack: rolled.ok }
  }

  // 4. Record completed outcome.
  const completed: PresetMigrationOutcomeRecord = {
    ...inProgress,
    status: "completed",
    completedAt: new Date(options.now ?? Date.now()).toISOString(),
  }
  try {
    await settingsRepository.writeVaultRaw(
      PRESET_MIGRATION_OUTCOME_FILE,
      JSON.stringify(completed, null, 2),
      generation,
    )
  } catch (err) {
    logger.error("preset_migration.failed", {
      stage: "completed_outcome",
      errorType: errorType(err),
    })
    const rolled = await rollbackPresetMigration(generation, "completed_outcome_failed")
    return { status: "rolled_back", errorCode: "completed_outcome_failed", rolledBack: rolled.ok }
  }

  logger.info("preset_migration.completed", {
    migratedPresetId: preflight.migratedPresetId,
    createdPreset: preflight.createdPreset,
  })
  return {
    status: "completed",
    migratedPresetId: preflight.migratedPresetId,
    createdPreset: preflight.createdPreset,
  }
}
