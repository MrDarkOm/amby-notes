import { useState } from "react"
import { useTranslation } from "react-i18next"
import { FolderOpen, Link2, Plus } from "lucide-react"
import packageJson from "../../../../package.json"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import type { CommunityInstallResult, CommunityPluginPreview } from "@/lib/bindings"
import { confirm } from "@/lib/confirm"
import { confirmations } from "@/lib/confirmations"
import { isEnterKey } from "@/lib/keyboard"
import {
  inspectCommunityPluginFile,
  installCommunityPluginFile,
  installCommunityPluginFromGithub,
  pickPluginPackageFile,
} from "@/lib/modules/package-manager/community-install"
import { reportInstallFailure } from "@/lib/modules/package-manager/install-errors"
import {
  parseGithubRepoInput,
  resolveCommunityGithubPlugin,
} from "@/lib/modules/package-manager/registry"
import { NoticeLine } from "../notices/notice-line"

export interface AddCommunityPluginDialogProps {
  disabled?: boolean
  onInstalled: (installed: CommunityInstallResult) => void | Promise<void>
}

function fileBasename(filePath: string): string {
  const parts = filePath.split(/[/\\]/)
  return parts[parts.length - 1] ?? filePath
}

export function AddCommunityPluginDialog({
  disabled = false,
  onInstalled,
}: AddCommunityPluginDialogProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [mode, setMode] = useState<"file" | "github">("file")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  // File install state
  const [pickedPath, setPickedPath] = useState<string | null>(null)
  const [filePreview, setFilePreview] = useState<CommunityPluginPreview | null>(null)

  // GitHub install state
  const [githubInput, setGithubInput] = useState("")

  const resetState = () => {
    setError("")
    setPickedPath(null)
    setFilePreview(null)
    setGithubInput("")
    setMode("file")
  }

  const handleOpenChange = (next: boolean) => {
    if (busy) return
    setOpen(next)
    if (!next) {
      resetState()
    }
  }

  const handleChooseFile = async () => {
    setBusy(true)
    setError("")
    try {
      const selected = await pickPluginPackageFile()
      if (!selected) return
      const inspected = await inspectCommunityPluginFile(selected)
      if (!inspected.ok) {
        setPickedPath(null)
        setFilePreview(null)
        setError(reportInstallFailure(inspected.errorCode, inspected.detail))
        return
      }
      setPickedPath(selected)
      setFilePreview(inspected.preview)
    } catch (failure) {
      setPickedPath(null)
      setFilePreview(null)
      setError(reportInstallFailure(failure))
    } finally {
      setBusy(false)
    }
  }

  const handleInstallFile = async () => {
    if (!pickedPath || !filePreview) return
    setError("")
    if (filePreview.trust === "community") {
      const accepted = await confirm(
        confirmations.installCommunityPlugin({
          name: filePreview.name,
          author: filePreview.author,
        }),
      )
      if (!accepted) return
    }

    setBusy(true)
    try {
      const outcome = await installCommunityPluginFile(pickedPath)
      if (!outcome.ok) {
        setError(reportInstallFailure(outcome.errorCode, outcome.detail))
        return
      }
      setOpen(false)
      resetState()
      await onInstalled(outcome.installed)
    } catch (failure) {
      setError(reportInstallFailure(failure))
    } finally {
      setBusy(false)
    }
  }

  const handleInstallGithub = async () => {
    setError("")
    const repo = parseGithubRepoInput(githubInput)
    if (!repo) {
      setError(reportInstallFailure("INVALID_GITHUB_REPO"))
      return
    }

    setBusy(true)
    try {
      const resolved = await resolveCommunityGithubPlugin(repo, packageJson.version)
      if (!resolved.ok) {
        setError(reportInstallFailure(resolved.errorCode, resolved.detail))
        return
      }
      setBusy(false)

      const accepted = await confirm(
        confirmations.installCommunityPlugin({
          name: resolved.manifest.name,
          author: resolved.manifest.author,
        }),
      )
      if (!accepted) return

      setBusy(true)
      const outcome = await installCommunityPluginFromGithub(
        resolved.repo,
        resolved.selectedVersion.version,
      )
      if (!outcome.ok) {
        setError(reportInstallFailure(outcome.errorCode, outcome.detail))
        return
      }
      setOpen(false)
      resetState()
      await onInstalled(outcome.installed)
    } catch (failure) {
      setError(reportInstallFailure(failure))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className="w-full justify-start"
          disabled={disabled || busy}
        >
          <Plus className="size-4" />
          {t("settings.plugins.addOwn")}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t("settings.plugins.addOwn")}</DialogTitle>
          <DialogDescription>{t("settings.plugins.addOwnDescription")}</DialogDescription>
        </DialogHeader>

        <Tabs
          value={mode}
          onValueChange={(next) => {
            if (busy) return
            setMode(next === "github" ? "github" : "file")
            setError("")
          }}
        >
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="file" disabled={busy}>
              <FolderOpen className="mr-1.5 size-3.5" />
              {t("settings.plugins.addOwnTabFile")}
            </TabsTrigger>
            <TabsTrigger value="github" disabled={busy}>
              <Link2 className="mr-1.5 size-3.5" />
              {t("settings.plugins.addOwnTabGithub")}
            </TabsTrigger>
          </TabsList>

          <TabsContent value="file" className="space-y-3 pt-2">
            <p className="text-xs text-muted-foreground">{t("settings.plugins.fileHint")}</p>
            <div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => void handleChooseFile()}
              >
                <FolderOpen className="size-3.5" />
                {pickedPath ? t("settings.plugins.changeFile") : t("settings.plugins.chooseFile")}
              </Button>
            </div>
            {filePreview && pickedPath && (
              <div className="space-y-1 rounded-lg border border-border p-3">
                <div className="flex items-center gap-2">
                  <p className="text-sm font-medium">{filePreview.name}</p>
                  {filePreview.trust === "community" && (
                    <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                      {t("settings.plugins.thirdPartyBadge")}
                    </span>
                  )}
                </div>
                <p className="text-xs text-muted-foreground">
                  {t("settings.plugins.storeMetadata", {
                    author: filePreview.author,
                    version: filePreview.version,
                  })}
                </p>
                {filePreview.description && (
                  <p className="text-xs text-muted-foreground">{filePreview.description}</p>
                )}
                <p className="truncate text-[11px] text-muted-foreground">
                  {fileBasename(pickedPath)}
                </p>
              </div>
            )}
            {error && <NoticeLine text={error} />}
            <DialogFooter>
              <Button
                type="button"
                size="sm"
                disabled={busy || !filePreview}
                onClick={() => void handleInstallFile()}
              >
                {busy ? t("settings.plugins.installing") : t("settings.plugins.install")}
              </Button>
            </DialogFooter>
          </TabsContent>

          <TabsContent value="github" className="space-y-3 pt-2">
            <div className="space-y-1.5">
              <label htmlFor="amby-community-github-input" className="text-xs font-medium">
                {t("settings.plugins.githubLabel")}
              </label>
              <Input
                id="amby-community-github-input"
                value={githubInput}
                disabled={busy}
                placeholder={t("settings.plugins.githubPlaceholder")}
                onChange={(event) => {
                  setGithubInput(event.target.value)
                  if (error) setError("")
                }}
                onKeyDown={(event) => {
                  if (isEnterKey(event) && !busy && githubInput.trim()) {
                    event.preventDefault()
                    void handleInstallGithub()
                  }
                }}
              />
              <p className="text-xs text-muted-foreground">{t("settings.plugins.githubHint")}</p>
            </div>
            {error && <NoticeLine text={error} />}
            <DialogFooter>
              <Button
                type="button"
                size="sm"
                disabled={busy || !githubInput.trim()}
                onClick={() => void handleInstallGithub()}
              >
                {busy ? t("settings.plugins.checking") : t("settings.plugins.checkAndInstall")}
              </Button>
            </DialogFooter>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  )
}
