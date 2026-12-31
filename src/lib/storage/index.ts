import { createBackupPort } from "./backup-repository"
import { createCliPathPort } from "./cli-path-repository"
import { createMcpClientsPort } from "./mcp-clients-repository"
import { createDatabaseLayoutPort } from "./database-layout-repository"
import { createAiChatRepository } from "./ai-chat-repository"
import { commands } from "./ordered-commands"
import { isTauri } from "./adapter-instance"
import { unwrapCommand } from "./ipc-result"
export * from "./types"
export * from "./port"
export * from "./android-vault-port"
export * from "./database-port"
export * from "./note-open-port"
export * from "./database-types"
export * from "./project-port"
export * from "./project-types"
export * from "./desktop-adapter"
export * from "./web-adapter"
export * from "./notes-repository"
export * from "./mutations-repository"
export * from "./assets-repository"
export * from "./history-repository"
export * from "./settings-repository"
export * from "./debug-repository"
export * from "./ai-chat-repository"
export { StorageOperationError } from "./operation-error"

export {
  isTauri,
  setStorageAdapter,
  notesRepository,
  mutationsRepository,
  settingsRepository,
} from "./adapter-instance"
export * from "./facade-vault-meta"
export * from "./facade-notes"
export * from "./facade-properties"
export * from "./facade-databases"
export * from "./facade-projects"
export * from "./facade-note-templates"
export * from "./facade-mutations"
export * from "./facade-history"
export * from "./facade-assets-settings"

export { joinStoragePath } from "./storage-path"

export {
  BackupOperationError,
  type BackupPort,
  type BackupCatalog,
  type BackupInfo,
} from "./backup-repository"
export const resolveBackupPort = () => createBackupPort(isTauri())
export {
  CliPathOperationError,
  type CliPathPort,
  type CliPathSettingsStatus,
  type CliPathStatus,
} from "./cli-path-repository"
export const resolveCliPathPort = () => createCliPathPort(isTauri())
export {
  McpClientOperationError,
  type McpClient,
  type McpClientStatus,
  type McpClientsPort,
} from "./mcp-clients-repository"
export const resolveMcpClientsPort = () => createMcpClientsPort(isTauri())
export const resolveDatabaseLayoutPort = () => createDatabaseLayoutPort(isTauri())
export const resolveAiChatRepository = () => createAiChatRepository(isTauri())

/** Consume a native command-line request in the desktop main window. */
export const takeCliOpen = () => commands.takeCliOpen()

export const openNativeNoteWindow = (fileId: string, title: string): Promise<void> =>
  unwrapCommand(commands.openNoteWindow(fileId, title))
export type { CliOpenNote, CommunityInstallResult, CommunityPluginPreview } from "../bindings"

export {
  DevelopmentPluginError,
  developmentPluginsSupported,
  pickDevelopmentPlugin,
  listDevelopmentPlugins,
  connectDevelopmentPlugin,
  reloadDevelopmentPlugin,
  disconnectDevelopmentPlugin,
  readDevelopmentPlugin,
  onDevelopmentPluginsChanged,
  type DevelopmentPlugin,
} from "./development-plugin-repository"
