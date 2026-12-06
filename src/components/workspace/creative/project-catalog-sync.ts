import { listen } from "@tauri-apps/api/event"
import i18n from "@/lib/i18n"
import { adoptAsyncDisposer } from "@/lib/async-disposable"
import { reportOperationError } from "@/lib/operation-errors"
import { isTauri, listProjects, refreshProjects, type ProjectChangedPayload } from "@/lib/storage"
import { useDatabaseStore } from "../database/database-store"
import {
  CREATIVE_SETTINGS_CHANGED_EVENT,
  useCreativeSettingsStore,
  type CreativeSettingsChangedPayload,
} from "./creative-settings-store"
import { useProjectStore } from "./project-store"
import { movedWorkshopPath } from "./workshop-location"

const REFRESH_DELAY_MS = 150

/**
 * Starts the imperative project-catalog controller for the Creative Workshop plugin.
 * Keeps `useProjectStore` synchronized with `useDatabaseStore`, `useCreativeSettingsStore`,
 * language changes, and Tauri `project:changed` / `creative:settings-changed` events.
 * Returns a disposer stopped by `ModuleHost` on plugin deactivation.
 */
export function startProjectCatalogSync(): () => void {
  let disposed = false
  let refreshSequence = 0
  let currentGeneration = useDatabaseStore.getState().vaultGeneration
  let currentDatabaseStatus = useDatabaseStore.getState().catalogStatus
  let currentDatabases = useDatabaseStore.getState().databases
  let debounceTimer: ReturnType<typeof setTimeout> | null = null
  let projectEventDisposer: (() => void) | null = null

  const clearDebounce = () => {
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer)
      debounceTimer = null
    }
  }

  const stopProjectEvents = () => {
    clearDebounce()
    projectEventDisposer?.()
    projectEventDisposer = null
  }

  const syncPlace = () => {
    const workshopPath = useCreativeSettingsStore.getState().workshopPath
    useProjectStore.getState().setPlace(workshopPath, i18n.t("creative.workshop.defaultFolder"))
  }

  const refresh = async (rebuild = false) => {
    const generation = currentGeneration
    if (disposed || generation === null) return
    const sequence = ++refreshSequence
    const latest = () =>
      !disposed && currentGeneration === generation && sequence === refreshSequence
    useProjectStore.getState().setLoading()
    try {
      const result = rebuild ? await refreshProjects(generation) : await listProjects()
      if (!latest()) return
      const state = useProjectStore.getState()
      const moved = movedWorkshopPath(state.catalog?.workshops[0], result.workshops)
      if (moved) {
        await useCreativeSettingsStore.getState().setWorkshopPath(moved)
        if (!latest()) return
        useProjectStore.getState().setPlace(moved, state.defaultFolder)
      }
      useProjectStore.getState().setCatalog(result)
    } catch (error) {
      if (latest()) useProjectStore.getState().setError(reportOperationError(error))
    }
  }

  const startProjectEvents = () => {
    stopProjectEvents()
    if (disposed || currentGeneration === null || currentDatabaseStatus !== "ready" || !isTauri()) {
      return
    }
    const schedule = () => {
      if (debounceTimer !== null || disposed) return
      debounceTimer = setTimeout(() => {
        debounceTimer = null
        if (!disposed) void refresh(true)
      }, REFRESH_DELAY_MS)
    }
    const registration = listen<ProjectChangedPayload>("project:changed", (event) => {
      if (event.payload.generation === currentGeneration) schedule()
    })
    projectEventDisposer = adoptAsyncDisposer(registration, () => {})
  }

  useProjectStore.getState().reset()
  useProjectStore.getState().setRefresh(refresh)
  syncPlace()
  if (currentGeneration !== null) {
    void useCreativeSettingsStore.getState().load()
  }

  const unsubSettingsStore = useCreativeSettingsStore.subscribe((state, prev) => {
    if (state.workshopPath !== prev.workshopPath) syncPlace()
  })

  const onLanguageChanged = () => syncPlace()
  i18n.on("languageChanged", onLanguageChanged)

  let settingsEventDisposer: (() => void) | null = null
  if (isTauri()) {
    const registration = listen<CreativeSettingsChangedPayload>(
      CREATIVE_SETTINGS_CHANGED_EVENT,
      (event) => {
        if (typeof event.payload.showInTree === "boolean") {
          useCreativeSettingsStore.setState({ showInTree: event.payload.showInTree })
        }
        if (event.payload.workshopPath !== undefined) {
          useCreativeSettingsStore.setState({ workshopPath: event.payload.workshopPath })
        }
      },
    )
    settingsEventDisposer = adoptAsyncDisposer(registration, () => {})
  }

  const handleDatabaseState = (
    nextGeneration: number | null,
    nextStatus: string,
    nextDatabases: unknown,
    isInitial = false,
  ) => {
    const generationChanged = !isInitial && nextGeneration !== currentGeneration
    const becameReady =
      (isInitial || currentDatabaseStatus !== "ready" || generationChanged) &&
      nextGeneration !== null &&
      nextStatus === "ready"
    const databasesChanged = !isInitial && nextDatabases !== currentDatabases

    currentGeneration = nextGeneration
    currentDatabaseStatus = nextStatus as typeof currentDatabaseStatus
    currentDatabases = nextDatabases as typeof currentDatabases

    if (generationChanged) {
      useProjectStore.getState().reset()
      if (nextGeneration !== null) {
        void useCreativeSettingsStore.getState().load()
      }
    }

    if (becameReady) {
      startProjectEvents()
      void refresh(false)
    } else if (nextGeneration === null || nextStatus !== "ready") {
      stopProjectEvents()
    } else if (databasesChanged) {
      void refresh(false)
    }
  }

  const unsubDatabaseStore = useDatabaseStore.subscribe((state) => {
    handleDatabaseState(state.vaultGeneration, state.catalogStatus, state.databases)
  })

  handleDatabaseState(currentGeneration, currentDatabaseStatus, currentDatabases, true)

  return () => {
    disposed = true
    unsubDatabaseStore()
    unsubSettingsStore()
    i18n.off("languageChanged", onLanguageChanged)
    settingsEventDisposer?.()
    settingsEventDisposer = null
    stopProjectEvents()
    useProjectStore.getState().setRefresh(null)
    useProjectStore.getState().setDisabled()
  }
}
