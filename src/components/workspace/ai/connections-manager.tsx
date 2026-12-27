import { IconButton } from "@/components/ui/icon-button"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/primitives"
import * as React from "react"
import { useTranslation } from "react-i18next"
import { Reorder } from "motion/react"
import {
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  RefreshCw,
  Star,
  Settings2,
  Trash2,
} from "lucide-react"
import { AmbySelect } from "@/components/ui/amby-select"
import { ReorderableRow } from "../database/reorderable-row"
import { cn } from "@/lib/utils"
import { ProviderIcon } from "./provider-icon"
import { Switch } from "@/components/ui/switch"
import {
  aiClaudeLogin,
  aiClaudeLoginCancel,
  aiClaudeLogout,
  aiClaudeStatus,
  aiCodexLogin,
  aiCodexLoginCancel,
  aiCodexLogout,
  aiCodexStatus,
  aiLocalAppInstalled,
  aiModelCatalog,
} from "@/lib/ai"
import { deleteUnreferencedAiCredential, openWebAddress, storeAiCredential } from "@/lib/storage"
import { findProvider, isSettingsChangedError, resolveAiConfig } from "../app-config"
import { confirm } from "@/lib/confirm"
import { confirmations } from "@/lib/confirmations"
import { useAppNoticesStore } from "../notices/use-app-notices-store"
import {
  addLocalAiModel,
  AI_CONNECTION_PROVIDERS,
  AI_INITIAL_ENABLED_MODELS,
  canAddLocalAiModel,
  cliProviderId,
  isFirstAiCatalog,
  moveAiModel,
  reconcileAiCatalog,
  reorderAiModels,
  setAiModelEnabled,
  setAiModelHidden,
  setBaseAiModel,
  type AiConnection,
  type AiConnectionsSettings,
  type AiConnectionMethod,
} from "./connections"
import { NoticeLine } from "@/components/workspace/notices/notice-line"

const field = "w-full rounded-md border border-line bg-surface px-2 py-1.5 text-sm"
const button =
  "rounded-md border border-line px-2 py-1.5 text-xs hover:bg-surface-hover disabled:opacity-50"

interface CliStatus {
  installed: boolean
  supported: boolean
  signedIn: boolean
}

/** What differs between the two command-line connections; the card around them is shared. */
const CLI_TRANSPORTS = {
  "codex-cli": {
    name: "codex",
    installUrl: "https://developers.openai.com/codex/cli/",
    installCommand: "npm install -g @openai/codex",
    status: aiCodexStatus,
    login: aiCodexLogin,
    cancel: aiCodexLoginCancel,
    logout: aiCodexLogout,
  },
  "claude-cli": {
    name: "claude",
    installUrl: "https://code.claude.com/docs/en/setup",
    installCommand: "npm install -g @anthropic-ai/claude-code",
    status: aiClaudeStatus,
    login: aiClaudeLogin,
    cancel: aiClaudeLoginCancel,
    logout: aiClaudeLogout,
  },
} as const

function cliTransport(method: AiConnectionMethod) {
  return method === "api" ? null : CLI_TRANSPORTS[method]
}

type Commit = (next: AiConnectionsSettings, expected: AiConnectionsSettings) => Promise<void>
/** Change the settings as they are when the change runs; resolves with what was saved. */
type Apply = (
  update: (previous: AiConnectionsSettings) => AiConnectionsSettings,
) => Promise<AiConnectionsSettings>

export function ConnectionsManager({
  settings,
  onCommit,
  onConflict,
}: {
  settings: AiConnectionsSettings
  onCommit: Commit
  /** Told that the saved settings changed elsewhere (another window); gives the saved ones. */
  onConflict?: () => Promise<AiConnectionsSettings | null>
}) {
  const { t } = useTranslation()
  const [adding, setAdding] = React.useState(false)
  const [providerId, setProviderId] = React.useState("openai")
  const [method, setMethod] = React.useState<AiConnectionMethod>("api")
  const [name, setName] = React.useState("")
  const [url, setUrl] = React.useState("")
  const [key, setKey] = React.useState("")
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const current = React.useRef(settings)
  current.current = settings
  // Cards change the settings at the same time (each loads its own catalog), and a screen that
  // is a moment behind would send a stale base. Every change therefore waits its turn and is
  // built from the settings the previous one saved.
  const latest = React.useRef(settings)
  const queue = React.useRef<Promise<unknown>>(Promise.resolve())
  const waiting = React.useRef(0)
  if (waiting.current === 0) latest.current = settings
  const apply: Apply = (update) => {
    waiting.current++
    const run = async (): Promise<AiConnectionsSettings> => {
      for (let attempt = 0; ; attempt++) {
        const previous = latest.current
        const next = update(previous)
        if (next === previous) return previous
        try {
          await onCommit(next, previous)
          latest.current = next
          return next
        } catch (error) {
          // Another window saved in the meantime: take what it saved and make the change on that.
          if (attempt > 0 || !onConflict || !isSettingsChangedError(error)) throw error
          const saved = await onConflict()
          if (!saved) throw error
          latest.current = saved
        }
      }
    }
    const result = queue.current.then(run, run)
    // Keeps the queue going: the failure itself reaches the caller of the commit (`result`).
    queue.current = result.catch(() => {})
    return result.finally(() => {
      waiting.current--
    })
  }
  const provider = AI_CONNECTION_PROVIDERS.find((item) => item.id === providerId)!
  const installUrl = findProvider(providerId)?.installUrl
  // Whether the chosen local program is on this computer; unknown (null) shows nothing.
  const [installed, setInstalled] = React.useState<boolean | null>(null)
  React.useEffect(() => {
    setInstalled(null)
    if (!adding || !installUrl) return
    let current = true
    void aiLocalAppInstalled(providerId).then((found) => {
      if (current) setInstalled(found)
    })
    return () => {
      current = false
    }
  }, [adding, installUrl, providerId])

  const add = async () => {
    setError(null)
    const id = crypto.randomUUID()
    const cli = cliTransport(method)
    const credentialId = cli
      ? `${cli.name}-session:${crypto.randomUUID()}`
      : key.trim()
        ? crypto.randomUUID()
        : null
    if (method === "api" && findProvider(providerId)?.needsKey && !credentialId) {
      setError(t("aiConnections.invalid"))
      return
    }
    setBusy(true)
    try {
      if (method === "api" && credentialId) await storeAiCredential(credentialId, key.trim())
      const connection: AiConnection = {
        id,
        provider: providerId,
        method,
        label: name.trim() || provider.label,
        baseUrl: url.trim(),
        credentialId,
        apiVersion: "",
      }
      await apply((previous) => ({
        ...previous,
        connections: [...previous.connections, connection],
      }))
      setName("")
      setUrl("")
      setKey("")
      setAdding(false)
    } catch {
      setError(t("aiConnections.saveError"))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="flex flex-col gap-3">
      {error && <NoticeLine role="alert" text={error} />}
      {!settings.connections.length && (
        <p className="text-xs text-fg-muted">{t("aiConnections.noConnection")}</p>
      )}
      {settings.connections.map((connection) => (
        <ConnectionCard
          key={connection.id}
          connection={connection}
          settings={settings}
          apply={apply}
        />
      ))}
      {!adding ? (
        <Button
          variant={null}
          size={null}
          type="button"
          className={cn(button, "h-auto min-w-0 shrink text-left whitespace-normal font-normal")}
          onClick={() => setAdding(true)}
        >
          {t("aiConnections.add")}
        </Button>
      ) : (
        <div className="space-y-2 rounded-xl border border-line p-3">
          <label className="block text-xs">{t("aiConnections.provider")}</label>
          <AmbySelect
            aria-label={t("aiConnections.provider")}
            value={providerId}
            options={AI_CONNECTION_PROVIDERS.map((item) => ({
              value: item.id,
              label: item.label,
              icon: <ProviderIcon providerId={item.id} kind={item.kind} />,
            }))}
            renderValue={(active) => (
              <span className="flex items-center gap-2">
                <ProviderIcon providerId={providerId} kind={provider.kind} />
                {active?.label}
              </span>
            )}
            onValueChange={(id) => {
              setProviderId(id)
              setMethod("api")
              setUrl("")
              setKey("")
            }}
          />
          {installed === false && installUrl && (
            <div className="flex items-center justify-between gap-2 rounded-lg bg-surface-sunken/50 px-3 py-2 text-xs">
              <span>{t("aiConnections.notInstalled", { name: provider.label })}</span>
              <Button
                variant={null}
                size={null}
                type="button"
                className={cn(
                  button,
                  "h-auto min-w-0 shrink text-left whitespace-normal font-normal",
                )}
                // Opening the page of the app failed: nothing changed, the button can be pressed
                // again.
                onClick={() => void openWebAddress(installUrl).catch(() => {})}
              >
                {t("aiConnections.downloadApp", { name: provider.label })}
              </Button>
            </div>
          )}
          <label className="block text-xs">{t("aiConnections.method")}</label>
          <AmbySelect
            aria-label={t("aiConnections.method")}
            value={method}
            options={provider.methods.map((item) => ({
              value: item,
              label: t(
                item === "api"
                  ? "aiConnections.api"
                  : item === "claude-cli"
                    ? "aiConnections.claudeCli"
                    : "aiConnections.cli",
              ),
            }))}
            onValueChange={(value) => setMethod(value as AiConnectionMethod)}
          />
          <label className="block text-xs">
            {t("aiConnections.name")}
            <input
              className={field}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          {method === "api" && (
            <>
              <label className="block text-xs">
                {t("aiConnections.endpoint")}
                <input
                  className={field}
                  value={url}
                  placeholder={findProvider(providerId)?.defaultBaseUrl}
                  onChange={(event) => setUrl(event.target.value)}
                />
              </label>
              {findProvider(providerId)?.needsKey && (
                <label className="block text-xs">
                  {t("aiConnections.key")}
                  <input
                    className={field}
                    type="password"
                    autoComplete="off"
                    value={key}
                    onChange={(event) => setKey(event.target.value)}
                  />
                </label>
              )}
            </>
          )}
          <Button
            variant={null}
            size={null}
            type="button"
            className={cn(button, "h-auto min-w-0 shrink text-left whitespace-normal font-normal")}
            disabled={busy}
            onClick={() => void add()}
          >
            {t("aiConnections.addConnection")}
          </Button>{" "}
          <Button
            variant={null}
            size={null}
            type="button"
            className={cn(button, "h-auto min-w-0 shrink text-left whitespace-normal font-normal")}
            disabled={busy}
            onClick={() => setAdding(false)}
          >
            {t("common.cancel")}
          </Button>
        </div>
      )}
    </div>
  )
}

function ConnectionCard({
  connection,
  settings,
  apply,
}: {
  connection: AiConnection
  settings: AiConnectionsSettings
  apply: Apply
}) {
  const { t } = useTranslation()
  const [name, setName] = React.useState(connection.label)
  const [url, setUrl] = React.useState(connection.baseUrl)
  const [key, setKey] = React.useState("")
  const [query, setQuery] = React.useState("")
  const [custom, setCustom] = React.useState("")
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const [status, setStatus] = React.useState<CliStatus | null>(null)
  const cli = cliTransport(connection.method)
  const [login, setLogin] = React.useState(false)
  const [copied, setCopied] = React.useState(false)
  const [open, setOpen] = React.useState(true)
  const [dragOrder, setDragOrder] = React.useState<string[] | null>(null)
  const dragOrderRef = React.useRef<string[] | null>(null)
  dragOrderRef.current = dragOrder
  const current = React.useRef({ settings, connection })
  const request = React.useRef<AbortController | null>(null)
  // Stopping a sign-in ends it with an error too; the person who stopped it needs no message.
  const loginCancelled = React.useRef(false)
  const loginRef = React.useRef(login)
  loginRef.current = login
  const cliRef = React.useRef(cli)
  cliRef.current = cli
  current.current = { settings, connection }
  React.useEffect(
    () => () => {
      request.current?.abort()
      if (loginRef.current) void cliRef.current?.cancel()
    },
    [],
  )
  const check = React.useCallback(async () => {
    const transport = cliTransport(connection.method)
    if (transport) setStatus(await transport.status())
  }, [connection.method])
  React.useEffect(() => {
    if (connection.method !== "api") void check()
  }, [connection.method, check])
  const commit = async (update: Parameters<Apply>[0]) => {
    setBusy(true)
    setError(null)
    try {
      return await apply(update)
    } catch {
      setError(t("aiConnections.saveError"))
      throw new Error("saveFailed")
    } finally {
      setBusy(false)
    }
  }
  const refresh = async () => {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    const initial = current.current.connection
    setBusy(true)
    setError(null)
    try {
      const config = resolveAiConfig({
        id: "",
        label: "",
        provider: cliProviderId(initial.method) ?? initial.provider,
        model: "",
        baseUrl: initial.baseUrl,
        credentialId: initial.credentialId,
        apiVersion: initial.apiVersion,
      })
      const catalog = await aiModelCatalog(config, controller.signal)
      if (
        controller.signal.aborted ||
        JSON.stringify(current.current.connection) !== JSON.stringify(initial)
      )
        return
      const entries = catalog.map((model) => ({
        ...model,
        supportsTools: model.supportsTools ?? undefined,
      }))
      await apply((previous) => {
        const updated = reconcileAiCatalog(
          previous,
          initial.id,
          entries,
          isFirstAiCatalog(previous, initial.id) ? AI_INITIAL_ENABLED_MODELS : 0,
        )
        return {
          ...updated,
          connections: updated.connections.map((item) =>
            item.id === initial.id ? { ...item, catalogUpdatedAt: new Date().toISOString() } : item,
          ),
        }
      })
    } catch {
      if (!controller.signal.aborted) setError(t("aiConnections.catalogError"))
    } finally {
      if (request.current === controller) setBusy(false)
    }
  }
  const autoTried = React.useRef(false)
  React.useEffect(() => {
    if (
      autoTried.current ||
      connection.provider === "azure" ||
      !!connection.catalogUpdatedAt ||
      login ||
      busy
    )
      return
    if (connection.method !== "api" && !status?.signedIn) return
    autoTried.current = true
    void refresh()
    // One initial attempt per card; explicit refresh is available on failure.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    connection.id,
    connection.method,
    connection.provider,
    connection.catalogUpdatedAt,
    status?.signedIn,
    login,
    busy,
  ])

  const rotateCliSession = async () => {
    const method = current.current.connection.method
    const prefix = cliTransport(method)?.name ?? "cli"
    await commit((previous) => {
      const ids = new Set(
        previous.connections.filter((item) => item.method === method).map((item) => item.id),
      )
      return {
        ...previous,
        connections: previous.connections.map((item) =>
          ids.has(item.id)
            ? {
                ...item,
                credentialId: `${prefix}-session:${crypto.randomUUID()}`,
                catalogUpdatedAt: undefined,
              }
            : item,
        ),
        models: previous.models.map((model) =>
          ids.has(model.connectionId) ? { ...model, available: false } : model,
        ),
      }
    })
    autoTried.current = false
  }
  const save = async () => {
    const initial = current.current.connection
    const changed = url.trim() !== initial.baseUrl || !!key.trim()
    const credentialId = key.trim() ? crypto.randomUUID() : initial.credentialId
    setBusy(true)
    setError(null)
    try {
      if (key.trim() && credentialId) await storeAiCredential(credentialId, key.trim())
      if (changed) autoTried.current = false
      const next = await apply((previous) => ({
        ...previous,
        connections: previous.connections.map((item) =>
          item.id === initial.id
            ? {
                ...item,
                label: name.trim() || item.label,
                baseUrl: url.trim(),
                credentialId,
                catalogUpdatedAt: changed ? undefined : item.catalogUpdatedAt,
              }
            : item,
        ),
        models: previous.models.map((model) =>
          changed && model.connectionId === initial.id && model.origin !== "local"
            ? { ...model, available: false }
            : model,
        ),
      }))
      setKey("")
      if (
        key.trim() &&
        initial.credentialId &&
        !next.connections.some((item) => item.credentialId === initial.credentialId)
      )
        await deleteUnreferencedAiCredential(initial.credentialId).catch(() =>
          // The card is still here, so it says it itself; the connection is saved.
          setError(t("aiConnections.oldKeyLeft")),
        )
    } catch {
      setError(t("aiConnections.saveError"))
    } finally {
      setBusy(false)
    }
  }
  const remove = async () => {
    if (
      !(await confirm(
        confirmations.removeAiConnection({
          name: connection.label || findProvider(connection.provider)?.label || connection.provider,
        }),
      ))
    )
      return
    try {
      const next = await commit((previous) => ({
        ...previous,
        activeModelId: previous.models.some(
          (model) => model.connectionId === connection.id && model.id === previous.activeModelId,
        )
          ? null
          : previous.activeModelId,
        baseModelId: previous.models.some(
          (model) => model.connectionId === connection.id && model.id === previous.baseModelId,
        )
          ? null
          : previous.baseModelId,
        connections: previous.connections.filter((item) => item.id !== connection.id),
        models: previous.models.filter((item) => item.connectionId !== connection.id),
      }))
      if (
        connection.method === "api" &&
        connection.credentialId &&
        !next.connections.some((item) => item.credentialId === connection.credentialId)
      )
        await deleteUnreferencedAiCredential(connection.credentialId).catch(() =>
          // The card is gone with the connection, so the old key's leftover is told in the centre.
          useAppNoticesStore.getState().post({
            id: `ai-key-left:${connection.credentialId}`,
            level: "warning",
            titleKey: "notices.app.aiKeyLeft.title",
            lineKey: "notices.app.aiKeyLeft.line",
          }),
        )
    } catch {
      setError(t("aiConnections.saveError"))
    }
  }
  const [params, setParams] = React.useState(false)
  const [showHidden, setShowHidden] = React.useState(false)
  const connectionModels = settings.models.filter((model) => model.connectionId === connection.id)
  const all = connectionModels.filter((model) => !model.hidden)
  const hiddenModels = connectionModels.filter((model) => model.hidden)
  const models = all.filter((model) =>
    `${model.label} ${model.model}`.toLowerCase().includes(query.toLowerCase()),
  )
  const enabledCount = all.filter((model) => model.enabled).length
  const needsAction =
    cli && status !== null && (!status.installed || !status.supported || !status.signedIn)
  const providerLabel = findProvider(connection.provider)?.label ?? connection.provider
  const methodLabel = t(
    connection.method === "api" ? "aiConnections.api" : "aiConnections.cliShort",
  )
  const cliState =
    cli && status
      ? !status.installed || !status.supported
        ? "missing"
        : !status.signedIn
          ? "signedOut"
          : "ready"
      : null
  const iconButton = "disabled:opacity-40"
  const signIn = () => {
    if (!cli) return
    loginCancelled.current = false
    setLogin(true)
    void rotateCliSession()
      .then(() => cli.login())
      .then(check)
      .catch(() => {
        if (!loginCancelled.current) setError(t("aiConnections.signInError"))
      })
      .finally(() => setLogin(false))
  }
  const signOut = () => {
    if (!cli) return
    setLogin(true)
    void rotateCliSession()
      .then(() => cli.logout())
      .then(check)
      .catch(() => setError(t("aiConnections.signOutError")))
      .finally(() => setLogin(false))
  }
  return (
    <section className="overflow-hidden rounded-lg border border-line">
      <div className="flex items-center gap-1 p-2">
        <Button
          variant="row"
          size={null}
          type="button"
          className="group min-w-0 flex-1 gap-2 rounded-md px-1.5 py-1 hover:bg-surface-hover/50 focus-visible:bg-surface-hover/50 h-auto shrink text-left whitespace-normal w-auto justify-start"
          aria-expanded={open}
          aria-label={t(open ? "aiConnections.collapse" : "aiConnections.expand", {
            name: connection.label,
          })}
          onClick={() => setOpen((value) => !value)}
        >
          <span className="relative size-5 shrink-0">
            <ProviderIcon
              providerId={connection.provider}
              kind={canAddLocalAiModel(connection) ? "local" : "cloud"}
              className="absolute inset-0 size-5 text-fg/80 group-hover:opacity-0 group-focus-visible:opacity-0"
            />
            {open ? (
              <ChevronDown className="absolute inset-0 size-5 p-0.5 text-fg-muted opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100" />
            ) : (
              <ChevronRight className="absolute inset-0 size-5 p-0.5 text-fg-muted opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100" />
            )}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium">{connection.label}</span>
            <span className="flex min-w-0 items-center gap-1.5 text-2xs text-fg-muted">
              <span className="min-w-0 truncate">
                {providerLabel} · {methodLabel}
                {all.length > 0 &&
                  ` · ${t("aiConnections.enabledCount", { on: enabledCount, all: all.length })}`}
              </span>
              {cliState && (
                <span
                  role="img"
                  aria-label={t(`aiConnections.state_${cliState}`)}
                  title={t(`aiConnections.state_${cliState}`)}
                  className={cn(
                    "size-2 shrink-0 rounded-full",
                    cliState === "ready" ? "bg-success" : "bg-danger",
                  )}
                />
              )}
            </span>
          </span>
        </Button>
        {connection.provider !== "azure" && (
          <Button
            variant="toolbar"
            size="icon-compact"
            type="button"
            className={iconButton}
            aria-label={t("aiConnections.refresh")}
            data-amby-tooltip={
              connection.catalogUpdatedAt
                ? `${t("aiConnections.refresh")}\n${t("aiConnections.catalogUpdated", {
                    time: new Date(connection.catalogUpdatedAt).toLocaleString(),
                  })}`
                : t("aiConnections.refresh")
            }
            disabled={busy || (connection.method !== "api" && !status?.signedIn)}
            onClick={() => void refresh()}
          >
            {busy ? <Spinner className="text-inherit" /> : <RefreshCw className="size-4" />}
          </Button>
        )}
        <IconButton
          size="icon-compact"
          type="button"
          className={cn(iconButton, params && "bg-surface-hover text-fg")}
          label={t("aiConnections.parameters")}
          aria-expanded={params}
          onClick={() => {
            setOpen(true)
            setParams((value) => !value)
          }}
        >
          <Settings2 className="size-4" />
        </IconButton>
        <IconButton
          size="icon-compact"
          type="button"
          className={cn(iconButton, "hover:bg-danger/10 hover:text-danger")}
          label={t("aiConnections.remove")}
          disabled={busy}
          onClick={() => void remove()}
        >
          <Trash2 className="size-4" />
        </IconButton>
      </div>
      <div className={open ? "space-y-3 border-t border-line p-3" : "hidden"}>
        {error && <NoticeLine role="alert" text={error} />}
        {needsAction && cli && status && (
          <div className="space-y-2 rounded-lg bg-surface-sunken/40 p-3 text-xs">
            <p>
              {t(
                !status.installed
                  ? `aiConnections.${cli.name}Missing`
                  : !status.supported
                    ? `aiConnections.${cli.name}Unsupported`
                    : `aiConnections.${cli.name}SignedOut`,
              )}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              {(!status.installed || !status.supported) && (
                <>
                  <Button
                    variant={null}
                    size={null}
                    type="button"
                    className={cn(
                      button,
                      "h-auto min-w-0 shrink text-left whitespace-normal font-normal",
                    )}
                    onClick={() => void openWebAddress(cli.installUrl)}
                  >
                    {t("aiConnections.install")}
                  </Button>
                  <Button
                    variant={null}
                    size={null}
                    type="button"
                    className={cn(
                      button,
                      "h-auto min-w-0 shrink text-left whitespace-normal font-normal",
                    )}
                    onClick={() =>
                      void navigator.clipboard
                        .writeText(cli.installCommand)
                        .then(() => setCopied(true))
                    }
                  >
                    {t(copied ? "aiConnections.copied" : "aiConnections.copyCommand")}
                  </Button>
                  <code className="text-fg-muted">{cli.installCommand}</code>
                </>
              )}
              {status.supported && !status.signedIn && (
                <Button
                  variant={null}
                  size={null}
                  type="button"
                  className={cn(
                    button,
                    "h-auto min-w-0 shrink text-left whitespace-normal font-normal",
                  )}
                  disabled={login}
                  onClick={signIn}
                >
                  {t(cli.name === "claude" ? "aiConnections.claudeSignIn" : "aiConnections.signIn")}
                </Button>
              )}
              {login && (
                <Button
                  variant={null}
                  size={null}
                  type="button"
                  className={cn(
                    button,
                    "h-auto min-w-0 shrink text-left whitespace-normal font-normal",
                  )}
                  onClick={() => {
                    loginCancelled.current = true
                    void cli.cancel()
                  }}
                >
                  {t("aiConnections.cancel")}
                </Button>
              )}
              <Button
                variant={null}
                size={null}
                type="button"
                className={cn(
                  button,
                  "h-auto min-w-0 shrink text-left whitespace-normal font-normal",
                )}
                onClick={() => void check()}
              >
                {t("aiConnections.check")}
              </Button>
            </div>
          </div>
        )}
        {params && (
          <div className="space-y-2 rounded-lg bg-surface-sunken/40 p-3">
            <label className="block text-xs">
              {t("aiConnections.name")}
              <input
                className={field}
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </label>
            {connection.method === "api" && (
              <>
                <label className="block text-xs">
                  {t("aiConnections.endpoint")}
                  <input
                    className={field}
                    value={url}
                    placeholder={findProvider(connection.provider)?.defaultBaseUrl}
                    onChange={(event) => setUrl(event.target.value)}
                  />
                </label>
                {findProvider(connection.provider)?.needsKey && (
                  <label className="block text-xs">
                    {t("aiConnections.key")}
                    <input
                      className={field}
                      type="password"
                      autoComplete="off"
                      placeholder={t("aiConnections.keyHint")}
                      value={key}
                      onChange={(event) => setKey(event.target.value)}
                    />
                  </label>
                )}
              </>
            )}
            {cli && (
              <p className="text-xs text-fg-muted">{t(`aiConnections.${cli.name}Isolation`)}</p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button
                variant={null}
                size={null}
                type="button"
                className={cn(
                  button,
                  "h-auto min-w-0 shrink text-left whitespace-normal font-normal",
                )}
                disabled={busy}
                onClick={() => void save()}
              >
                {t("aiConnections.save")}
              </Button>
              {cli && status?.signedIn && (
                <Button
                  variant={null}
                  size={null}
                  type="button"
                  className={cn(
                    button,
                    "h-auto min-w-0 shrink text-left whitespace-normal font-normal",
                  )}
                  disabled={login}
                  onClick={signOut}
                >
                  {t("aiConnections.signOut")}
                </Button>
              )}
              {cli && !needsAction && (
                <Button
                  variant={null}
                  size={null}
                  type="button"
                  className={cn(
                    button,
                    "h-auto min-w-0 shrink text-left whitespace-normal font-normal",
                  )}
                  onClick={() => void check()}
                >
                  {t("aiConnections.check")}
                </Button>
              )}
            </div>
          </div>
        )}
        {connection.provider === "azure" && (
          <p className="text-xs text-fg-muted">{t("aiConnections.azureHint")}</p>
        )}
        {all.length > 6 && (
          <input
            className={field}
            aria-label={t("aiConnections.search")}
            placeholder={t("aiConnections.search")}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        )}
        {all.length === 0 && hiddenModels.length === 0 && !needsAction && (
          <p className="text-xs text-fg-muted">
            {busy ? t("aiConnections.loading") : t("aiConnections.empty")}
          </p>
        )}
        {models.length > 0 &&
          (() => {
            const canReorder = !busy && !query && models.length > 1
            const byId = new Map(models.map((model) => [model.id, model]))
            const displayModels =
              canReorder &&
              dragOrder &&
              dragOrder.length === models.length &&
              dragOrder.every((id) => byId.has(id))
                ? dragOrder.map((id) => byId.get(id)!)
                : models
            const commitDragOrder = () => {
              const nextOrder = dragOrderRef.current
              setDragOrder(null)
              if (!nextOrder || !canReorder) return
              void commit(
                (previous) => reorderAiModels(previous, connection.id, nextOrder),
                // The failed save is already reported by the settings window
                // (emitSettingsSaveError); nothing more to do here.
              ).catch(() => {})
            }
            return (
              <Reorder.Group
                axis="y"
                values={displayModels.map((model) => model.id)}
                onReorder={(nextOrder) => {
                  if (canReorder) setDragOrder(nextOrder)
                }}
                className="ai-models-scroll -ml-3 -mr-2 max-h-72 divide-y divide-line/60 overflow-y-auto"
                title={t("aiConnections.catalogHint")}
              >
                {displayModels.map((model) => (
                  <ReorderableRow
                    key={model.id}
                    value={model.id}
                    disabled={!canReorder}
                    dragLabel={t("aiConnections.dragModel", { model: model.label })}
                    onMove={(direction) => {
                      void commit(
                        (previous) => moveAiModel(previous, model.id, direction),
                        // The failed save is already reported by the settings window
                        // (emitSettingsSaveError); nothing more to do here.
                      ).catch(() => {})
                    }}
                    onDropped={commitDragOrder}
                    className="gap-1 px-3 py-1.5 text-sm"
                  >
                    <ProviderIcon
                      providerId={connection.provider}
                      modelId={model.model}
                      kind={
                        connection.method === "api" && canAddLocalAiModel(connection)
                          ? "local"
                          : "cloud"
                      }
                      className="mr-1.5 text-fg-muted"
                    />
                    <span className="min-w-0 flex-1 truncate">
                      {model.label}
                      {!model.available && (
                        <span className="text-xs text-fg-muted">
                          {" "}
                          · {t("aiConnections.unavailable")}
                        </span>
                      )}
                    </span>
                    <Button
                      variant={null}
                      size="icon-xs"
                      type="button"
                      className={cn(
                        cn(
                          "rounded p-1 hover:bg-surface-hover disabled:opacity-25",
                          settings.baseModelId === model.id ? "text-warning-fg" : "text-fg-muted",
                        ),
                        "size-auto",
                      )}
                      aria-pressed={settings.baseModelId === model.id}
                      aria-label={t("aiConnections.baseModel", { model: model.label })}
                      data-amby-tooltip={t("aiConnections.baseModelHint")}
                      disabled={busy || !model.enabled}
                      onClick={() => {
                        // The failed save is already reported by the settings window
                        // (emitSettingsSaveError); nothing more to do here.
                        void commit((previous) => setBaseAiModel(previous, model.id)).catch(
                          () => {},
                        )
                      }}
                    >
                      <Star
                        className={cn(
                          "size-3.5",
                          settings.baseModelId === model.id && "fill-current",
                        )}
                      />
                    </Button>
                    <IconButton
                      variant={null}
                      size="icon-xs"
                      type="button"
                      className="rounded p-1 text-fg-muted hover:bg-surface-hover hover:text-fg disabled:opacity-25 size-auto"
                      label={t("aiConnections.hideModel", { model: model.label })}
                      disabled={busy}
                      onClick={() => {
                        // The failed save is already reported by the settings window
                        // (emitSettingsSaveError); nothing more to do here.
                        void commit((previous) => setAiModelHidden(previous, model.id, true)).catch(
                          () => {},
                        )
                      }}
                    >
                      <EyeOff className="size-3.5" />
                    </IconButton>
                    <Switch
                      className="ml-1"
                      aria-label={t("aiConnections.enabled", { model: model.label })}
                      checked={model.enabled}
                      disabled={busy}
                      onCheckedChange={(enabled) => {
                        // The failed save is already reported by the settings window
                        // (emitSettingsSaveError); nothing more to do here.
                        void commit((previous) =>
                          setAiModelEnabled(previous, model.id, enabled),
                        ).catch(() => {})
                      }}
                    />
                  </ReorderableRow>
                ))}
              </Reorder.Group>
            )
          })()}
        {hiddenModels.length > 0 && (
          <div className="border-t border-line/60 pt-2">
            <Button
              variant="toolbar"
              size={null}
              type="button"
              aria-expanded={showHidden}
              onClick={() => setShowHidden((value) => !value)}
              className="gap-1.5 px-1 py-0.5 text-xs h-auto min-w-0 shrink text-left whitespace-normal justify-start font-normal"
            >
              {showHidden ? (
                <ChevronDown className="size-3.5 shrink-0" aria-hidden="true" />
              ) : (
                <ChevronRight className="size-3.5 shrink-0" aria-hidden="true" />
              )}
              <span>{t("aiConnections.hiddenModels", { count: hiddenModels.length })}</span>
            </Button>
            {showHidden && (
              <div className="mt-1.5 divide-y divide-line/60">
                {hiddenModels.map((model) => (
                  <div
                    key={model.id}
                    className="flex items-center gap-2 py-1.5 text-xs text-fg-muted"
                  >
                    <ProviderIcon
                      providerId={connection.provider}
                      modelId={model.model}
                      kind={
                        connection.method === "api" && canAddLocalAiModel(connection)
                          ? "local"
                          : "cloud"
                      }
                      className="shrink-0 opacity-60"
                    />
                    <span className="min-w-0 flex-1 truncate">{model.label}</span>
                    <IconButton
                      variant={null}
                      size="icon-xs"
                      type="button"
                      className="rounded p-1 text-fg-muted hover:bg-surface-hover hover:text-fg disabled:opacity-25 size-auto"
                      label={t("aiConnections.showModel", { model: model.label })}
                      disabled={busy}
                      onClick={() => {
                        // The failed save is already reported by the settings window
                        // (emitSettingsSaveError); nothing more to do here.
                        void commit((previous) =>
                          setAiModelHidden(previous, model.id, false),
                        ).catch(() => {})
                      }}
                    >
                      <Eye className="size-3.5" />
                    </IconButton>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
        {canAddLocalAiModel(connection) && (
          <div className="flex gap-2">
            <input
              className={field}
              aria-label={t("aiConnections.modelId")}
              placeholder={t("aiConnections.modelId")}
              value={custom}
              onChange={(event) => setCustom(event.target.value)}
            />
            <Button
              variant={null}
              size={null}
              type="button"
              className={cn(
                button,
                "h-auto min-w-0 shrink text-left whitespace-normal font-normal",
              )}
              disabled={busy || !custom.trim()}
              onClick={() => {
                try {
                  // Reject a bad or duplicate id here, before anything is queued.
                  addLocalAiModel(current.current.settings, connection.id, custom, custom)
                  void commit((previous) =>
                    addLocalAiModel(previous, connection.id, custom, custom),
                  )
                    .then(() => setCustom(""))
                    // The failed save is already reported by the settings window
                    // (emitSettingsSaveError); nothing more to do here.
                    .catch(() => {})
                } catch {
                  setError(t("aiConnections.invalid"))
                }
              }}
            >
              {t("aiConnections.addLocal")}
            </Button>
          </div>
        )}
      </div>
    </section>
  )
}
