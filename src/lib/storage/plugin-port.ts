import { commands } from "./ordered-commands"

export type {
  CommunityInstallResult,
  CommunityPluginPreview,
  PluginHttpError,
  PluginHttpRequest,
  PluginHttpResponse,
  PluginPackageError,
  VerifiedCommunityModuleBundle,
  VerifiedOfficialModuleBundle,
  ModuleManifest,
} from "../bindings"

export const downloadAndStageModulePackage = (
  ...args: Parameters<typeof commands.downloadAndStageModulePackage>
) => commands.downloadAndStageModulePackage(...args)
export const fetchCommunityPluginRegistry = (
  ...args: Parameters<typeof commands.fetchCommunityPluginRegistry>
) => commands.fetchCommunityPluginRegistry(...args)
export const fetchPluginManifest = (...args: Parameters<typeof commands.fetchPluginManifest>) =>
  commands.fetchPluginManifest(...args)
export const fetchPluginReadmeImage = (
  ...args: Parameters<typeof commands.fetchPluginReadmeImage>
) => commands.fetchPluginReadmeImage(...args)
export const fetchPluginRegistry = (...args: Parameters<typeof commands.fetchPluginRegistry>) =>
  commands.fetchPluginRegistry(...args)
export const fetchPluginStoreDetails = (
  ...args: Parameters<typeof commands.fetchPluginStoreDetails>
) => commands.fetchPluginStoreDetails(...args)
export const fetchPluginVersions = (...args: Parameters<typeof commands.fetchPluginVersions>) =>
  commands.fetchPluginVersions(...args)
export const inspectCommunityPluginFile = (
  ...args: Parameters<typeof commands.inspectCommunityPluginFile>
) => commands.inspectCommunityPluginFile(...args)
export const installCommunityPluginFile = (
  ...args: Parameters<typeof commands.installCommunityPluginFile>
) => commands.installCommunityPluginFile(...args)
export const installCommunityPluginFromGithub = (
  ...args: Parameters<typeof commands.installCommunityPluginFromGithub>
) => commands.installCommunityPluginFromGithub(...args)
export const listInstalledModulePackages = (
  ...args: Parameters<typeof commands.listInstalledModulePackages>
) => commands.listInstalledModulePackages(...args)
export const pickPluginPackageFile = (...args: Parameters<typeof commands.pickPluginPackageFile>) =>
  commands.pickPluginPackageFile(...args)
export const publishStagedModule = (...args: Parameters<typeof commands.publishStagedModule>) =>
  commands.publishStagedModule(...args)
export const readCommunityModule = (...args: Parameters<typeof commands.readCommunityModule>) =>
  commands.readCommunityModule(...args)
export const readVerifiedOfficialModule = (
  ...args: Parameters<typeof commands.readVerifiedOfficialModule>
) => commands.readVerifiedOfficialModule(...args)
export const readModulePart = (...args: Parameters<typeof commands.readModulePart>) =>
  commands.readModulePart(...args)
export const rollbackModule = (...args: Parameters<typeof commands.rollbackModule>) =>
  commands.rollbackModule(...args)
export const stageModulePackage = (...args: Parameters<typeof commands.stageModulePackage>) =>
  commands.stageModulePackage(...args)
export const uninstallModulePackage = (
  ...args: Parameters<typeof commands.uninstallModulePackage>
) => commands.uninstallModulePackage(...args)
export const pluginHttpRequest = (...args: Parameters<typeof commands.pluginHttpRequest>) =>
  commands.pluginHttpRequest(...args)
export const cancelPluginHttpRequest = (
  ...args: Parameters<typeof commands.cancelPluginHttpRequest>
) => commands.cancelPluginHttpRequest(...args)
export const getPluginSecret = (...args: Parameters<typeof commands.getPluginSecret>) =>
  commands.getPluginSecret(...args)
export const setPluginSecret = (...args: Parameters<typeof commands.setPluginSecret>) =>
  commands.setPluginSecret(...args)
export const removePluginSecret = (...args: Parameters<typeof commands.removePluginSecret>) =>
  commands.removePluginSecret(...args)
export const pluginListNotes = (...args: Parameters<typeof commands.pluginListNotes>) =>
  commands.pluginListNotes(...args)
export const pluginReadNote = (...args: Parameters<typeof commands.pluginReadNote>) =>
  commands.pluginReadNote(...args)
export const pluginCreateNote = (...args: Parameters<typeof commands.pluginCreateNote>) =>
  commands.pluginCreateNote(...args)
export const pluginReadAttachment = (...args: Parameters<typeof commands.pluginReadAttachment>) =>
  commands.pluginReadAttachment(...args)
export const pluginAddAttachment = (...args: Parameters<typeof commands.pluginAddAttachment>) =>
  commands.pluginAddAttachment(...args)
