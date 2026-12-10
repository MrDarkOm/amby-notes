"use client"

import { Card } from "@/components/ui/primitives"
import { IconButton } from "@/components/ui/icon-button"
import { Button } from "@/components/ui/button"
import { AmbySelect } from "@/components/ui/amby-select"
import * as React from "react"
import { Check, ChevronDown, ChevronRight, Cloud, HardDrive, KeyRound, Plus, X } from "lucide-react"
import { useTranslation } from "react-i18next"

import { cn } from "@/lib/utils"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Switch } from "@/components/ui/switch"
import { ProviderIcon } from "./ai/provider-icon"
import { hasProviderMark } from "./ai/provider-marks"
import {
  deleteAiCredential,
  inspectAiCredential,
  storeAiCredential,
  type CredentialInfo,
} from "@/lib/storage"
import {
  aiCodexLogin,
  aiCodexLoginCancel,
  aiCodexLogout,
  aiCodexStatus,
  aiErrorMessage,
} from "@/lib/ai"
import {
  AI_PROVIDERS,
  blankModel,
  changeProvider,
  codexStatusKey,
  findProvider,
  isCodexModel,
  isLocalAiModel,
  modelSupportsTools,
  type AiModel,
  type AiSettings,
} from "./app-config"
import { isEnterKey } from "@/lib/keyboard"
import { NoticeLine } from "@/components/workspace/notices/notice-line"

// ── Models library manager ────────────────────────────────────────────────────

export function ModelsManager({
  ai,
  onChange,
}: {
  ai: AiSettings
  onChange: (next: AiSettings) => void
}) {
  const { t } = useTranslation()
  const [storageError, setStorageError] = React.useState<string | null>(null)
  const [openId, setOpenId] = React.useState<string | null>(
    () => ai.activeModelId ?? ai.models[0]?.id ?? null,
  )
  const updateModel = (next: AiModel) =>
    onChange({ ...ai, models: ai.models.map((m) => (m.id === next.id ? next : m)) })

  const deleteModel = async (id: string) => {
    const target = ai.models.find((m) => m.id === id)
    if (
      target?.credentialId &&
      !ai.models.some((model) => model.id !== id && model.credentialId === target.credentialId)
    ) {
      try {
        await deleteAiCredential(target.credentialId)
      } catch {
        setStorageError(t("models.keychainError"))
        return
      }
    }
    const models = ai.models.filter((m) => m.id !== id)
    const activeModelId = ai.activeModelId === id ? (models[0]?.id ?? null) : ai.activeModelId
    onChange({ models, activeModelId })
  }

  const addModel = () => {
    const m = blankModel()
    onChange({ models: [...ai.models, m], activeModelId: ai.activeModelId ?? m.id })
    setOpenId(m.id)
  }

  return (
    <ScrollArea className="min-h-0 flex-1">
      <div className="flex flex-col gap-2 p-3">
        {storageError && <NoticeLine role="alert" text={storageError} />}
        {ai.models.length === 0 && (
          <p className="px-1 py-4 text-center text-xs/[inherit] text-fg-muted">
            {t("models.empty")}
          </p>
        )}
        <div role="radiogroup" aria-label={t("ai.activeModel")} className="flex flex-col gap-2">
          {ai.models.map((m) => {
            const open = m.id === openId
            const active = m.id === ai.activeModelId
            const provider = findProvider(m.provider)
            return (
              <div
                key={m.id}
                className={cn(
                  "overflow-hidden rounded-xl border bg-surface-raised",
                  active ? "border-accent/40" : "border-line",
                )}
              >
                <div className="flex items-center gap-1 pl-2 pr-1">
                  <IconButton
                    variant="ghost"
                    size="icon-xs"
                    label={t(active ? "models.active" : "models.makeActive")}
                    role="radio"
                    aria-checked={active}
                    onClick={() => {
                      if (!active) onChange({ ...ai, activeModelId: m.id })
                    }}
                    className="rounded-full"
                  >
                    <span
                      className={cn(
                        "flex size-3.5 items-center justify-center rounded-full border",
                        active ? "border-accent bg-accent" : "border-fg-muted/60",
                      )}
                    >
                      {active && <span className="size-1.5 rounded-full bg-fg-on-accent" />}
                    </span>
                  </IconButton>
                  <button
                    type="button"
                    aria-expanded={open}
                    onClick={() => setOpenId(open ? null : m.id)}
                    className={
                      /* The full model row toggles details for its provider icon, name, and status. */ "flex min-w-0 flex-1 items-center gap-2 rounded-lg px-1.5 py-2.5 text-left hover:bg-surface-hover/50"
                    }
                  >
                    <ProviderIcon
                      providerId={m.provider}
                      modelId={m.model}
                      kind={isLocalAiModel(m) ? "local" : "cloud"}
                      className="size-[18px] text-fg/80"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-ui font-medium text-fg">
                        {m.label || t("models.namePlaceholder")}
                      </span>
                      <span className="block truncate text-xs text-fg-muted">
                        {provider?.label ?? m.provider}
                      </span>
                    </span>
                    {hasProviderMark(m.provider) &&
                      (isLocalAiModel(m) ? (
                        <HardDrive
                          role="img"
                          aria-label={t("ai.localModel")}
                          className="size-3.5 shrink-0 text-fg-muted"
                        />
                      ) : (
                        <Cloud
                          role="img"
                          aria-label={t("ai.cloudModel")}
                          className="size-3.5 shrink-0 text-fg-muted"
                        />
                      ))}
                    {open ? (
                      <ChevronDown className="size-4 shrink-0 text-fg-muted" />
                    ) : (
                      <ChevronRight className="size-4 shrink-0 text-fg-muted" />
                    )}
                  </button>
                </div>
                {open && (
                  <ModelEditor
                    model={m}
                    onChange={updateModel}
                    onDelete={() => void deleteModel(m.id)}
                  />
                )}
              </div>
            )
          })}
        </div>
        <Button
          variant="outline"
          size={null}
          type="button"
          onClick={addModel}
          className="gap-1.5 rounded-xl border-dashed border-line bg-transparent px-2 py-2.5 text-ui font-normal text-fg-muted shadow-none dark:border-line dark:bg-transparent dark:hover:bg-surface-hover"
        >
          <Plus className="size-3.5" />
          {t("models.add")}
        </Button>
      </div>
    </ScrollArea>
  )
}

function ModelEditor({
  model,
  onChange,
  onDelete,
}: {
  model: AiModel
  onChange: (next: AiModel) => void
  onDelete: () => void
}) {
  const { t } = useTranslation()
  const provider = findProvider(model.provider)
  const field =
    "h-8 w-full min-w-0 rounded-lg border border-line bg-surface px-2.5 text-ui text-fg outline-hidden placeholder:text-fg-muted focus:border-focus"
  const label = "text-xs text-fg-muted"
  const set = (patch: Partial<AiModel>) => onChange({ ...model, ...patch })

  const codex = isCodexModel(model)
  const [codexHint, setCodexHint] = React.useState<ReturnType<typeof codexStatusKey> | null>(null)
  const [codexBusy, setCodexBusy] = React.useState<"signIn" | "signOut" | null>(null)
  const [codexError, setCodexError] = React.useState<string | null>(null)
  const mounted = React.useRef(true)
  React.useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const refreshCodex = React.useCallback(async () => {
    const status = await aiCodexStatus()
    if (mounted.current) setCodexHint(codexStatusKey(status))
  }, [])
  React.useEffect(() => {
    if (codex) void refreshCodex()
  }, [codex, refreshCodex])
  const codexAction = async (kind: "signIn" | "signOut") => {
    setCodexBusy(kind)
    setCodexError(null)
    try {
      await (kind === "signIn" ? aiCodexLogin() : aiCodexLogout())
    } catch (error) {
      if (mounted.current) setCodexError(aiErrorMessage(error))
    } finally {
      if (mounted.current) setCodexBusy(null)
    }
    await refreshCodex()
  }

  const [inputKey, setInputKey] = React.useState("")
  const [credInfo, setCredInfo] = React.useState<CredentialInfo | null>(null)
  const [savingKey, setSavingKey] = React.useState(false)
  const [keyError, setKeyError] = React.useState<string | null>(null)
  const keyOperation = React.useRef(false)

  React.useEffect(() => {
    let active = true
    if (model.credentialId) {
      void inspectAiCredential(model.credentialId)
        .then((info) => {
          if (active) setCredInfo(info)
        })
        .catch(() => {
          if (active) {
            setCredInfo(null)
            setKeyError(t("models.keychainError"))
          }
        })
    } else {
      setCredInfo(null)
    }
    return () => {
      active = false
    }
  }, [model.credentialId, t])

  const handleSaveKey = async (rawSecret: string) => {
    const secret = rawSecret.trim()
    if (!rawSecret || keyOperation.current) return
    keyOperation.current = true
    setSavingKey(true)
    setKeyError(null)
    try {
      const credId = model.credentialId || crypto.randomUUID()
      await storeAiCredential(credId, secret)
      const info = await inspectAiCredential(credId)
      if (info.exists !== Boolean(secret)) throw new Error("Credential verification failed")
      setCredInfo(info)
      set({ credentialId: secret ? credId : null })
      setInputKey("")
    } catch {
      setKeyError(t("models.keychainError"))
    } finally {
      keyOperation.current = false
      setSavingKey(false)
    }
  }

  const handleClearKey = async () => {
    if (keyOperation.current) return
    keyOperation.current = true
    setSavingKey(true)
    setKeyError(null)
    try {
      if (model.credentialId) await deleteAiCredential(model.credentialId)
      setCredInfo(null)
      setInputKey("")
      set({ credentialId: null })
    } catch {
      setKeyError(t("models.keychainError"))
    } finally {
      keyOperation.current = false
      setSavingKey(false)
    }
  }

  const locals = AI_PROVIDERS.filter((p) => p.kind === "local")
  const clouds = AI_PROVIDERS.filter((p) => p.kind === "cloud" && p.id !== "claude-code")

  const connection = codex ? (
    <Card data-codex-connection className="flex flex-col gap-2 bg-surface p-2.5 shadow-none">
      {codexHint && (
        <div className="flex items-start gap-2">
          <span
            aria-hidden="true"
            className={cn(
              "mt-1 size-2 shrink-0 rounded-full",
              codexHint === "ready" ? "bg-success" : "bg-warning",
            )}
          />
          <p className="text-xs leading-snug text-fg">{t(`models.codexStatus.${codexHint}`)}</p>
        </div>
      )}
      {codexError && <NoticeLine role="alert" text={codexError} className="leading-snug" />}
      {codexBusy === "signIn" && (
        <div className="flex items-center gap-2 text-xs text-fg-muted">
          <span className="min-w-0 flex-1">{t("models.codexWaiting")}</span>
          <Button
            variant="outline"
            size={null}
            type="button"
            className="border-line bg-surface shadow-none dark:border-line dark:bg-surface dark:hover:bg-surface-hover px-2 py-1 text-xs font-normal text-fg"
            onClick={() => void aiCodexLoginCancel()}
          >
            {t("models.codexCancel")}
          </Button>
        </div>
      )}
      {!codexBusy && codexHint === "signedOut" && (
        <Button
          variant="outline"
          size={null}
          type="button"
          className="border-line bg-surface shadow-none dark:border-line dark:bg-surface dark:hover:bg-surface-hover h-auto min-w-0 shrink self-start px-2.5 py-1 text-left text-xs font-normal whitespace-normal text-fg"
          onClick={() => void codexAction("signIn")}
        >
          {t("models.codexSignIn")}
        </Button>
      )}
      {!codexBusy && codexHint === "ready" && (
        <Button
          variant="outline"
          size={null}
          type="button"
          className="border-line bg-surface shadow-none dark:border-line dark:bg-surface dark:hover:bg-surface-hover h-auto min-w-0 shrink self-start px-2.5 py-1 text-left text-xs font-normal whitespace-normal text-fg"
          onClick={() => void codexAction("signOut")}
        >
          {t("models.codexSignOut")}
        </Button>
      )}
    </Card>
  ) : (
    <>
      <div className="flex flex-col gap-1">
        <label className={label}>{provider?.azure ? "Endpoint" : "Base URL"}</label>
        <input
          className={field}
          value={model.baseUrl}
          onChange={(e) => set({ baseUrl: e.target.value })}
          placeholder={
            provider?.defaultBaseUrl ||
            (provider?.azure ? "https://<resource>.openai.azure.com" : t("models.optional"))
          }
        />
      </div>

      {provider?.needsKey && (
        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between">
            <label className={label}>{t("models.apiKey")}</label>
            {credInfo?.exists && (
              <span className="flex items-center gap-1 text-2xs text-success-fg">
                <KeyRound className="size-3" />
                {t("models.keyStoredInKeychain")}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            <input
              className={field}
              type="password"
              value={inputKey}
              onChange={(e) => setInputKey(e.target.value)}
              onBlur={() => {
                if (inputKey) void handleSaveKey(inputKey)
              }}
              onKeyDown={(e) => {
                if (isEnterKey(e) && inputKey) {
                  e.preventDefault()
                  void handleSaveKey(inputKey)
                }
              }}
              placeholder={credInfo?.masked || t("models.keyPlaceholder")}
            />
            {inputKey ? (
              <IconButton
                variant={null}
                size="icon-xs"
                label={t("models.keySaved")}
                disabled={savingKey}
                onClick={() => void handleSaveKey(inputKey)}
                className="size-6.5 bg-accent/15 text-accent hover:bg-accent/25"
              >
                <Check className="size-3.5" />
              </IconButton>
            ) : credInfo?.exists ? (
              <IconButton
                size="icon-xs"
                label={t("models.clearKey")}
                disabled={savingKey}
                onClick={() => void handleClearKey()}
                className="size-6.5 hover:text-danger"
              >
                <X className="size-3.5" />
              </IconButton>
            ) : null}
          </div>
        </div>
      )}
      {keyError && <NoticeLine role="alert" text={keyError} />}

      {provider?.azure && (
        <div className="flex flex-col gap-1">
          <label className={label}>{t("models.apiVersion")}</label>
          <input
            className={field}
            value={model.apiVersion}
            onChange={(e) => set({ apiVersion: e.target.value })}
            placeholder="2024-06-01"
          />
        </div>
      )}

      <label className="flex items-center justify-between gap-3 text-ui text-fg">
        <span>{t("models.supportsTools")}</span>
        <Switch
          aria-label={t("models.supportsTools")}
          checked={modelSupportsTools(model)}
          onCheckedChange={(checked) => set({ supportsTools: checked })}
        />
      </label>
    </>
  )

  return (
    <div className="flex flex-col gap-3 border-t border-line px-3 pb-3 pt-3">
      <div className="flex flex-col gap-1">
        <label className={label}>{t("models.namePlaceholder")}</label>
        <input
          className={cn(field, "font-medium")}
          value={model.label}
          onChange={(e) => set({ label: e.target.value })}
          placeholder={t("models.namePlaceholder")}
        />
      </div>

      <div className="flex flex-col gap-1">
        <label className={label}>{t("models.provider")}</label>
        <AmbySelect
          value={model.provider}
          aria-label={t("models.provider")}
          options={[
            ...locals.map((p) => ({ value: p.id, label: p.label, group: t("models.local") })),
            ...clouds.map((p) => ({ value: p.id, label: p.label, group: t("models.cloud") })),
          ]}
          onValueChange={(next) => onChange(changeProvider(model, next))}
        />
      </div>

      <div className="flex flex-col gap-1">
        <label className={label}>
          {provider?.azure ? t("models.deploymentName") : t("models.model")}
        </label>
        <input
          className={field}
          value={model.model}
          onChange={(e) => set({ model: e.target.value })}
          placeholder={
            codex
              ? t("models.codexModelPlaceholder")
              : provider?.defaultModel || t("models.modelPlaceholder")
          }
        />
      </div>

      {connection}

      {provider?.kind === "cloud" && (
        <p className="text-xs leading-relaxed text-fg-muted">
          {t(codex ? "models.codexPrivacyNote" : "models.privacyNote")}
        </p>
      )}

      <Button
        variant="toolbar"
        size={null}
        type="button"
        onClick={onDelete}
        className="self-start px-1.5 py-1 text-xs font-normal hover:text-danger"
      >
        {t("models.delete")}
      </Button>
    </div>
  )
}
