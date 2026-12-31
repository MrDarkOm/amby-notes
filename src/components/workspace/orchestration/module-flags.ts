/** Which optional parts of the workspace the active module list turns on. */
export function moduleFlags(activeModules: readonly string[]) {
  const databasesEnabled =
    activeModules.includes("databases") || activeModules.includes("amby.databases")
  const supernotesEnabled =
    activeModules.includes("supernotes") || activeModules.includes("amby.supernotes")
  const canvasEnabled = activeModules.includes("canvas") || activeModules.includes("amby.canvas")
  const sketchEnabled =
    activeModules.includes("excalidraw") || activeModules.includes("amby.excalidraw")
  const templatesEnabled =
    activeModules.includes("templates") || activeModules.includes("amby.templates")
  const dailyEnabled = activeModules.includes("daily") || activeModules.includes("amby.daily")
  const favoritesModuleOn =
    activeModules.includes("favorites") || activeModules.includes("amby.favorites")
  const graphEnabled = activeModules.includes("graph") || activeModules.includes("amby.graph")
  const creativeEnabled =
    activeModules.includes("creative") || activeModules.includes("amby.creative")

  return {
    databasesEnabled,
    supernotesEnabled,
    canvasEnabled,
    sketchEnabled,
    templatesEnabled,
    dailyEnabled,
    favoritesModuleOn,
    graphEnabled,
    creativeEnabled,
  }
}
