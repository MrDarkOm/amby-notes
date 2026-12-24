import type { Result } from "@/lib/storage/ipc-result"
import { errorType, logger } from "@/lib/logger"
import { sha256Hex } from "../package-manager/validator"
import { PluginApiError } from "./plugin-error"

export interface PluginPackageApi {
  /**
   * Loads another JavaScript file of the plugin's package and resolves to its exports. The file is
   * read and run once; later calls get the same exports.
   */
  load: <T = Record<string, unknown>>(path: string) => Promise<T>
}

/** The package whose entry runs now. */
export interface LoadedPluginPackage {
  version: string
  checksums: Readonly<Record<string, string>>
}

export type PluginPartReader = (
  moduleId: string,
  version: string,
  path: string,
) => Promise<Result<string, string>>

/** Runs the text of a module and resolves to its exports. */
export async function importModuleText(
  text: string,
  importBlob: (url: string) => Promise<Record<string, unknown>>,
): Promise<Record<string, unknown>> {
  const url = URL.createObjectURL(new Blob([text], { type: "text/javascript" }))
  try {
    return await importBlob(url)
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** The parts of one loaded package. They live as long as its entry, over turning off and on. */
export class PluginPackageParts {
  private readonly parts = new Map<string, Promise<Record<string, unknown>>>()

  constructor(
    private readonly moduleId: string,
    private readonly pkg: LoadedPluginPackage,
    private readonly read: PluginPartReader,
    private readonly importBlob: (url: string) => Promise<Record<string, unknown>>,
  ) {}

  load(path: string): Promise<Record<string, unknown>> {
    const known = this.parts.get(path)
    if (known) return known
    const loading = this.loadOnce(path)
    this.parts.set(path, loading)
    // A failure is not kept: the next call tries again.
    loading.catch(() => this.parts.delete(path))
    return loading
  }

  private async loadOnce(path: string): Promise<Record<string, unknown>> {
    const { checksums, version } = this.pkg
    if (
      typeof path !== "string" ||
      !path.endsWith(".js") ||
      !Object.prototype.hasOwnProperty.call(checksums, path)
    ) {
      throw new PluginApiError("invalidArgument", "The package has no such JavaScript file")
    }
    let text: string
    try {
      const result = await this.read(this.moduleId, version, path)
      if (result.status !== "ok") throw this.failure(result.error)
      text = result.data
    } catch (error) {
      throw error instanceof PluginApiError ? error : this.failure(errorType(error))
    }
    if ((await sha256Hex(text)) !== checksums[path].toLowerCase()) {
      throw this.failure("checksum_mismatch")
    }
    return importModuleText(text, this.importBlob)
  }

  private failure(code: string): PluginApiError {
    logger.warn("module_host.plugin_part_failed", { moduleId: this.moduleId, errorType: code })
    // An update has replaced the files under the code that runs; a restart fits them together.
    return code === "partVersionChanged"
      ? new PluginApiError("unavailable", "The plugin was updated; restart Amby")
      : new PluginApiError("failed", "The file of the package could not be read")
  }
}

export function createPluginPackageApi(gate: {
  /** Null for a plugin that does not run from an installed package. */
  getParts: () => PluginPackageParts | null
  /** Aborted when the plugin is turned off. */
  lifetime: AbortSignal
}): PluginPackageApi {
  const checkLifetime = () => {
    if (gate.lifetime.aborted) throw new PluginApiError("cancelled", "The plugin was turned off")
  }
  return {
    load: async <T>(path: string) => {
      checkLifetime()
      const parts = gate.getParts()
      if (!parts) {
        throw new PluginApiError("unavailable", "The plugin does not run from an installed package")
      }
      const exports = await parts.load(path)
      checkLifetime()
      return exports as T
    },
  }
}
