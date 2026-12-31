/**
 * One vault write at a time, in the order the interface asked for them.
 *
 * The backend queues these commands too, but an async Tauri command takes its place only when the
 * runtime first polls it: two quick calls can swap, and one sent before a vault switch can be
 * stamped with the new vault. Sending the next only after the previous answered closes both.
 * Waiting here adds no blocking: the backend runs them one at a time already.
 */
import { commands as bindings } from "@/lib/bindings"

export const VAULT_MUTATION_COMMANDS: ReadonlySet<string> = new Set([
  "acceptPropertyRenameHint",
  "acknowledgeOldVersionProperties",
  "addStoryLinks",
  "addTextStatus",
  "aiSaveChat",
  "aiSetSearchConsent",
  "aiTrashChat",
  "applyDatabaseValueBatch",
  "applyNoteIdMigration",
  "archiveItem",
  "backupCustomProperties",
  "beginMerge",
  "changeDatabasePropertyType",
  "changeNotePropertyType",
  "checkOldVersionPropertyEdits",
  "cleanupHistory",
  "compareWriteWorkspaceConfig",
  "completeWorkshop",
  "configureDatabaseRollup",
  "createDatabase",
  "createDatabaseOfKind",
  "createDatabaseProperty",
  "createDatabaseRow",
  "createDatabaseView",
  "createNoteFromTemplate",
  "createNoteProperty",
  "createNoteTemplate",
  "createStory",
  "createTextPage",
  "createWorkshopEntity",
  "createWorkshopSection",
  "deleteDatabaseProperty",
  "deleteDatabaseView",
  "deleteItem",
  "deleteNoteProperty",
  "deleteOrphanProperties",
  "deleteSnapshot",
  "deleteStagingRecovery",
  "deleteVaultMeta",
  "dismissPropertyRenameHint",
  "duplicateDatabaseRow",
  "duplicateDatabaseView",
  "ensurePlotLinks",
  "finishMerge",
  "importAsset",
  "importAssetBytes",
  "importDatabaseAsset",
  "importFiles",
  "initWorkshop",
  "listFiles",
  "loadActiveVault",
  "loadVault",
  "moveTextPage",
  "openDailyNote",
  "openVaultProperties",
  "pluginAddAttachment",
  "pluginCreateNote",
  "pluginReadNote",
  "purgeArchive",
  "purgeDormantProperty",
  "purgeTrash",
  "rebindNoteProperties",
  "rebuildDatabaseProjection",
  "redoDatabaseMutation",
  "refreshDatabaseChange",
  "refreshProjects",
  "refreshVaultPaths",
  "removeWorkshopSection",
  "renameDatabase",
  "renameDatabaseProperty",
  "renameDatabaseView",
  "renameNoteProperty",
  "reorderDatabaseProperties",
  "reorderDatabaseViews",
  "reorderNoteProperties",
  "reorderWorkshopSections",
  "resolveDatabaseYamlConflict",
  "resolveOldVersionPropertyConflict",
  "restoreArchive",
  "restoreDeletedNote",
  "restoreDormantProperty",
  "restoreSnapshot",
  "restoreStagingRecoveryCopy",
  "restoreStoryFile",
  "restoreTrash",
  "retryRecovery",
  "rollbackArchiveMigration",
  "rollbackPropertiesMigration",
  "saveConflictCopy",
  "setDatabaseModuleEnabled",
  "setDefaultDatabaseView",
  "setNotePagesFlag",
  "setNotePropertyAppearance",
  "setNotePropertyList",
  "setNotePropertyValue",
  "setVaultFavorite",
  "setVaultIcon",
  "startVaultWatcher",
  "stopVaultWatcher",
  "syncDatabaseYaml",
  "syncDisableVault",
  "syncResolveConflict",
  "syncResolveConflictWithText",
  "syncResolveGroupConflict",
  "takePropertyFileValue",
  "undoDatabaseMutation",
  "undoMutation",
  "updateDatabasePropertyConfig",
  "updateDatabasePropertyOptions",
  "updateDatabaseRelationValue",
  "updateDatabaseViewConfig",
  "updateDossierTemplate",
  "updateTextLevels",
  "updateWorkshop",
  "upgradeDatabaseLayout",
  "workshopImport",
  "writeFile",
  "writeNote",
  "writeVaultMeta",
  "writeVaultSession",
])

/**
 * Crash-recovery draft commands keep their own FIFO order so a recovery draft never waits behind
 * a full reindex or a vault mutation.
 */
export const RECOVERY_MUTATION_COMMANDS: ReadonlySet<string> = new Set([
  "deleteRecovery",
  "saveRecovery",
])

export function orderCommands<T extends object>(target: T): T {
  let tail: Promise<unknown> = Promise.resolve()
  let waiting = 0
  let switching = 0
  let recoveryTail: Promise<unknown> = Promise.resolve()
  let recoveryWaiting = 0
  return new Proxy(target, {
    get(source, key) {
      const command: unknown = Reflect.get(source, key)
      if (typeof command !== "function") return command
      const name = String(key)
      if (RECOVERY_MUTATION_COMMANDS.has(name)) {
        return (...args: unknown[]) => {
          const send = () => (command as (...values: unknown[]) => Promise<unknown>)(...args)
          const result: Promise<unknown> =
            recoveryWaiting === 0 ? Promise.resolve(send()) : recoveryTail.then(send)
          recoveryWaiting += 1
          const settled = () => {
            recoveryWaiting -= 1
          }
          recoveryTail = result.then(settled, settled)
          return result
        }
      }
      if (!VAULT_MUTATION_COMMANDS.has(name)) return command
      return (...args: unknown[]) => {
        // During a switch a write is not held back: sent now, the backend refuses it; sent after
        // the new vault opened, it would be applied there.
        if (switching > 0) return (command as (...values: unknown[]) => Promise<unknown>)(...args)
        const isSwitch = key === "loadVault"
        if (isSwitch) switching += 1
        const send = () => (command as (...values: unknown[]) => Promise<unknown>)(...args)
        // A switch also lets the draft commands land: the backend refuses them once it is done.
        const earlier =
          isSwitch && recoveryWaiting > 0
            ? Promise.all([tail, recoveryTail])
            : waiting > 0
              ? tail
              : null
        const result: Promise<unknown> = earlier ? earlier.then(send) : Promise.resolve(send())
        waiting += 1
        const settled = () => {
          waiting -= 1
          if (isSwitch) switching -= 1
        }
        tail = result.then(settled, settled)
        return result
      }
    },
  })
}

export const commands: typeof bindings = orderCommands(bindings)
