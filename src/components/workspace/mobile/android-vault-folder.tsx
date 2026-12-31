import { useState } from "react"
import { useTranslation } from "react-i18next"
import { FolderPlus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { errorType, logger } from "@/lib/logger"
import { pickAndroidVault, StorageOperationError } from "@/lib/storage"
import { NoticeLine } from "../notices/notice-line"

export function AndroidVaultFolder({ onSelect }: { onSelect: (folder: string) => void }) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)

  async function pick() {
    setFailure(null)
    setBusy(true)
    let folder
    try {
      folder = await pickAndroidVault()
    } catch (error) {
      logger.warn("vault.pick_failed", { errorType: errorType(error) })
      const code = error instanceof StorageOperationError ? error.code : null
      setFailure(
        code === "alreadyExists"
          ? "mobile.vaults.notEmpty"
          : code === "permissionDenied"
            ? "operationErrors.permissionDenied"
            : "mobile.vaults.unavailable",
      )
    } finally {
      setBusy(false)
    }
    if (folder) onSelect(folder)
  }

  return (
    <div className="amby-mobile-vault-folder min-w-0">
      <Button
        variant="custom"
        type="button"
        className="amby-mobile-vault-row amby-mobile-wrap-text"
        data-mobile-action="pick-vault-folder"
        disabled={busy}
        onClick={() => void pick()}
      >
        <span className="amby-mobile-row-icon" aria-hidden="true">
          <FolderPlus className="size-4" />
        </span>
        <span className="amby-mobile-row-main">
          <span className="amby-mobile-row-title">{t("vaultPicker.choose")}</span>
          <span className="amby-mobile-row-meta">{t("mobile.vaults.androidHint")}</span>
        </span>
      </Button>
      {failure && <NoticeLine className="px-3 pb-2" text={t(failure)} />}
    </div>
  )
}
