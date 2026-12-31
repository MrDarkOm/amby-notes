"use client"

import { mobileVaultList } from "../mobile/mobile-vault-list"
import { useSavedVaultSelection } from "../mobile/use-saved-vault-selection"
import { AndroidVaultFolder } from "../mobile/android-vault-folder"
import { isAndroidShell, isMobileShell } from "@/lib/platform"
import { Badge } from "@/components/ui/primitives"
import { IconButton } from "@/components/ui/icon-button"
import { Button } from "@/components/ui/button"
import * as React from "react"
import { fileManagerPlace } from "../show-in-file-manager"
import { useTranslation } from "react-i18next"
import {
  ArrowLeft,
  Check,
  FolderOpen,
  FolderTree,
  MoreHorizontal,
  PenLine,
  Unlink,
} from "lucide-react"

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { SUPPORTED_LANGUAGES } from "@/lib/i18n"
import { errorType, logger } from "@/lib/logger"
import { cn } from "@/lib/utils"
import type { Language } from "../app-config"
import { NoticeLine } from "../notices/notice-line"
import { useSettingsStore } from "../use-settings-store"
import type { VaultRecord } from "../workspace-picker"
import { isEnterKey } from "@/lib/keyboard"

export interface VaultManagerProps {
  vaults: VaultRecord[]
  /** The open vault, if any; the start screen has none. */
  currentPath?: string | null
  onSelect: (path: string) => void
  onOpenVault: () => void
  onRename: (id: string, name: string) => void
  onDelete: (id: string) => void
  onMove: (id: string) => void
  /** Shows the folder of the vault with this id in the file manager; rejects when it cannot. */
  onRevealVault: (id: string) => Promise<void>
}

/** The folder a person would recognise; the app's own private path is not shown. */
function sharedFolder(path: string): string | null {
  return path.match(/^\/(?:storage\/emulated\/\d+|sdcard)\/(.+)$/)?.[1] ?? null
}

const MENU_ITEM = "flex items-center gap-2 text-ui focus:bg-surface-hover focus:text-fg"

/** Known vaults with their actions, the vault chooser and the language switch. */
export function VaultManager({
  vaults,
  currentPath = null,
  onSelect,
  onOpenVault,
  onRename,
  onDelete,
  onMove,
  onRevealVault,
}: VaultManagerProps) {
  const { t } = useTranslation()
  const { select, denied, pending } = useSavedVaultSelection(onSelect)
  const mobile = isMobileShell()
  const visibleVaults = mobile ? mobileVaultList(vaults, currentPath) : vaults
  const language = useSettingsStore((s) => s.prefs.language)
  const setPrefs = useSettingsStore((s) => s.setPrefs)
  const [renamingId, setRenamingId] = React.useState<string | null>(null)
  const [renameValue, setRenameValue] = React.useState("")
  const renameInputRef = React.useRef<HTMLInputElement>(null)
  /** The vault whose folder could not be shown: the answer stands under it (docs/notices.md, section 8). */
  const [revealFailedId, setRevealFailedId] = React.useState<string | null>(null)

  React.useEffect(() => {
    if (renamingId) setTimeout(() => renameInputRef.current?.focus(), 0)
  }, [renamingId])

  function commitRename(id: string) {
    const trimmed = renameValue.trim()
    if (trimmed) onRename(id, trimmed)
    setRenamingId(null)
  }

  async function revealVault(id: string) {
    setRevealFailedId(null)
    try {
      await onRevealVault(id)
    } catch (error) {
      logger.warn("vault.reveal_failed", { errorType: errorType(error) })
      setRevealFailedId(id)
    }
  }

  return (
    <div data-vault-manager="" className="flex min-w-0 w-full flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <p className="text-2xs font-medium uppercase tracking-wider text-fg">
          {t("startScreen.recent")}
        </p>
        {visibleVaults.length === 0 ? (
          <p className="rounded-lg border border-dashed border-line px-3 py-3 text-xs/[inherit] text-fg">
            {t("startScreen.noRecent")}
          </p>
        ) : (
          <ul className="flex max-h-64 flex-col gap-0.5 overflow-y-auto">
            {visibleVaults.map((vault) => {
              const isCurrent = vault.path === currentPath
              return (
                <li
                  key={vault.id}
                  className={cn(
                    "group flex flex-wrap items-center gap-2 rounded-md px-2 py-1.5 hover:bg-surface-hover",
                    isCurrent && "bg-surface-hover/60",
                  )}
                >
                  {mobile ? (
                    <span
                      className={cn("amby-mobile-vault-icon", isCurrent && "is-active")}
                      aria-hidden="true"
                    >
                      <FolderOpen className="size-5" />
                    </span>
                  ) : (
                    <div className="flex size-4 shrink-0 items-center justify-center">
                      {isCurrent && <Check className="size-3 text-fg" />}
                    </div>
                  )}
                  {renamingId === vault.id ? (
                    <input
                      ref={renameInputRef}
                      value={renameValue}
                      onChange={(e) => setRenameValue(e.target.value)}
                      onBlur={() => commitRename(vault.id)}
                      onKeyDown={(e) => {
                        if (isEnterKey(e)) commitRename(vault.id)
                        if (e.key === "Escape") setRenamingId(null)
                        e.stopPropagation()
                      }}
                      className="min-w-0 flex-1 rounded bg-surface-hover px-1.5 py-0.5 text-ui text-fg outline-hidden ring-1 ring-focus"
                    />
                  ) : (
                    // The vault name, status, and path form a single row hit area.
                    <button
                      type="button"
                      title={vault.path}
                      disabled={pending}
                      onClick={() => void select(vault.path)}
                      className="min-w-0 flex-1 rounded-md text-left outline-hidden focus-visible:bg-surface-hover/70"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <span className="truncate text-ui text-fg">{vault.name}</span>
                        {vault.detached && (
                          <Badge className="shrink-0 rounded border border-line bg-transparent px-1.5 text-3xs font-normal text-fg">
                            {t("vaultPicker.detached")}
                          </Badge>
                        )}
                      </span>
                      {mobile ? (
                        sharedFolder(vault.path) && (
                          <span className="amby-mobile-row-meta block truncate">
                            {sharedFolder(vault.path)}
                          </span>
                        )
                      ) : (
                        <span className="block truncate text-3xs text-fg">{vault.path}</span>
                      )}
                    </button>
                  )}
                  {mobile && isCurrent && (
                    <Check className="size-5 shrink-0 text-accent-fg" aria-hidden="true" />
                  )}
                  <DropdownMenu modal={false}>
                    <DropdownMenuTrigger asChild>
                      <IconButton
                        size="icon-xs"
                        type="button"
                        label={t("vaultPicker.actions")}
                        className="rounded hover:bg-surface/60 focus-visible:ring-focus"
                      >
                        <MoreHorizontal className="size-3.5" />
                      </IconButton>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent
                      className="w-48 border-line bg-surface-overlay text-fg"
                      align="end"
                      onCloseAutoFocus={(e) => e.preventDefault()}
                    >
                      <DropdownMenuItem
                        className={MENU_ITEM}
                        onSelect={() => {
                          setRenameValue(vault.name)
                          setRenamingId(vault.id)
                        }}
                      >
                        <PenLine className="size-3.5 text-fg-muted" />
                        {t("vaultPicker.rename")}
                      </DropdownMenuItem>
                      {!mobile && (
                        <>
                          <DropdownMenuItem className={MENU_ITEM} onSelect={() => onMove(vault.id)}>
                            <FolderTree className="size-3.5 text-fg-muted" />
                            {t("vaultPicker.move")}
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            className={MENU_ITEM}
                            onSelect={() => void revealVault(vault.id)}
                          >
                            <FolderOpen className="size-3.5 text-fg-muted" />
                            {t("vaultPicker.showInExplorer", { place: fileManagerPlace() })}
                          </DropdownMenuItem>
                        </>
                      )}
                      {!vault.detached && (
                        <>
                          <DropdownMenuSeparator className="bg-surface-hover" />
                          <DropdownMenuItem
                            className="flex items-center gap-2 text-ui text-danger focus:bg-danger/10 focus:text-danger"
                            onSelect={() => onDelete(vault.id)}
                          >
                            <Unlink className="size-3.5" />
                            {t("vaultPicker.detach")}
                          </DropdownMenuItem>
                        </>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                  {revealFailedId === vault.id && (
                    <NoticeLine text={t("vaultPicker.revealFailed")} className="basis-full pl-6" />
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </div>

      {denied && <NoticeLine text={t("operationErrors.permissionDenied")} />}
      {isAndroidShell() && <AndroidVaultFolder onSelect={onSelect} />}
      {(!mobile || !currentPath) && (
        <Button
          variant="outline"
          size={null}
          type="button"
          onClick={onOpenVault}
          className="h-auto min-w-0 shrink rounded-lg border-line bg-surface-raised px-4 py-2 text-left font-normal whitespace-normal text-fg shadow-none focus-visible:ring-focus dark:border-line dark:bg-surface-raised dark:hover:bg-surface-hover"
        >
          <FolderOpen className="size-4" />
          {isAndroidShell() ? t("mobile.vaults.privateFolder") : t("vaultPicker.choose")}
        </Button>
      )}

      <div className="flex flex-col gap-1.5" data-vault-language="">
        <span className="text-xs/[inherit] font-medium text-fg">
          {t("settings.appearance.language")}
        </span>
        <Select value={language} onValueChange={(v) => setPrefs({ language: v as Language })}>
          <SelectTrigger className="h-9 w-full border-line bg-surface-raised text-ui text-fg">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {SUPPORTED_LANGUAGES.map((item) => (
              <SelectItem key={item.code} value={item.code} lang={item.code}>
                {item.nativeName}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </div>
  )
}

interface VaultManagerDialogProps extends VaultManagerProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

/** The start screen's content in a modal, opened from the vault switcher. */
export function VaultManagerDialog({
  open,
  onOpenChange,
  onSelect,
  onOpenVault,
  ...props
}: VaultManagerDialogProps) {
  const { t } = useTranslation()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        positioned={isMobileShell()}
        className={cn(
          "gap-4 border-line bg-surface p-5 sm:max-w-md",
          isMobileShell() && "amby-mobile-vaults-screen",
        )}
      >
        <DialogHeader>
          {isMobileShell() && (
            <Button
              variant="custom"
              type="button"
              className="amby-mobile-panel-round"
              aria-label={t("databaseSettings.back")}
              onClick={() => onOpenChange(false)}
            >
              <ArrowLeft aria-hidden="true" />
            </Button>
          )}
          <DialogTitle className="text-base">{t("vaultPicker.manage")}</DialogTitle>
          <DialogDescription className="sr-only">{t("vaultPicker.manage")}</DialogDescription>
        </DialogHeader>
        <VaultManager
          {...props}
          onSelect={(path) => {
            onOpenChange(false)
            onSelect(path)
          }}
          onOpenVault={() => {
            onOpenChange(false)
            onOpenVault()
          }}
        />
      </DialogContent>
    </Dialog>
  )
}
