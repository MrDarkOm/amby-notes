import { DesktopAdapter } from "./desktop-adapter"
import { WebAdapter } from "./web-adapter"
import { NotesRepository } from "./notes-repository"
import { MutationsRepository } from "./mutations-repository"
import { AssetsRepository } from "./assets-repository"
import { HistoryRepository } from "./history-repository"
import { SettingsRepository } from "./settings-repository"
import { configureDebugRepositoryRuntime } from "./debug-repository"
import type { StoragePort } from "./port"

export const isTauri = (): boolean =>
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window

configureDebugRepositoryRuntime({ isNative: isTauri })

let adapterInstance: StoragePort | null = null

function getStorageAdapter(): StoragePort {
  if (!adapterInstance) {
    adapterInstance = isTauri() ? new DesktopAdapter() : new WebAdapter()
  }
  return adapterInstance
}

export function setStorageAdapter(adapter: StoragePort | null): void {
  adapterInstance = adapter
}

export const getAdapter = () => getStorageAdapter()

export const notesRepository = new NotesRepository(getAdapter)
export const mutationsRepository = new MutationsRepository(getAdapter)
export const assetsRepository = new AssetsRepository(getAdapter)
export const historyRepository = new HistoryRepository(getAdapter)
export const settingsRepository = new SettingsRepository(getAdapter)
