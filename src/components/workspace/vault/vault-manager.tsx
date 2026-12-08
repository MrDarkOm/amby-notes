"use client"

import * as React from "react"
import { fileManagerPlace } from "../show-in-file-manager"
import { useTranslation } from "react-i18next"
import { Check, FolderOpen, FolderTree, MoreHorizontal, PenLine, Unlink } from "lucide-react"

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

const MENU_ITEM = "flex items-center gap-2 text-[13px] focus:bg-accent focus:text-white"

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
    <div className="flex w-full flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <p className="text-[11px] font-medium uppercase tracking-wider text-foreground">
          {t("startScreen.recent")}
        </p>
        {vaults.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border px-3 py-3 text-[12px] text-foreground">
            {t("startScreen.noRecent")}
          </p>
        ) : (
          <ul className="flex max-h-64 flex-col gap-0.5 overflow-y-auto">
            {vaults.map((vault) => {
              const isCurrent = vault.path === currentPath
              return (
                <li
                  key={vault.id}
                  className={cn(
                    "group flex flex-wrap items-center gap-2 rounded-md px-2 py-1.5 hover:bg-accent",
                    isCurrent && "bg-accent/60",
                  )}
                >
                  <div className="flex size-4 shrink-0 items-center justify-center">
                    {isCurrent && <Check className="size-3 text-foreground" />}
                  </div>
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
                      className="min-w-0 flex-1 rounded bg-accent px-1.5 py-0.5 text-[13px] text-foreground outline-hidden ring-1 ring-ring"
                    />
                  ) : (
                    <button
                      type="button"
                      title={vault.path}
                      onClick={() => onSelect(vault.path)}
                      className="min-w-0 flex-1 rounded-md text-left outline-hidden focus-visible:bg-accent/70"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <span className="truncate text-[13px] text-foreground">{vault.name}</span>
                        {vault.detached && (
                          <span className="shrink-0 rounded border border-border px-1.5 py-0.5 text-[10px] text-foreground">
                            {t("vaultPicker.detached")}
                          </span>
                        )}
                      </span>
                      <span className="block truncate text-[10px] text-foreground">
                        {vault.path}
                      </span>
                    </button>
                  )}
                  <DropdownMenu modal={false}>
                    <DropdownMenuTrigger asChild>
                      <button
                        type="button"
                        title={t("vaultPicker.actions")}
                        aria-label={t("vaultPicker.actions")}
                        className="flex size-6 shrink-0 items-center justify-center rounded outline-hidden hover:bg-background/60 focus-visible:ring-1 focus-visible:ring-ring"
                      >
                        <MoreHorizontal className="size-3.5 text-muted-foreground" />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent
                      className="w-48 border-border bg-popover text-foreground"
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
                        <PenLine className="size-3.5 text-muted-foreground" />
                        {t("vaultPicker.rename")}
                      </DropdownMenuItem>
                      <DropdownMenuItem className={MENU_ITEM} onSelect={() => onMove(vault.id)}>
                        <FolderTree className="size-3.5 text-muted-foreground" />
                        {t("vaultPicker.move")}
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        className={MENU_ITEM}
                        onSelect={() => void revealVault(vault.id)}
                      >
                        <FolderOpen className="size-3.5 text-muted-foreground" />
                        {t("vaultPicker.showInExplorer", { place: fileManagerPlace() })}
                      </DropdownMenuItem>
                      {!vault.detached && (
                        <>
                          <DropdownMenuSeparator className="bg-accent" />
                          <DropdownMenuItem
                            className="flex items-center gap-2 text-[13px] text-destructive focus:bg-destructive/10 focus:text-destructive"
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

      <button
        type="button"
        onClick={onOpenVault}
        className="flex items-center justify-center gap-2 rounded-lg border border-border bg-card px-4 py-2 text-sm text-foreground outline-hidden hover:bg-accent focus-visible:ring-1 focus-visible:ring-ring"
      >
        <FolderOpen className="size-4" />
        {t("vaultPicker.choose")}
      </button>

      <div className="flex flex-col gap-1.5">
        <span className="text-[12px] font-medium text-foreground">
          {t("settings.appearance.language")}
        </span>
        <Select value={language} onValueChange={(v) => setPrefs({ language: v as Language })}>
          <SelectTrigger className="h-9 w-full border-border bg-card text-[13px] text-foreground">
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
      <DialogContent className="gap-4 border-border bg-background p-5 sm:max-w-md">
        <DialogHeader>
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
