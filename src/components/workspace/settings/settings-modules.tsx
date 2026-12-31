"use client"

import { IconButton } from "@/components/ui/icon-button"
import * as React from "react"
import { errorType, logger } from "@/lib/logger"
import { useTranslation } from "react-i18next"
import { Pencil, Plus, RotateCcw, Trash2 } from "lucide-react"
import { Switch } from "@/components/ui/switch"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/primitives"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { reportOperationError } from "@/lib/operation-errors"
import {
  PRESET_MIGRATION_VERSION,
  toCanonicalModuleId,
  toShortModuleId,
  type ProfileId,
} from "@/lib/modules"
import {
  loadSettings,
  loadWorkspaceConfig,
  readExistingWorkspaceConfig,
  saveSettingsPatch,
  saveWorkspaceConfigPatch,
  updateModuleSettings,
  type AiSettings,
} from "../app-config"
import { ConnectionsManager } from "../ai/connections-manager"
import { projectAiConnections, type AiConnectionsSettings } from "../ai/connections"
import { isModuleAvailable, isModuleSupported, MODULE_REGISTRY, type ModuleDef } from "../modules"
import { onWorkspaceConfigChanged } from "../workspace-config-events"
import { useOverlaysStore } from "../use-overlays-store"
import { useSettingsStore } from "../use-settings-store"
import { DailyModuleSettings, TemplatesModuleSettings } from "../note-modules/note-modules-settings"
import { BrowserModuleSettings } from "../web-tab/web-tab-settings"
import { Row } from "./settings-common"
import { AmbySelect } from "@/components/ui/amby-select"
import type { Preset } from "../presets"
import { createOwnPreset, ensureOwnPreset, findStarter, STARTER_PRESETS } from "../starter-presets"
import { loadGlobalModulesRegistry } from "@/lib/modules/global-registry"
import { getReadyInstalledModuleIds } from "@/lib/modules/plugin-state"
import { useModuleInstallFlow } from "./use-module-install-flow"
import { NoticeLine } from "../notices/notice-line"
import { isEnterKey } from "@/lib/keyboard"

import {
  ModuleSettingsIcon,
  ModuleMessage,
  ModuleSettingsLayout,
  ModuleSettingsList,
} from "./module-settings-layout"

const BUILTIN_MODULES = MODULE_REGISTRY.filter((module) => !module.plugin)
const MODULE_SETTINGS_ENTRIES = BUILTIN_MODULES.filter((module) => module.id !== "graph")

function HistorySettings() {
  const { t, i18n } = useTranslation()
  const [maxCopies, setMaxCopies] = React.useState(20)
  const [maxAgeDays, setMaxAgeDays] = React.useState(30)
  const [autoPrune, setAutoPrune] = React.useState(false)
  const [enabled, setEnabled] = React.useState(true)
  const [isPruning, setIsPruning] = React.useState(false)
  const [notice, setNotice] = React.useState("")

  React.useEffect(() => {
    let mounted = true
    loadWorkspaceConfig()
      .then((cfg) => {
        if (!mounted) return
        const historySettings = (cfg?.moduleSettings?.history as Record<string, unknown>) ?? {}
        if (typeof historySettings.maxCopies === "number") {
          setMaxCopies(historySettings.maxCopies)
        } else {
          const lsCopies = Number(localStorage.getItem("amby:history-max-copies"))
          if (lsCopies) setMaxCopies(lsCopies)
        }
        if (typeof historySettings.maxAgeDays === "number") {
          setMaxAgeDays(historySettings.maxAgeDays)
        }
        if (typeof historySettings.autoPrune === "boolean") {
          setAutoPrune(historySettings.autoPrune)
        }
        if (typeof historySettings.enabled === "boolean") {
          setEnabled(historySettings.enabled)
        } else {
          setEnabled(localStorage.getItem("amby:history-disabled") !== "true")
        }
      })
      // The settings could not be read: the fields keep their defaults and the settings file is not
      // touched.
      .catch(() => {})
    return () => {
      mounted = false
    }
  }, [])

  const persistSettings = async (next: {
    enabled?: boolean
    maxCopies?: number
    maxAgeDays?: number
    autoPrune?: boolean
  }) => {
    try {
      await updateModuleSettings("history", (current) => ({
        ...(current as Record<string, unknown> | undefined),
        enabled: next.enabled ?? enabled,
        maxCopies: next.maxCopies ?? maxCopies,
        maxAgeDays: next.maxAgeDays ?? maxAgeDays,
        autoPrune: next.autoPrune ?? autoPrune,
      }))
    } catch (err) {
      console.error("Failed to save history settings to workspace.json:", err)
    }
  }

  const handlePruneNow = async () => {
    setIsPruning(true)
    setNotice("")
    try {
      const { cleanupHistory } = await import("@/lib/storage")
      const { formatHistorySize } = await import("../history/history-model")
      const res = await cleanupHistory({
        maxSnapshotsPerNote: maxCopies,
        maxAgeDays: maxAgeDays === 0 ? null : maxAgeDays,
      })
      if (res.removedCount > 0) {
        setNotice(
          t("settings.history.prunedNotice", {
            count: res.removedCount,
            size: formatHistorySize(res.freedBytes, i18n.language),
          }),
        )
      } else {
        setNotice(t("settings.history.nothingToPrune"))
      }
    } catch (err) {
      // The text of the failure is ours; what the storage said goes to the debug log with its code.
      setNotice(reportOperationError(err))
    } finally {
      setIsPruning(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="divide-y divide-line rounded-lg border border-line">
        <Row label={t("settings.history.enabled")}>
          <Switch
            checked={enabled}
            onCheckedChange={(value) => {
              setEnabled(value)
              localStorage.setItem("amby:history-disabled", String(!value))
              void persistSettings({ enabled: value })
              window.dispatchEvent(new Event("amby:history-setting-change"))
            }}
          />
        </Row>
        <Row label={t("settings.history.autoPrune")} help={t("settings.history.autoPruneHint")}>
          <Switch
            checked={autoPrune}
            disabled={!enabled}
            onCheckedChange={(value) => {
              setAutoPrune(value)
              void persistSettings({ autoPrune: value })
            }}
          />
        </Row>
        <Row label={t("settings.history.maxCopies")} help={t("settings.history.maxCopiesHint")}>
          <input
            type="number"
            min={0}
            max={1000}
            value={maxCopies}
            disabled={!enabled}
            onChange={(e) => {
              const value = Math.max(0, Number(e.target.value) || 0)
              setMaxCopies(value)
              localStorage.setItem("amby:history-max-copies", String(value))
              void persistSettings({ maxCopies: value })
            }}
            className="amby-plain-number h-8 w-24 rounded-md border border-line bg-surface-raised px-2 text-right text-ui"
          />
        </Row>
        <Row label={t("settings.history.maxAgeDays")} help={t("settings.history.maxAgeDaysHint")}>
          <input
            type="number"
            min={0}
            max={3650}
            value={maxAgeDays}
            disabled={!enabled}
            onChange={(e) => {
              const value = Math.max(0, Number(e.target.value) || 0)
              setMaxAgeDays(value)
              void persistSettings({ maxAgeDays: value })
            }}
            className="amby-plain-number h-8 w-24 rounded-md border border-line bg-surface-raised px-2 text-right text-ui"
          />
        </Row>
        <Row label={t("settings.history.clear")}>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={!enabled || isPruning}
              onClick={() => void handlePruneNow()}
            >
              {t("settings.history.pruneAction")}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => window.dispatchEvent(new Event("amby:history-clear-all"))}
            >
              {t("settings.history.clearAction")}
            </Button>
          </div>
        </Row>
      </div>
      {notice ? (
        <div className="rounded-md bg-surface-sunken/50 px-3 py-2 text-xs/[inherit] text-fg-muted">
          {notice}
        </div>
      ) : null}
    </div>
  )
}

function FavoritesSettings() {
  const { t } = useTranslation()
  const inTree = useSettingsStore((s) => s.prefs.favoritesInTree)
  const panel = useSettingsStore((s) => s.prefs.favoritesPanel)
  const setPrefs = useSettingsStore((s) => s.setPrefs)
  return (
    <div className="divide-y divide-line rounded-lg border border-line">
      <Row label={t("favoritesPlacement.inTree")}>
        <Switch
          checked={inTree}
          onCheckedChange={(value) => void setPrefs({ favoritesInTree: value })}
        />
      </Row>
      <Row label={t("favoritesPlacement.panel")}>
        <Switch
          checked={panel}
          onCheckedChange={(value) => void setPrefs({ favoritesPanel: value })}
        />
      </Row>
    </div>
  )
}

function AiTab() {
  const { t } = useTranslation()
  const [loadError, setLoadError] = React.useState(false)
  const [ai, setAi] = React.useState<AiSettings | null>(null)

  React.useEffect(() => {
    void loadSettings()
      .then((s) => setAi(s.ai))
      .catch(() => setLoadError(true))
  }, [])

  const commitConnections = async (
    next: AiConnectionsSettings,
    expected: AiConnectionsSettings,
  ) => {
    const projected = projectAiConnections(next)
    await saveSettingsPatch({ ai: projected }, { expectedAi: expected })
    setAi(projected)
  }

  return (
    <div className="flex min-h-[240px] flex-col">
      {loadError && <p role="alert">{t("aiConnections.loadError")}</p>}
      {ai?.connectionSettings ? (
        <ConnectionsManager
          settings={ai.connectionSettings}
          onCommit={commitConnections}
          onConflict={async () => {
            const saved = (await loadSettings()).ai
            setAi(saved)
            return saved.connectionSettings ?? null
          }}
        />
      ) : null}
    </div>
  )
}

export interface ModulesTabProps {
  /** Only the built-in switches (the phone). */
  compact?: boolean
  activeModules: string[]
  onModuleEnabledChange: (id: string, enabled: boolean) => void
  /** Called once a chosen or edited preset is saved, so the app runs the same one. */
  onPresetChange?: (id: string) => void
  selectedId: string
  onSelectedChange: (id: string) => void
}

/** A preset without module ids the app no longer knows (e.g. removed or renamed modules). */
function dropUnknownPresetModules(preset: Preset): Preset {
  const known = preset.activeModules.filter((id) =>
    MODULE_REGISTRY.some((module) => module.id === toShortModuleId(id)),
  )
  return known.length === preset.activeModules.length ? preset : { ...preset, activeModules: known }
}

/**
 * Built-in modules of a preset that a person can see and switch in the catalogue: available,
 * without the Graph switch that lives under Links.
 */
function countCataloguePresetModules(
  ids: string[],
  experimental: Parameters<typeof isModuleAvailable>[1],
): number {
  const shown = new Set(
    ids
      .filter((id) => isModuleAvailable(id, experimental) && isModuleSupported(id))
      .map(toShortModuleId)
      .filter((id) => MODULE_SETTINGS_ENTRIES.some((module) => module.id === id)),
  )
  return shown.size
}

export function ModulesTab({
  activeModules,
  onModuleEnabledChange,
  onPresetChange,
  selectedId,
  onSelectedChange,
  compact = false,
}: ModulesTabProps) {
  const { t } = useTranslation()
  const experimental = useSettingsStore((state) => state.experimental)
  const selected =
    BUILTIN_MODULES.find(
      (module) =>
        module.id === (selectedId === "graph" ? "links" : selectedId) &&
        isModuleSupported(module.id),
    ) ?? BUILTIN_MODULES[0]
  const graphModule = MODULE_REGISTRY.find((module) => module.id === "graph")

  const [activePresetId, setActivePresetId] = React.useState<string>("")
  const [customPresets, setCustomPresets] = React.useState<Preset[]>([])
  const [installedModuleIds, setInstalledModuleIds] = React.useState<Set<string>>(new Set())
  const [isRegistryLoaded, setIsRegistryLoaded] = React.useState(false)

  const [createPresetModalOpen, setCreatePresetModalOpen] = React.useState(false)
  const [newPresetName, setNewPresetName] = React.useState("")
  /** What a new preset starts from: the modules switched on now, or one of the starting sets. */
  const [newPresetBase, setNewPresetBase] = React.useState<string>("current")

  const [renameModalOpen, setRenameModalOpen] = React.useState(false)
  const [presetToRename, setPresetToRename] = React.useState<Preset | null>(null)
  const [renamePresetName, setRenamePresetName] = React.useState("")

  const [deleteModalOpen, setDeleteModalOpen] = React.useState(false)
  const [presetToDelete, setPresetToDelete] = React.useState<Preset | null>(null)

  // The saved configuration is loaded once, when the section opens; with no saved preset it is
  // guessed from the modules that are on at the moment the configuration arrives.
  const activeModulesRef = React.useRef(activeModules)
  React.useEffect(() => {
    activeModulesRef.current = activeModules
  }, [activeModules])
  const onPresetChangeRef = React.useRef(onPresetChange)
  React.useEffect(() => {
    onPresetChangeRef.current = onPresetChange
  }, [onPresetChange])

  React.useEffect(() => {
    let mounted = true
    loadWorkspaceConfig()
      .then((cfg) => {
        if (!mounted) return
        const presetsList =
          cfg?.customPresets && Array.isArray(cfg.customPresets) ? cfg.customPresets : []
        const tidy = presetsList.map(dropUnknownPresetModules)
        setCustomPresets(tidy)

        // A vault always runs a preset of the person's own (the main window migrates it on open;
        // this covers a file that still names a built-in when the section opens directly).
        const savedId = cfg?.layout?.activePresetId
        const own = ensureOwnPreset(savedId, tidy, activeModulesRef.current, undefined, {
          layout: cfg?.layout?.buttons ?? [],
          ...(cfg?.layout?.activeBySide ? { activeBySide: cfg.layout.activeBySide } : {}),
        })
        if (!own) {
          setActivePresetId(savedId as string)
          return
        }
        setCustomPresets(own.presets)
        setActivePresetId(own.activeId)
        void saveWorkspaceConfigPatch({
          presetMigrationVersion: PRESET_MIGRATION_VERSION,
          customPresets: own.presets,
          layout: { ...cfg.layout, activePresetId: own.activeId },
        })
        onPresetChangeRef.current?.(own.activeId)
      })
      // The settings could not be read: the lists keep their defaults and the settings file is not
      // touched.
      .catch(() => {})

    loadGlobalModulesRegistry()
      .then((reg) => {
        if (mounted) {
          setInstalledModuleIds(getReadyInstalledModuleIds(reg))
          setIsRegistryLoaded(true)
        }
      })
      // The registry could not be read: the list of installed modules stays as it was and the file
      // is not touched.
      .catch(() => {})

    const stopReload = onWorkspaceConfigChanged(async () => {
      const current = await readExistingWorkspaceConfig()
      if (!mounted || !current) return
      setCustomPresets(current.customPresets.map(dropUnknownPresetModules))
      if (current.layout.activePresetId) setActivePresetId(current.layout.activePresetId)
    })
    return () => {
      mounted = false
      stopReload()
    }
  }, [])

  // The reset dialog changes the running preset from outside this section: read it again, or the next
  // switch here would save the old one back.
  const resetOpen = useOverlaysStore((state) => state.presetResetOpen)
  const resetWasOpen = React.useRef(false)
  React.useEffect(() => {
    const closed = resetWasOpen.current && !resetOpen
    resetWasOpen.current = resetOpen
    if (!closed) return
    let mounted = true
    loadWorkspaceConfig()
      .then((cfg) => {
        if (mounted) setCustomPresets((cfg?.customPresets ?? []).map(dropUnknownPresetModules))
      })
      // The list read before stays on screen; opening the section again reads it anew.
      .catch((error: unknown) => {
        logger.warn("settings.presets_reread_failed", { errorType: errorType(error) })
      })
    return () => {
      mounted = false
    }
  }, [resetOpen])

  const applyPreset = async (presetId: string, list: Preset[] = customPresets) => {
    const custom = list.find((p) => p.id === presetId)
    if (!custom) return
    setActivePresetId(presetId)
    const shortCustom = custom.activeModules.map(toShortModuleId)
    const canonicalCustom = custom.activeModules.map(toCanonicalModuleId)

    await saveWorkspaceConfigPatch({
      presetMigrationVersion: PRESET_MIGRATION_VERSION,
      customPresets: list,
      profile: { id: "custom" as ProfileId },
      enabledModules: canonicalCustom,
      layout: {
        activePresetId: presetId,
        activeModules: canonicalCustom,
        buttons: null,
        activeBySide: null,
      },
    })
    for (const mod of MODULE_REGISTRY) {
      const shouldEnable = shortCustom.includes(toShortModuleId(mod.id))
      const isCurrentEnabled = activeModules.some(
        (m) => toShortModuleId(m) === toShortModuleId(mod.id),
      )
      if (isCurrentEnabled !== shouldEnable) {
        onModuleEnabledChange(toShortModuleId(mod.id), shouldEnable)
      }
    }
    onPresetChange?.(presetId)
  }

  const handleApplyActualToggle = async (modId: string, nextEnabled: boolean) => {
    const shortId = toShortModuleId(modId)
    const activePreset = customPresets.find((p) => p.id === activePresetId)
    const heldBackPlugins = (activePreset?.activeModules ?? [])
      .map(toShortModuleId)
      .filter(
        (id) =>
          Boolean(MODULE_REGISTRY.find((m) => m.id === id)?.plugin) &&
          !installedModuleIds.has(toCanonicalModuleId(id)) &&
          id !== shortId,
      )
    const nextModules = nextEnabled
      ? Array.from(new Set([...activeModules.map(toShortModuleId), ...heldBackPlugins, shortId]))
      : Array.from(
          new Set([
            ...activeModules.map(toShortModuleId).filter((id) => id !== shortId),
            ...heldBackPlugins,
          ]),
        )

    const updated = customPresets.map((p) =>
      p.id === activePresetId
        ? {
            ...p,
            activeModules: nextEnabled
              ? Array.from(new Set([...p.activeModules.map(toShortModuleId), shortId]))
              : p.activeModules.map(toShortModuleId).filter((id) => id !== shortId),
          }
        : p,
    )
    try {
      await saveWorkspaceConfigPatch({
        presetMigrationVersion: PRESET_MIGRATION_VERSION,
        customPresets: updated,
        enabledModules: nextModules.map(toCanonicalModuleId),
        layout: { activePresetId, activeModules: nextModules.map(toCanonicalModuleId) },
        moduleSwitch: { id: shortId, enabled: nextEnabled },
      })
    } catch {
      // The settings repository already reported the conflict or failed save.
      return
    }
    setCustomPresets(updated)
    onModuleEnabledChange(shortId, nextEnabled)
    onPresetChange?.(activePresetId)
  }

  const installFlow = useModuleInstallFlow({
    setInstalledModuleIds,
    applyPreset,
  })

  const handleSelectPreset = async (presetId: string, list: Preset[] = customPresets) => {
    let currentInstalled = installedModuleIds
    if (!isRegistryLoaded) {
      try {
        const reg = await loadGlobalModulesRegistry()
        currentInstalled = getReadyInstalledModuleIds(reg)
        setInstalledModuleIds(currentInstalled)
        setIsRegistryLoaded(true)
      } catch {
        // fallback to current state
      }
    }

    let targetCanonicalIds: string[] = []
    let presetLabel = ""

    const custom = list.find((p) => p.id === presetId)
    if (custom) {
      targetCanonicalIds = custom.activeModules.map(toCanonicalModuleId)
      presetLabel = custom.label || custom.id
    }

    // Built-in modules are always installed; only plugins named by a preset can need installation.
    const missingDefs = targetCanonicalIds
      .filter((id) => !currentInstalled.has(id))
      .map((id) => MODULE_REGISTRY.find((m) => toCanonicalModuleId(m.id) === id))
      .filter((m): m is ModuleDef => Boolean(m?.plugin))

    if (missingDefs.length > 0) {
      installFlow.askToInstallForPreset({ presetId, presetLabel, missingModules: missingDefs })
      return
    }

    await applyPreset(presetId, list)
  }

  const handleAttemptToggle = (mod: ModuleDef, nextEnabled: boolean) => {
    // Normal toggle: built-in modules are always installed and the change goes straight into the
    // running preset, which is always the person's own.
    void handleApplyActualToggle(mod.id, nextEnabled)
  }

  const handleCreateNewPreset = async () => {
    const trimmed = newPresetName.trim() || t("settings.modules.newPresetDefaultName")
    const base = newPresetBase === "current" ? activeModules : findStarter(newPresetBase).modules
    const newPreset = createOwnPreset(base, trimmed)
    const updated = [...customPresets, newPreset]
    setCustomPresets(updated)
    setCreatePresetModalOpen(false)
    setNewPresetName("")
    setNewPresetBase("current")
    await saveWorkspaceConfigPatch({ customPresets: updated })
    await handleSelectPreset(newPreset.id, updated)
  }

  const handleSaveRenamePreset = async () => {
    if (!presetToRename) return
    const trimmed = renamePresetName.trim() || presetToRename.label || ""
    const updated = customPresets.map((p) =>
      p.id === presetToRename.id ? { ...p, label: trimmed } : p,
    )
    setCustomPresets(updated)
    setRenameModalOpen(false)
    setPresetToRename(null)

    await saveWorkspaceConfigPatch({ customPresets: updated })
    onPresetChange?.(activePresetId)
  }

  const handleDeletePreset = async () => {
    if (!presetToDelete) return
    const updated = customPresets.filter((p) => p.id !== presetToDelete.id)
    if (updated.length === 0) {
      setDeleteModalOpen(false)
      setPresetToDelete(null)
      return
    }
    setCustomPresets(updated)
    setDeleteModalOpen(false)

    if (activePresetId === presetToDelete.id) {
      await applyPreset(updated[0].id, updated)
    } else {
      await saveWorkspaceConfigPatch({ customPresets: updated })
      onPresetChange?.(activePresetId)
    }

    setPresetToDelete(null)
  }

  // The phone lists the built-in modules as switches; presets are managed on the computer.
  if (compact) {
    const enabled = new Set(activeModules.map(toShortModuleId))
    return (
      <div className="amby-mobile-card">
        {BUILTIN_MODULES.filter((module) => isModuleSupported(module.id)).map((module) => (
          <Row
            key={module.id}
            label={t(module.labelKey)}
            help={t(`mobile.modules.${module.id}`, t(module.descriptionKey))}
          >
            <Switch
              aria-label={t(module.labelKey)}
              data-mobile-module={module.id}
              checked={enabled.has(toShortModuleId(module.id))}
              // The switch waits for the preset it is saved into.
              disabled={!activePresetId}
              onCheckedChange={(next) => handleAttemptToggle(module, next)}
            />
          </Row>
        ))}
      </div>
    )
  }

  if (!selected) return null

  const isSelectedEnabled = activeModules.some(
    (id) => toShortModuleId(id) === toShortModuleId(selected.id),
  )
  const activeCustomPreset = customPresets.find((preset) => preset.id === activePresetId) ?? null
  const missingPluginsForPreset = (preset: Preset): ModuleDef[] => {
    if (!isRegistryLoaded) return []
    return preset.activeModules
      .map(toCanonicalModuleId)
      .filter((id) => !installedModuleIds.has(id))
      .map((id) => MODULE_REGISTRY.find((m) => toCanonicalModuleId(m.id) === id))
      .filter((m): m is ModuleDef => Boolean(m?.plugin))
  }
  const activePresetMissingPlugins = activeCustomPreset
    ? missingPluginsForPreset(activeCustomPreset)
    : []

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ModuleSettingsLayout
        controls={
          <>
            <div className="mb-1 px-2 py-1 text-3xs font-medium uppercase tracking-wider text-fg-muted">
              {t("settings.modules.presetsTitle")}
            </div>
            <div className="mb-3 flex items-center gap-1 px-1">
              <AmbySelect
                className="min-w-0 flex-1"
                // The whole catalogue column, edge to edge: its width, shifted back over the
                // column's 8px padding and the select's own 4px inset.
                listWidth={220}
                listClassName="-ml-3 max-w-none"
                aria-label={t("settings.modules.presetsTitle")}
                value={activePresetId}
                options={customPresets.map((preset) => {
                  const countHint = t("settings.modules.modulesCount", {
                    count: countCataloguePresetModules(
                      // The open preset is shown as it is switched right now, like the list.
                      preset.id === activePresetId ? activeModules : preset.activeModules,
                      experimental,
                    ),
                  })
                  const missingPlugins = missingPluginsForPreset(preset)
                  return {
                    value: preset.id,
                    label: preset.label || preset.id,
                    hint:
                      missingPlugins.length > 0
                        ? `${countHint} · ${t("settings.plugins.needsDownload")}`
                        : countHint,
                  }
                })}
                onValueChange={(id) => void handleSelectPreset(id)}
                action={{
                  label: t("settings.modules.createPreset"),
                  icon: <Plus className="size-3.5" />,
                  onSelect: () => {
                    setNewPresetName("")
                    setNewPresetBase("current")
                    setCreatePresetModalOpen(true)
                  },
                }}
              />
              {activeCustomPreset && (
                <>
                  <IconButton
                    size="icon-xs"
                    type="button"
                    onClick={() => {
                      setPresetToRename(activeCustomPreset)
                      setRenamePresetName(activeCustomPreset.label || "")
                      setRenameModalOpen(true)
                    }}
                    className="size-6.5 rounded"
                    label={t("settings.modules.renamePreset")}
                  >
                    <Pencil className="size-3.5" />
                  </IconButton>
                  <IconButton
                    size="icon-xs"
                    type="button"
                    onClick={() => useOverlaysStore.getState().setPresetResetOpen(true)}
                    className="size-6.5 rounded"
                    label={t("activityBar.presetResetTo")}
                  >
                    <RotateCcw className="size-3.5" />
                  </IconButton>
                  {customPresets.length > 1 && (
                    <IconButton
                      size="icon-xs"
                      type="button"
                      onClick={() => {
                        setPresetToDelete(activeCustomPreset)
                        setDeleteModalOpen(true)
                      }}
                      className="size-6.5 rounded hover:bg-danger/10 hover:text-danger active:bg-danger/20"
                      label={t("settings.modules.deletePreset")}
                    >
                      <Trash2 className="size-3.5" />
                    </IconButton>
                  )}
                </>
              )}
            </div>
            {activeCustomPreset && activePresetMissingPlugins.length > 0 && (
              <div className="mb-3 space-y-1.5 rounded-md border border-line bg-surface-sunken/20 px-2 py-2">
                {activePresetMissingPlugins.map((plugin) => (
                  <div key={plugin.id} className="flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium text-fg">{t(plugin.labelKey)}</p>
                      <p className="text-2xs text-fg-muted">
                        {t("settings.plugins.needsDownload")}
                      </p>
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-7 shrink-0 px-2 text-xs"
                      onClick={() =>
                        installFlow.askToInstallForPreset({
                          presetId: activeCustomPreset.id,
                          presetLabel: activeCustomPreset.label || activeCustomPreset.id,
                          missingModules: activePresetMissingPlugins,
                        })
                      }
                    >
                      {t("settings.plugins.download")}
                    </Button>
                  </div>
                ))}
              </div>
            )}
            <div className="mb-1 px-2 py-1 text-3xs font-medium uppercase tracking-wider text-fg-muted">
              {t("settings.modules.catalogue")}
            </div>
          </>
        }
        list={
          <ModuleSettingsList
            entries={MODULE_SETTINGS_ENTRIES.filter((module) => isModuleSupported(module.id))}
            activeModules={activeModules}
            selectedId={selected.id}
            onSelectedChange={onSelectedChange}
            onToggle={handleAttemptToggle}
            experimental={experimental}
          />
        }
        details={
          <>
            {selected.status === "preview" && !isModuleAvailable(selected.id, experimental) ? (
              <ModuleMessage
                title={t("settings.modules.previewTitle")}
                description={t("settings.modules.previewDescription")}
              />
            ) : selected.status === "preview" ? (
              <ModuleMessage
                title={t("settings.modules.previewAvailableTitle")}
                description={t("settings.modules.previewAvailableDescription")}
              />
            ) : !isSelectedEnabled ? (
              <ModuleMessage
                title={t("settings.modules.disabledTitle")}
                description={t("settings.modules.disabledDescription")}
              />
            ) : selected.id === "links" && graphModule ? (
              <div className="divide-y divide-line rounded-lg border border-line">
                <Row label={t(graphModule.labelKey)}>
                  <Switch
                    checked={activeModules.some((id) => toShortModuleId(id) === "graph")}
                    onCheckedChange={(next) => handleAttemptToggle(graphModule, next)}
                    aria-label={t(graphModule.labelKey)}
                  />
                </Row>
              </div>
            ) : selected.id === "ai" ? (
              <AiTab />
            ) : selected.id === "history" ? (
              <HistorySettings />
            ) : selected.id === "favorites" ? (
              <FavoritesSettings />
            ) : selected.id === "supernotes" ? (
              <ModuleMessage
                title={t(selected.labelKey)}
                description={t(selected.descriptionKey)}
              />
            ) : selected.id === "templates" ? (
              <TemplatesModuleSettings />
            ) : selected.id === "daily" ? (
              <DailyModuleSettings />
            ) : selected.id === "browser" ? (
              <BrowserModuleSettings />
            ) : (
              <ModuleMessage
                title={t("settings.modules.readyTitle")}
                description={t("settings.modules.noSettings")}
              />
            )}
          </>
        }
      />

      {/* Dialog 1: Create Custom Preset */}
      <Dialog open={createPresetModalOpen} onOpenChange={setCreatePresetModalOpen}>
        <DialogContent className="max-w-md border-line bg-surface-raised p-5">
          <DialogHeader>
            <DialogTitle className="text-sm font-semibold">
              {t("settings.modules.createPreset")}
            </DialogTitle>
            <DialogDescription className="mt-1.5 text-xs text-fg-muted">
              {t("settings.modules.newPresetPrompt")}
            </DialogDescription>
          </DialogHeader>
          <div className="py-2">
            <input
              type="text"
              value={newPresetName}
              onChange={(e) => setNewPresetName(e.target.value)}
              placeholder={t("settings.modules.newPresetDefaultName")}
              className="h-8 w-full rounded-md border border-line bg-surface-raised px-2.5 text-xs text-fg placeholder:text-fg-muted/60 focus:outline-hidden focus:ring-1 focus:ring-focus"
              autoFocus
              onKeyDown={(e) => {
                if (isEnterKey(e)) void handleCreateNewPreset()
              }}
            />
            <label className="mt-3 block text-xs text-fg-muted">
              {t("settings.modules.newPresetBase")}
              <AmbySelect
                className="mt-1.5 w-full"
                aria-label={t("settings.modules.newPresetBase")}
                value={newPresetBase}
                options={[
                  { value: "current", label: t("settings.modules.newPresetBaseCurrent") },
                  ...STARTER_PRESETS.map((starter) => ({
                    value: starter.id,
                    label: t(starter.labelKey),
                    hint: t(starter.descriptionKey),
                  })),
                ]}
                onValueChange={setNewPresetBase}
              />
            </label>
          </div>
          <DialogFooter className="mt-4 flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={() => setCreatePresetModalOpen(false)}>
              {t("common.cancel")}
            </Button>
            <Button size="sm" onClick={() => void handleCreateNewPreset()}>
              {t("common.create")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog 4: Rename Preset */}
      <Dialog open={renameModalOpen} onOpenChange={setRenameModalOpen}>
        <DialogContent className="max-w-md border-line bg-surface-raised p-5">
          <DialogHeader>
            <DialogTitle className="text-sm font-semibold">
              {t("settings.modules.renamePreset")}
            </DialogTitle>
            <DialogDescription className="mt-1.5 text-xs text-fg-muted">
              {t("settings.modules.renamePresetPrompt")}
            </DialogDescription>
          </DialogHeader>
          <div className="py-2">
            <input
              type="text"
              value={renamePresetName}
              onChange={(e) => setRenamePresetName(e.target.value)}
              className="h-8 w-full rounded-md border border-line bg-surface-raised px-2.5 text-xs text-fg placeholder:text-fg-muted/60 focus:outline-hidden focus:ring-1 focus:ring-focus"
              autoFocus
              onKeyDown={(e) => {
                if (isEnterKey(e)) void handleSaveRenamePreset()
              }}
            />
          </div>
          <DialogFooter className="mt-4 flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={() => setRenameModalOpen(false)}>
              {t("common.cancel")}
            </Button>
            <Button size="sm" onClick={() => void handleSaveRenamePreset()}>
              {t("common.save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog 5: Delete Preset Confirm */}
      <Dialog open={deleteModalOpen} onOpenChange={setDeleteModalOpen}>
        <DialogContent className="max-w-md border-line bg-surface-raised p-5">
          <DialogHeader>
            <DialogTitle className="text-sm font-semibold">
              {t("settings.modules.deletePreset")}
            </DialogTitle>
            <DialogDescription className="mt-1.5 text-xs text-fg-muted">
              {t("settings.modules.deletePresetConfirm", {
                name: presetToDelete?.label || presetToDelete?.id,
              })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="mt-4 flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={() => setDeleteModalOpen(false)}>
              {t("common.cancel")}
            </Button>
            <Button variant="destructive" size="sm" onClick={() => void handleDeletePreset()}>
              {t("settings.modules.deletePreset")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog 5: Missing Preset Plugins Dialog */}
      <Dialog
        open={installFlow.missingPresetModalOpen}
        onOpenChange={installFlow.onMissingPresetOpenChange}
      >
        <DialogContent className="max-w-md border-line bg-surface-raised p-5">
          <DialogHeader>
            <DialogTitle className="text-sm font-semibold">
              {t("settings.plugins.presetMissingTitle")}
            </DialogTitle>
            <DialogDescription className="mt-1.5 text-xs leading-relaxed text-fg-muted">
              {t("settings.plugins.presetMissingDescription", {
                name: installFlow.pendingPresetTarget?.presetLabel ?? "",
              })}
            </DialogDescription>
          </DialogHeader>

          {/* List of missing plugins */}
          <div className="my-3 max-h-56 space-y-1.5 overflow-y-auto rounded-lg border border-line bg-surface-sunken/20 p-2">
            {installFlow.pendingPresetTarget?.missingModules.map((mod) => {
              return (
                <div
                  key={mod.id}
                  className="flex items-center justify-between gap-2.5 rounded-md border border-line/50 bg-surface-raised/60 px-2.5 py-1.5 text-xs"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <ModuleSettingsIcon id={mod.id} className="size-4 shrink-0 text-accent" />
                    <span className="truncate font-medium text-fg">{t(mod.labelKey)}</span>
                  </div>
                  <span className="shrink-0 text-2xs text-fg-muted">
                    {t("settings.plugins.needsDownload")}
                  </span>
                </div>
              )
            })}
          </div>

          {/* Install progress if active */}
          {installFlow.isDownloadingMissing && installFlow.downloadProgress && (
            <div className="flex items-center gap-2 rounded-md bg-accent/10 px-3 py-2 text-xs text-accent">
              <Spinner className="shrink-0 text-inherit" />
              <span>
                {t("settings.plugins.presetInstallProgress", {
                  current: installFlow.downloadProgress.current,
                  total: installFlow.downloadProgress.total,
                })}
              </span>
            </div>
          )}

          {installFlow.installError && <NoticeLine text={installFlow.installError} />}

          <DialogFooter className="mt-4 flex justify-end gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={installFlow.isDownloadingMissing}
              onClick={installFlow.cancelPresetInstall}
            >
              {t("common.cancel")}
            </Button>
            <Button
              size="sm"
              disabled={installFlow.isDownloadingMissing}
              onClick={() => void installFlow.downloadAllMissing()}
            >
              {installFlow.isDownloadingMissing ? (
                <>
                  <Spinner className="mr-1.5 text-inherit [&_svg]:size-3.5" />
                  <span>{t("settings.plugins.presetInstallAction")}</span>
                </>
              ) : (
                <span>{t("settings.plugins.presetInstallAction")}</span>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
