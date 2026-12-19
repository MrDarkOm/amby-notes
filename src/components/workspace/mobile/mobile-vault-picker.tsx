import { useTranslation } from "react-i18next"
import { Check, ChevronDown, ChevronRight, FolderPlus, HardDrive, Settings } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useOverlaysStore } from "../use-overlays-store"
import { useVaultStore } from "../use-vault-store"
import { mobileVaultList } from "./mobile-vault-list"
import { useMobileShellStore } from "./use-mobile-shell-store"

/**
 * Compact vault trigger button pinned above the Files panel section switcher.
 * Tapping opens the custom mobile Vaults bottom sheet instead of a native select popup.
 */
export function MobileVaultPicker({ close }: { close: () => void }) {
  const { t } = useTranslation()
  const records = useVaultStore((s) => s.vaults)
  const path = useVaultStore((s) => s.vault)
  const vaults = mobileVaultList(records, path)
  const current = vaults.find((v) => v.path === path)
  const name = current?.name ?? t("workspace.name")

  return (
    <Button
      type="button"
      variant="ghost"
      className="amby-mobile-vault-trigger"
      data-mobile-vault=""
      aria-label={t("vaultPicker.choose")}
      onClick={() => {
        close()
        useMobileShellStore.getState().openSheet("vaults")
      }}
    >
      <span className="amby-mobile-vault-trigger-icon" aria-hidden="true">
        <HardDrive className="size-4" />
      </span>
      <span className="amby-mobile-row-main">
        <span className="amby-mobile-row-title">{name}</span>
      </span>
      <ChevronDown className="size-4 shrink-0 text-fg-muted" aria-hidden="true" />
    </Button>
  )
}

export function MobileVaultsSheetContent({
  loadVault,
  onOpenVault,
  onClose,
}: {
  loadVault: (path: string) => Promise<void>
  onOpenVault: () => Promise<void>
  onClose: () => void
}) {
  const { t } = useTranslation()
  const records = useVaultStore((s) => s.vaults)
  const path = useVaultStore((s) => s.vault)
  const vaults = mobileVaultList(records, path).filter((v) => !v.detached || v.path === path)

  return (
    <div className="amby-mobile-sheet-list amby-mobile-vaults-sheet">
      <div>
        <p className="amby-mobile-search-heading">{t("mobile.vaults.chooseHeading")}</p>
        <div className="amby-mobile-card">
          {vaults.map((v) => {
            const isActive = v.path === path
            return (
              <Button
                variant="custom"
                key={v.id}
                type="button"
                className={isActive ? "amby-mobile-vault-row is-active" : "amby-mobile-vault-row"}
                data-mobile-vault-option={v.id}
                aria-pressed={isActive}
                onClick={() => {
                  if (isActive || v.detached) return
                  onClose()
                  void loadVault(v.path)
                }}
              >
                <span
                  className={
                    isActive ? "amby-mobile-vault-icon is-active" : "amby-mobile-vault-icon"
                  }
                  aria-hidden="true"
                >
                  <HardDrive className="size-4" />
                </span>
                <span className="amby-mobile-row-main">
                  <span className="amby-mobile-row-title">{v.name}</span>
                </span>
                {isActive ? (
                  <Check className="size-4 shrink-0 text-accent-fg" aria-hidden="true" />
                ) : null}
              </Button>
            )
          })}
        </div>
      </div>

      <div className="amby-mobile-card">
        <Button
          variant="custom"
          type="button"
          className="amby-mobile-vault-row"
          data-mobile-action="pick-vault-folder"
          onClick={() => {
            onClose()
            void onOpenVault()
          }}
        >
          <span className="amby-mobile-row-icon" aria-hidden="true">
            <FolderPlus className="size-4" />
          </span>
          <span className="amby-mobile-row-main">
            <span className="amby-mobile-row-title">{t("mobile.vaults.pickFolder")}</span>
            <span className="amby-mobile-row-meta">{t("mobile.vaults.pickFolderHint")}</span>
          </span>
        </Button>

        <Button
          variant="custom"
          type="button"
          className="amby-mobile-vault-row"
          data-mobile-action="manage-vaults"
          onClick={() => {
            onClose()
            useOverlaysStore.getState().setVaultManagerOpen(true)
          }}
        >
          <span className="amby-mobile-row-icon" aria-hidden="true">
            <Settings className="size-4" />
          </span>
          <span className="amby-mobile-row-main">
            <span className="amby-mobile-row-title">{t("vaultPicker.manage")}</span>
            <span className="amby-mobile-row-meta">{t("mobile.vaults.manageHint")}</span>
          </span>
          <ChevronRight className="size-4 shrink-0 text-fg-muted" aria-hidden="true" />
        </Button>
      </div>
    </div>
  )
}
