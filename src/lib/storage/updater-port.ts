import { Channel } from "@tauri-apps/api/core"
import { type AndroidDownloadProgress } from "../bindings"
import { commands } from "./ordered-commands"

export const appReleaseVersion = (...args: Parameters<typeof commands.appReleaseVersion>) =>
  commands.appReleaseVersion(...args)
export const checkAppUpdate = (...args: Parameters<typeof commands.checkAppUpdate>) =>
  commands.checkAppUpdate(...args)
export const devUpdatesLaunchEnabled = (
  ...args: Parameters<typeof commands.devUpdatesLaunchEnabled>
) => commands.devUpdatesLaunchEnabled(...args)
export const checkAndroidUpdate = (...args: Parameters<typeof commands.checkAndroidUpdate>) =>
  commands.checkAndroidUpdate(...args)
export const downloadAndroidUpdate = (
  allowMobileData: boolean,
  onProgress: (progress: AndroidDownloadProgress) => void,
) => {
  const channel = new Channel<AndroidDownloadProgress>()
  channel.onmessage = onProgress
  return commands.downloadAndroidUpdate(allowMobileData, channel)
}
export const cancelAndroidUpdate = () => commands.cancelAndroidUpdate()
export const installAndroidUpdate = () => commands.installAndroidUpdate()
export const androidUpdateInstallStatus = () => commands.androidUpdateInstallStatus()
export const abandonAndroidUpdateInstall = () => commands.abandonAndroidUpdateInstall()
export const openAndroidInstallSettings = () => commands.openAndroidInstallSettings()
