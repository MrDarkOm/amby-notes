import { isAndroidShell } from "@/lib/platform"
import { NoticeLine } from "../notices/notice-line"
import { useSavedVaultSelection } from "./use-saved-vault-selection"
import { AndroidVaultFolder } from "./android-vault-folder"
import { MobileVaultActionsContext } from "./vault-actions-context"
import * as React from "react"
import { useTranslation } from "react-i18next"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import {
  Check,
  ChevronRight,
  ChevronsUpDown,
  FolderOpen,
  FolderPlus,
  Settings2,
  X,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { useOverlaysStore } from "../use-overlays-store"
import { useVaultStore } from "../use-vault-store"
import { mobileVaultList } from "./mobile-vault-list"

/**
 * The vault button at the head of the left drawer. It opens a card with the recent vaults over the
 * drawer; choosing anything in it closes both.
 */
export function MobileVaultPicker({ close }: { close: () => void }) {
  const { t } = useTranslation()
  const records = useVaultStore((s) => s.vaults)
  const path = useVaultStore((s) => s.vault)
  const vaults = mobileVaultList(records, path)
  const current = vaults.find((v) => v.path === path)
  const name = current?.name ?? t("workspace.name")
  const [open, setOpen] = React.useState(false)
  const actions = React.useContext(MobileVaultActionsContext)
  const Trailing = open ? X : ChevronsUpDown

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          className="amby-mobile-vault-trigger"
          data-mobile-vault=""
          aria-label={t("vaultPicker.choose")}
        >
          <FolderOpen className="size-4 shrink-0 text-fg-muted" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate">{name}</span>
          <Trailing className="size-4 shrink-0 text-fg-muted" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        sideOffset={8}
        collisionPadding={12}
        className="amby-mobile-workspace-card z-popover"
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        <MobileVaultsSheetContent
          {...actions}
          onClose={() => {
            setOpen(false)
            close()
          }}
        />
      </PopoverContent>
    </Popover>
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
  const { select, denied, pending } = useSavedVaultSelection((folder) => {
    onClose()
    void loadVault(folder)
  })
  const vaults = mobileVaultList(records, path).filter((v) => !v.detached || v.path === path)

  return (
    <div className="amby-mobile-sheet-list amby-mobile-vaults-sheet">
      <div>
        <p className="amby-mobile-search-heading">{t("mobile.vaults.workspace")}</p>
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
                disabled={pending}
                aria-pressed={isActive}
                onClick={() => {
                  if (isActive || v.detached) return
                  void select(v.path)
                }}
              >
                <span
                  className={
                    isActive ? "amby-mobile-vault-icon is-active" : "amby-mobile-vault-icon"
                  }
                  aria-hidden="true"
                >
                  <FolderOpen className="size-4" />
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
        {denied && <NoticeLine text={t("operationErrors.permissionDenied")} />}
      </div>

      <div className="amby-mobile-card">
        {isAndroidShell() ? (
          <AndroidVaultFolder
            onSelect={(folder) => {
              onClose()
              void loadVault(folder)
            }}
          />
        ) : (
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
              <span className="amby-mobile-row-title">{t("vaultPicker.choose")}</span>
              <span className="amby-mobile-row-meta">{t("mobile.vaults.pickFolderHint")}</span>
            </span>
          </Button>
        )}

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
            <Settings2 className="size-4" />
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
