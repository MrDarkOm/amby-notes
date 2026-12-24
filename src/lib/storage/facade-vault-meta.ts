import type { IconsFavorites } from "./types"
import { getAdapter } from "./adapter-instance"

export function loadIconsFavorites(expectedGeneration: number): Promise<IconsFavorites> {
  return getAdapter().loadIconsFavorites(expectedGeneration)
}

export function setVaultIcon(id: string, icon: string, expectedGeneration: number): Promise<void> {
  return getAdapter().setVaultIcon(id, icon, expectedGeneration)
}

export function setVaultFavorite(
  id: string,
  favorited: boolean,
  expectedGeneration: number,
): Promise<void> {
  return getAdapter().setVaultFavorite(id, favorited, expectedGeneration)
}

export function writeVaultSession(
  contents: string,
  expectedGeneration: number | null,
): Promise<void> {
  return getAdapter().writeVaultSession(contents, expectedGeneration)
}
