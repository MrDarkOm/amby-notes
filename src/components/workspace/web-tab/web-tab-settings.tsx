import * as React from "react"
import { useTranslation } from "react-i18next"
import { X } from "lucide-react"
import { AmbySelect } from "@/components/ui/amby-select"
import { Button } from "@/components/ui/button"
import { IconButton } from "@/components/ui/icon-button"
import { Switch } from "@/components/ui/switch"
import { confirm, type ConfirmOptions } from "@/lib/confirm"
import { confirmations } from "@/lib/confirmations"
import { errorType, logger } from "@/lib/logger"
import {
  clearWebData,
  listWebHistory,
  removeWebHistory,
  setWebHistoryRecording,
  type WebData,
  type WebHistory,
  type WebHistoryEntry,
} from "@/lib/storage/web-view"
import { NoticeLine } from "../notices/notice-line"
import { Row } from "../settings/settings-common"
import { useOverlaysStore } from "../use-overlays-store"
import { useSettingsStore } from "../use-settings-store"
import { WEB_SEARCH_ENGINES } from "./web-tab"
import { useWebTabStore } from "./web-tab-store"

/** A button that asks, clears a part of the web tabs' store and says how that ended. */
function ClearRow({
  what,
  label,
  help,
  action,
  question,
}: {
  what: WebData
  label: string
  help: string
  action: string
  question: () => ConfirmOptions
}) {
  const { t } = useTranslation()
  const [state, setState] = React.useState<"idle" | "busy" | "cleared" | "failed">("idle")
  const clear = async () => {
    if (!(await confirm(question()))) return
    setState("busy")
    try {
      await clearWebData(what)
      setState("cleared")
    } catch (error) {
      logger.warn("web_tab.call_failed", { errorType: errorType(error) })
      setState("failed")
    }
  }
  return (
    <Row
      label={label}
      help={help}
      hint={
        state === "cleared" ? (
          <span role="status">{t("webTab.settings.cleared")}</span>
        ) : state === "failed" ? (
          <NoticeLine role="alert" text={t("webTab.settings.clearFailed")} />
        ) : undefined
      }
    >
      <Button variant="outline" size="sm" disabled={state === "busy"} onClick={() => void clear()}>
        {action}
      </Button>
    </Row>
  )
}

/** The visited pages of this computer, with the switch that stops recording them. */
function HistoryList() {
  const { t, i18n } = useTranslation()
  const openWebPage = useWebTabStore((state) => state.openWebPage)
  const [history, setHistory] = React.useState<WebHistory | null>(null)
  const [problem, setProblem] = React.useState<"read" | "save" | null>(null)
  const when = React.useMemo(
    () => new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium", timeStyle: "short" }),
    [i18n.language],
  )

  const load = React.useCallback(async () => {
    try {
      setHistory(await listWebHistory())
      setProblem(null)
    } catch (error) {
      logger.warn("web_tab.call_failed", { errorType: errorType(error) })
      setHistory(null)
      setProblem("read")
    }
  }, [])
  React.useEffect(() => void load(), [load])

  const change = async (call: () => Promise<void>) => {
    try {
      await call()
    } catch (error) {
      logger.warn("web_tab.call_failed", { errorType: errorType(error) })
      setProblem("save")
      return
    }
    await load()
  }

  const open = (entry: WebHistoryEntry) => {
    useOverlaysStore.getState().setSettingsOpen(false)
    openWebPage?.(entry.address)
  }

  const clearAll = async () => {
    if (await confirm(confirmations.clearWebHistory())) await change(() => removeWebHistory(null))
  }

  const entries = history?.entries ?? []
  return (
    <>
      <div className="divide-y divide-line rounded-lg border border-line">
        <Row
          label={t("webTab.settings.recordHistory")}
          help={t("webTab.settings.recordHistoryHint")}
        >
          <Switch
            checked={history?.record ?? false}
            disabled={!history}
            aria-label={t("webTab.settings.recordHistory")}
            onCheckedChange={(next) => void change(() => setWebHistoryRecording(next))}
          />
        </Row>
        <Row
          label={t("webTab.settings.history")}
          hint={
            problem ? (
              <NoticeLine
                role="alert"
                text={t(
                  problem === "read"
                    ? "webTab.settings.historyFailed"
                    : "webTab.settings.saveFailed",
                )}
              />
            ) : history && entries.length === 0 ? (
              t("webTab.settings.historyEmpty")
            ) : undefined
          }
        >
          <Button
            variant="outline"
            size="sm"
            disabled={history !== null && entries.length === 0}
            onClick={() => void clearAll()}
          >
            {t("webTab.settings.clearHistory")}
          </Button>
        </Row>
      </div>
      {entries.length > 0 && (
        <ul className="divide-y divide-line rounded-lg border border-line">
          {entries.map((entry) => {
            const title = entry.title || entry.address
            return (
              <li key={entry.id} className="flex items-center gap-2 py-1 pl-2 pr-2">
                <Button
                  variant={null}
                  size={null}
                  type="button"
                  disabled={!openWebPage}
                  onClick={() => open(entry)}
                  className="h-auto min-w-0 flex-1 shrink flex-col items-start gap-0 rounded-md px-2 py-1 text-left font-normal hover:bg-surface-hover/60"
                >
                  <span className="w-full truncate text-ui text-fg">{title}</span>
                  <span className="w-full truncate text-2xs text-fg-muted">
                    {when.format(entry.visitedAt ?? 0)} · {entry.address}
                  </span>
                </Button>
                <IconButton
                  size="icon-xs"
                  label={t("webTab.settings.removeEntry", { title })}
                  onClick={() => void change(() => removeWebHistory(entry.id))}
                >
                  <X className="size-3.5" />
                </IconButton>
              </li>
            )
          })}
        </ul>
      )}
    </>
  )
}

/** The Browser module's page in Settings → Modules. */
export function BrowserModuleSettings() {
  const { t } = useTranslation()
  const engine = useSettingsStore((state) => state.prefs.webSearchEngine)
  const [engineFailed, setEngineFailed] = React.useState(false)
  return (
    <div className="space-y-4">
      <div className="divide-y divide-line rounded-lg border border-line">
        <Row
          label={t("webTab.settings.searchEngine")}
          help={t("webTab.settings.searchEngineHint")}
          hint={
            engineFailed ? (
              <NoticeLine role="alert" text={t("webTab.settings.saveFailed")} />
            ) : undefined
          }
        >
          <AmbySelect
            className="w-44"
            aria-label={t("webTab.settings.searchEngine")}
            value={engine}
            options={WEB_SEARCH_ENGINES.map(({ id, name }) => ({ value: id, label: name }))}
            onValueChange={(value) => {
              const next = WEB_SEARCH_ENGINES.find((item) => item.id === value)
              if (!next) return
              setEngineFailed(false)
              useSettingsStore
                .getState()
                .setPrefs({ webSearchEngine: next.id })
                .catch(() => setEngineFailed(true))
            }}
          />
        </Row>
        <ClearRow
          what="siteData"
          label={t("webTab.settings.siteData")}
          help={t("webTab.settings.siteDataHint")}
          action={t("webTab.settings.clearSiteData")}
          question={confirmations.clearWebSiteData}
        />
        <ClearRow
          what="cache"
          label={t("webTab.settings.cache")}
          help={t("webTab.settings.cacheHint")}
          action={t("webTab.settings.clearCache")}
          question={confirmations.clearWebCache}
        />
      </div>
      <HistoryList />
    </div>
  )
}
