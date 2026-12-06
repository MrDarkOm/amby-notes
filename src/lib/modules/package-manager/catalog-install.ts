import packageJson from "../../../../package.json"
import { catalogDownloadUrl, getCatalogModule } from "./catalog"
import { installFromRemoteUrl } from "./installer"
import type { InstallResult } from "./types"

/**
 * Downloads and installs the latest catalog version of a plugin. A failure comes back as the
 * result; the caller shows it with `reportInstallFailure`.
 */
export async function installCatalogModule(
  canonicalId: string,
): Promise<{ result: InstallResult; targetVersion: string }> {
  const catalogEntry = await getCatalogModule(canonicalId)
  const targetVersion = catalogEntry?.latestVersion ?? ""
  const downloadUrl = catalogEntry
    ? catalogDownloadUrl(canonicalId, targetVersion, catalogEntry)
    : null
  if (!downloadUrl) {
    return {
      result: {
        success: false,
        moduleId: canonicalId,
        error: `Plugin ${canonicalId} is not available in the catalog`,
        errorCode: "CATALOG_ERROR",
      },
      targetVersion,
    }
  }
  const result = await installFromRemoteUrl(downloadUrl, packageJson.version)
  return { result, targetVersion }
}
