import { commands } from "@/lib/bindings"
import { errorType, logger } from "@/lib/logger"
import { isTauri } from "@/lib/storage"

/** README and last release date shown in the plugin store's details pane. */
export interface PluginStoreDetails {
  readme: string | null
  updatedAt: string | null
}

type Fetcher = (repo: string) => Promise<PluginStoreDetails>

const EMPTY: PluginStoreDetails = { readme: null, updatedAt: null }

async function fetchFromDesktop(repo: string): Promise<PluginStoreDetails> {
  const res = await commands.fetchPluginStoreDetails(repo)
  if (res.status !== "ok") throw new Error(res.error)
  return { readme: res.data.readme, updatedAt: res.data.updatedAt }
}

/**
 * Details are fetched once per repository and app session: the GitHub API allows only a few
 * unauthenticated requests an hour. A failed fetch is not cached, so reopening retries it.
 */
export function createStoreDetailsLoader(fetcher: Fetcher | null) {
  const cache = new Map<string, Promise<PluginStoreDetails>>()
  return (repo: string): Promise<PluginStoreDetails> => {
    if (!fetcher) return Promise.resolve(EMPTY)
    const cached = cache.get(repo)
    if (cached) return cached
    const pending = fetcher(repo).catch((failure: unknown) => {
      cache.delete(repo)
      logger.info("modules.plugin_store_details_failed", { errorType: errorType(failure) })
      throw failure
    })
    cache.set(repo, pending)
    return pending
  }
}

export const loadPluginStoreDetails = createStoreDetailsLoader(isTauri() ? fetchFromDesktop : null)
