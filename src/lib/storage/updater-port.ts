import { commands } from "../bindings"

export const appReleaseVersion = (...args: Parameters<typeof commands.appReleaseVersion>) =>
  commands.appReleaseVersion(...args)
export const checkAppUpdate = (...args: Parameters<typeof commands.checkAppUpdate>) =>
  commands.checkAppUpdate(...args)
export const devUpdatesLaunchEnabled = (
  ...args: Parameters<typeof commands.devUpdatesLaunchEnabled>
) => commands.devUpdatesLaunchEnabled(...args)
