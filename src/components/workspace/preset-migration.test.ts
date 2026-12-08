import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import "@/lib/i18n"
import { settingsRepository } from "@/lib/storage"
import { STANDARD_MODULES } from "@/lib/modules"
import {
  migrateWorkspacePresetOnOpen,
  preflightPresetMigration,
  PRESET_MIGRATION_BACKUP_FILE,
  PRESET_MIGRATION_ID,
  PRESET_MIGRATION_OUTCOME_FILE,
  PRESET_MIGRATION_VERSION,
  rollbackPresetMigration,
} from "./preset-migration"

const vaultFiles = new Map<string, string>()

beforeEach(() => {
  vaultFiles.clear()
  vi.spyOn(settingsRepository, "readVaultRaw").mockImplementation(
    async (rel) => vaultFiles.get(rel) ?? null,
  )
  vi.spyOn(settingsRepository, "writeVaultRaw").mockImplementation(async (rel, contents) => {
    vaultFiles.set(rel, contents)
  })
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe("preset migration (built-in -> own preset)", () => {
  it("preflight is strictly read-only and plans migration with preserved modules, layout and unknown keys", async () => {
    const original = JSON.stringify(
      {
        schemaVersion: 1,
        theme: "catppuccin",
        customPresets: [],
        layout: {
          activePresetId: "standard",
          activeModules: ["amby.tags", "amby.links"],
          buttons: [
            { defId: "files", side: "left", order: 0 },
            { defId: "tags", side: "right", order: 0, hidden: false },
          ],
          activeBySide: { left: "files", right: "tags" },
        },
        profile: { id: "standard", catalogRevision: "2026-11-21" },
        enabledModules: ["amby.tags", "amby.links"],
        unknownField: { keep: 42 },
      },
      null,
      2,
    )
    vaultFiles.set("workspace.json", original)

    const preflight = await preflightPresetMigration({ now: 1000 })
    expect(preflight.status).toBe("ready")
    // Read-only: no backup or outcome written yet.
    expect(vaultFiles.has(PRESET_MIGRATION_BACKUP_FILE)).toBe(false)
    expect(vaultFiles.has(PRESET_MIGRATION_OUTCOME_FILE)).toBe(false)
    expect(vaultFiles.get("workspace.json")).toBe(original)
  })

  it("migrates a built-in vault to its own preset preserving modules, layout and unknown keys, with backup and outcome, and is idempotent", async () => {
    const customButtons = [
      { defId: "files", side: "left" as const, order: 0 },
      { defId: "tags", side: "right" as const, order: 0 },
    ]
    const original = JSON.stringify(
      {
        schemaVersion: 1,
        theme: "dark",
        customPresets: [],
        layout: {
          activePresetId: "standard",
          activeModules: ["amby.tags", "amby.links"],
          buttons: customButtons,
          activeBySide: { left: "files", right: "tags" },
        },
        profile: { id: "standard", catalogRevision: "2026-11-21" },
        enabledModules: ["amby.tags", "amby.links"],
        futureSetting: "preserve-me",
      },
      null,
      2,
    )
    vaultFiles.set("workspace.json", original)

    const first = await migrateWorkspacePresetOnOpen({ now: 1700000000000 })
    expect(first).toEqual({
      status: "completed",
      migratedPresetId: "custom-1700000000000",
      createdPreset: true,
    })

    // Exact pre-migration workspace.json backed up under .amby/migrations/preset-own-v1/backup.json.
    expect(vaultFiles.get(PRESET_MIGRATION_BACKUP_FILE)).toBe(original)

    // Outcome recorded with versioned marker.
    const outcome = JSON.parse(vaultFiles.get(PRESET_MIGRATION_OUTCOME_FILE)!)
    expect(outcome).toMatchObject({
      version: PRESET_MIGRATION_VERSION,
      migrationId: PRESET_MIGRATION_ID,
      status: "completed",
      previousActivePresetId: "standard",
      migratedPresetId: "custom-1700000000000",
      createdPreset: true,
      backupFile: PRESET_MIGRATION_BACKUP_FILE,
    })

    // Migrated workspace.json keeps modules, layout, and unknown fields intact.
    const migrated = JSON.parse(vaultFiles.get("workspace.json")!)
    expect(migrated.presetMigrationVersion).toBe(1)
    expect(migrated.futureSetting).toBe("preserve-me")
    expect(migrated.enabledModules).toEqual(["amby.tags", "amby.links"])
    expect(migrated.layout.activePresetId).toBe("custom-1700000000000")
    expect(migrated.layout.buttons).toEqual(customButtons)
    expect(migrated.layout.activeBySide).toEqual({ left: "files", right: "tags" })
    expect(migrated.customPresets).toHaveLength(1)
    expect(migrated.customPresets[0]).toMatchObject({
      id: "custom-1700000000000",
      builtin: false,
      activeModules: ["tags", "links"],
      layout: customButtons,
      activeBySide: { left: "files", right: "tags" },
    })

    // Second open is strictly idempotent: zero writes.
    const writeSpy = vi.mocked(settingsRepository.writeVaultRaw)
    writeSpy.mockClear()
    const second = await migrateWorkspacePresetOnOpen({ now: 1700000005000 })
    expect(second).toEqual({
      status: "already_completed",
      migratedPresetId: "custom-1700000000000",
    })
    expect(writeSpy).not.toHaveBeenCalled()
  })

  it("migrates a legacy minimal vault without enabledModules to an empty-module own preset", async () => {
    vaultFiles.set(
      "workspace.json",
      JSON.stringify({ schemaVersion: 1, layout: { activePresetId: "minimal" } }),
    )
    const result = await migrateWorkspacePresetOnOpen({ now: 55 })
    expect(result).toEqual({
      status: "completed",
      migratedPresetId: "custom-55",
      createdPreset: true,
    })
    const migrated = JSON.parse(vaultFiles.get("workspace.json")!)
    expect(migrated.enabledModules).toEqual([])
    expect(migrated.customPresets[0].activeModules).toEqual([])
    expect(migrated.profile).toMatchObject({ id: "minimal", catalogRevision: "2026-11-21" })
  })

  it("aborts without modifying workspace.json when backup creation fails", async () => {
    const original = JSON.stringify({
      schemaVersion: 1,
      layout: { activePresetId: "standard" },
      enabledModules: STANDARD_MODULES,
    })
    vaultFiles.set("workspace.json", original)

    vi.mocked(settingsRepository.writeVaultRaw).mockImplementation(async (rel, contents) => {
      if (rel === PRESET_MIGRATION_BACKUP_FILE) throw new Error("disk full")
      vaultFiles.set(rel, contents)
    })

    const result = await migrateWorkspacePresetOnOpen({ now: 77 })
    expect(result).toEqual({ status: "failed", errorCode: "backup_failed", rolledBack: false })
    expect(vaultFiles.get("workspace.json")).toBe(original)
    expect(vaultFiles.has(PRESET_MIGRATION_OUTCOME_FILE)).toBe(false)
  })

  it("rolls back workspace.json to exact backup bytes when writing the completed outcome fails", async () => {
    const original =
      "\uFEFF" +
      JSON.stringify({
        schemaVersion: 1,
        layout: { activePresetId: "standard" },
        enabledModules: ["amby.tags"],
      })
    vaultFiles.set("workspace.json", original)

    let outcomeWrites = 0
    vi.mocked(settingsRepository.writeVaultRaw).mockImplementation(async (rel, contents) => {
      if (rel === PRESET_MIGRATION_OUTCOME_FILE) {
        outcomeWrites += 1
        // 1st write is in_progress (succeeds), 2nd write is completed (fails), 3rd is rolled_back (succeeds).
        if (outcomeWrites === 2) throw new Error("io failure")
      }
      vaultFiles.set(rel, contents)
    })

    const result = await migrateWorkspacePresetOnOpen({ now: 88 })
    expect(result).toEqual({
      status: "rolled_back",
      errorCode: "completed_outcome_failed",
      rolledBack: true,
    })
    // Exact original bytes including BOM restored!
    expect(vaultFiles.get("workspace.json")).toBe(original)
    const outcome = JSON.parse(vaultFiles.get(PRESET_MIGRATION_OUTCOME_FILE)!)
    expect(outcome.status).toBe("rolled_back")
    expect(outcome.errorCode).toBe("completed_outcome_failed")
  })

  it("supports explicit rollback after a completed migration", async () => {
    const original = JSON.stringify({
      schemaVersion: 1,
      layout: { activePresetId: "simple" },
      customPresets: [],
    })
    vaultFiles.set("workspace.json", original)

    const migrated = await migrateWorkspacePresetOnOpen({ now: 99 })
    expect(migrated.status).toBe("completed")
    expect(vaultFiles.get("workspace.json")).not.toBe(original)

    const rolled = await rollbackPresetMigration()
    expect(rolled).toEqual({ ok: true })
    expect(vaultFiles.get("workspace.json")).toBe(original)
    expect(JSON.parse(vaultFiles.get(PRESET_MIGRATION_OUTCOME_FILE)!).status).toBe("rolled_back")
  })

  it("finalizes an interrupted in_progress migration when workspace.json already has the migrated preset", async () => {
    vaultFiles.set(
      "workspace.json",
      JSON.stringify({
        schemaVersion: 1,
        presetMigrationVersion: 1,
        customPresets: [
          { id: "custom-123", label: "My preset", activeModules: ["tags"], layout: [] },
        ],
        layout: { activePresetId: "custom-123" },
        enabledModules: ["amby.tags"],
      }),
    )
    vaultFiles.set(
      PRESET_MIGRATION_OUTCOME_FILE,
      JSON.stringify({
        version: 1,
        migrationId: PRESET_MIGRATION_ID,
        status: "in_progress",
        previousActivePresetId: "standard",
        migratedPresetId: "custom-123",
        createdPreset: true,
        backupFile: PRESET_MIGRATION_BACKUP_FILE,
        startedAt: "2026-12-05T00:00:00.000Z",
      }),
    )

    const result = await migrateWorkspacePresetOnOpen({ now: 456 })
    expect(result).toEqual({
      status: "completed",
      migratedPresetId: "custom-123",
      createdPreset: true,
    })
    expect(JSON.parse(vaultFiles.get(PRESET_MIGRATION_OUTCOME_FILE)!).status).toBe("completed")
  })

  it("blocks without writing when workspace.json is corrupt", async () => {
    vaultFiles.set("workspace.json", "{not valid json")
    const result = await migrateWorkspacePresetOnOpen()
    expect(result).toEqual({ status: "blocked", reason: "invalid_workspace_json" })
    expect(vaultFiles.get("workspace.json")).toBe("{not valid json")
  })

  it("leaves a vault already running its own preset untouched", async () => {
    const original = JSON.stringify({
      schemaVersion: 1,
      customPresets: [{ id: "custom-1", label: "Mine", activeModules: ["tags"], layout: [] }],
      layout: { activePresetId: "custom-1" },
      enabledModules: ["amby.tags"],
    })
    vaultFiles.set("workspace.json", original)

    const writeSpy = vi.mocked(settingsRepository.writeVaultRaw)
    const result = await migrateWorkspacePresetOnOpen()
    expect(result).toEqual({
      status: "not_needed",
      reason: "already_own_preset",
      activePresetId: "custom-1",
    })
    expect(writeSpy).not.toHaveBeenCalled()
  })

  it("backs up and marks an unversioned own preset when the leased CLI requests it", async () => {
    const original = JSON.stringify({
      customPresets: [{ id: "custom-1", label: "Mine", activeModules: ["tags"], layout: [] }],
      layout: { activePresetId: "custom-1" },
      enabledModules: ["amby.tags"],
      extra: { preserve: true },
    })
    vaultFiles.set("workspace.json", original)
    expect(await migrateWorkspacePresetOnOpen({ adoptUnmarkedOwnPreset: true })).toEqual({
      status: "completed",
      createdPreset: false,
      migratedPresetId: "custom-1",
    })
    expect(vaultFiles.get(PRESET_MIGRATION_BACKUP_FILE)).toBe(original)
    expect(JSON.parse(vaultFiles.get("workspace.json")!)).toMatchObject({
      presetMigrationVersion: PRESET_MIGRATION_VERSION,
      layout: { activePresetId: "custom-1", activeModules: ["amby.tags"] },
      extra: { preserve: true },
    })
  })
})
