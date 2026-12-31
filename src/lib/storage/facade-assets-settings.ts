import type {
  CredentialInfo,
  ImportedAsset,
  ImportFilesResult,
  PageInfo,
  SettingsReadResult,
} from "./types"
import { assetsRepository, settingsRepository } from "./adapter-instance"

// Assets, Dialogs & System
export const openInExplorer = (path: string): Promise<void> => assetsRepository.openInExplorer(path)
export const revealVaultFolder = (id: string): Promise<void> =>
  assetsRepository.revealVaultFolder(id)
export const revealAppDataFolder = (): Promise<void> => assetsRepository.revealAppDataFolder()
export const openAttachment = (notePath: string, attachmentPath: string): Promise<void> =>
  assetsRepository.openAttachment(notePath, attachmentPath)
export const saveAttachmentCopy = (
  notePath: string,
  attachmentPath: string,
): Promise<string | null> => assetsRepository.saveAttachmentCopy(notePath, attachmentPath)
export const openWebAddress = (address: string): Promise<void> =>
  assetsRepository.openWebAddress(address)
export const fetchPageInfo = (address: string): Promise<PageInfo> =>
  assetsRepository.fetchPageInfo(address)
export const pickAssetFile = (imagesOnly: boolean): Promise<string | null> =>
  assetsRepository.pickAssetFile(imagesOnly)
export const importAsset = (
  vaultPath: string,
  notePath: string,
  sourcePath: string,
): Promise<ImportedAsset | null> => assetsRepository.importAsset(vaultPath, notePath, sourcePath)
export const importFiles = (
  targetDir: string | null,
  sources: string[],
): Promise<ImportFilesResult> => assetsRepository.importFiles(targetDir, sources)
export const importAssetBytes = (
  vaultPath: string,
  notePath: string,
  bytes: Uint8Array,
  suggestedExt: string,
): Promise<ImportedAsset | null> =>
  assetsRepository.importAssetBytes(vaultPath, notePath, bytes, suggestedExt)
export const toAssetUrl = (absPath: string): Promise<string> => assetsRepository.toAssetUrl(absPath)
export const exportTextFile = (contents: string, defaultName: string): Promise<string | null> =>
  assetsRepository.exportTextFile(contents, defaultName)
export const importTextFile = (): Promise<string | null> => assetsRepository.importTextFile()

// Settings, Vault Metadata & AI Credentials
export const readGlobalSettingsResult = <T>(file: string): Promise<SettingsReadResult<T>> =>
  settingsRepository.readGlobalSettingsResult<T>(file)
export const loadGlobalJSON = <T>(file: string, fallback: T): Promise<T> =>
  settingsRepository.loadGlobalJSON<T>(file, fallback)
export const saveGlobalJSON = (file: string, data: unknown): Promise<void> =>
  settingsRepository.saveGlobalJSON(file, data)
export const loadVaultJSON = <T>(
  rel: string,
  fallback: T,
  expectedGeneration: number | null,
): Promise<T> => settingsRepository.loadVaultJSON<T>(rel, fallback, expectedGeneration)
export const saveVaultJSON = (
  rel: string,
  data: unknown,
  expectedGeneration?: number | null,
): Promise<void> => settingsRepository.saveVaultJSON(rel, data, expectedGeneration)
export const readGlobalRaw = (file: string): Promise<string | null> =>
  settingsRepository.readGlobalRaw(file)
export const writeGlobalRaw = (file: string, contents: string): Promise<void> =>
  settingsRepository.writeGlobalRaw(file, contents)
export const compareWriteGlobalRaw = (
  file: string,
  expected: string | null,
  contents: string,
): Promise<boolean> => settingsRepository.compareWriteGlobalRaw(file, expected, contents)
export const globalFileMissing = (file: string): Promise<boolean> =>
  settingsRepository.globalFileMissing(file)
export const vaultFileMissing = (rel: string): Promise<boolean> =>
  settingsRepository.vaultFileMissing(rel)
export const storeAiCredential = (credentialId: string, secret: string): Promise<void> =>
  settingsRepository.storeAiCredential(credentialId, secret)
export const deleteUnreferencedAiCredential = (credentialId: string): Promise<boolean> =>
  settingsRepository.deleteUnreferencedAiCredential(credentialId)
export const deleteAiCredential = (credentialId: string): Promise<void> =>
  settingsRepository.deleteAiCredential(credentialId)
export const inspectAiCredential = (credentialId: string): Promise<CredentialInfo> =>
  settingsRepository.inspectAiCredential(credentialId)
