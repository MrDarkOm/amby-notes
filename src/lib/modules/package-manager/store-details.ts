import * as pluginPort from "@/lib/storage/plugin-port"
import { errorType, logger } from "@/lib/logger"
import { isTauri } from "@/lib/storage"

/** README and last release date shown in the plugin store's details pane. */
export interface PluginStoreDetails {
  /** The README as GitHub renders it; prepare it with prepareGithubReadme before showing. */
  readmeHtml: string | null
  updatedAt: string | null
  /** Download size of the latest release, in bytes. */
  packageSize: number | null
}

type Fetcher = (repo: string) => Promise<PluginStoreDetails>

const EMPTY: PluginStoreDetails = { readmeHtml: null, updatedAt: null, packageSize: null }

async function fetchFromDesktop(repo: string): Promise<PluginStoreDetails> {
  const res = await pluginPort.fetchPluginStoreDetails(repo)
  if (res.status !== "ok") throw new Error(res.error.code)
  return {
    readmeHtml: res.data.readmeHtml,
    updatedAt: res.data.updatedAt,
    packageSize: res.data.packageSize,
  }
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

const readmeImages = new Map<string, Promise<string>>()

/** Loads a README image through the desktop backend as a `data:` URL (cached per session). */
export function loadReadmeImage(url: string): Promise<string> {
  if (!isTauri()) return Promise.reject(new Error("unsupported"))
  const cached = readmeImages.get(url)
  if (cached) return cached
  const pending = pluginPort.fetchPluginReadmeImage(url).then((res) => {
    if (res.status !== "ok") throw new Error(res.error)
    return res.data
  })
  pending.catch(() => readmeImages.delete(url))
  readmeImages.set(url, pending)
  return pending
}
