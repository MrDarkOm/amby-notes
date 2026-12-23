import * as React from "react"
import { useTranslation } from "react-i18next"
import { ArrowLeft, ExternalLink, RotateCw } from "lucide-react"
import { IconButton } from "@/components/ui/icon-button"
import { Input } from "@/components/ui/input"
import { isEnterKey, isComposingKeyEvent } from "@/lib/keyboard"
import { openWebAddress } from "@/lib/storage"
import { logger } from "@/lib/logger"
import { readWebViewStatus, type WebViewStatus } from "@/lib/storage/web-view"
import { useVaultStore } from "../use-vault-store"
import { findCovering, watchPlacement } from "./overlay-occlusion"
import { typedAddress, webTabAddress } from "./web-tab"
import { commandWebView, hasWebView, hideWebView, showWebView } from "./web-view-sessions"

const STATUS_INTERVAL_MS = 400

/**
 * The toolbar and the empty rectangle the native page is laid over. The rectangle keeps a small
 * margin, so pane dividers beside it can still be grabbed.
 */
export function WebTabPage({ tab }: { tab: { key: string; fileId: string } }) {
  const { t } = useTranslation()
  const start = webTabAddress(tab.fileId)
  const { key, fileId } = tab
  const frame = React.useRef<HTMLDivElement>(null)
  const sync = React.useRef<() => void>(() => undefined)
  const [status, setStatus] = React.useState<WebViewStatus | null>(null)
  const [draft, setDraft] = React.useState<string | null>(null)
  const [wanted, setWanted] = React.useState(start)
  const [invalid, setInvalid] = React.useState(false)
  const [broken, setBroken] = React.useState(false)
  const failed = broken || Boolean(status?.failed)
  const failedRef = React.useRef(failed)
  failedRef.current = failed

  React.useEffect(() => {
    const element = frame.current
    if (!element) return
    const target = { key, fileId }
    sync.current = () => {
      const rect = element.getBoundingClientRect()
      const free =
        !failedRef.current &&
        // A vault switch destroys every view; the old tab must not make a new one meanwhile.
        !useVaultStore.getState().switching &&
        rect.width > 1 &&
        rect.height > 1 &&
        !findCovering(element)
      const bounds = free ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height } : null
      void showWebView(target, start, bounds).catch(() => setBroken(true))
    }
    const stop = watchPlacement(element, () => sync.current())
    return () => {
      stop()
      sync.current = () => undefined
      hideWebView(target)
    }
  }, [key, fileId, start])

  React.useEffect(() => {
    sync.current()
  }, [failed])

  React.useEffect(() => {
    let live = true
    const timer = window.setInterval(() => {
      // Also catches a change that no observer reports, such as a style driven by CSS alone.
      sync.current()
      if (!hasWebView(key)) return
      void readWebViewStatus(key)
        .then((next) => {
          if (live && next) setStatus(next)
        })
        // The next tick asks again.
        .catch(() => logger.debug("web_tab.call_failed", {}))
    }, STATUS_INTERVAL_MS)
    return () => {
      live = false
      window.clearInterval(timer)
    }
  }, [key])

  const address = draft ?? (failed ? wanted : (status?.address ?? wanted))

  const load = (next: string) => {
    setWanted(next)
    setStatus(null)
    setBroken(false)
    void commandWebView(key, { action: "load", address: next }).catch(() => setInvalid(true))
  }

  const submit = () => {
    const next = typedAddress(draft ?? address)
    setInvalid(!next)
    if (!next) return
    setDraft(null)
    load(next)
  }

  return (
    <div className="amby-web-tab">
      <div className="amby-web-tab-bar">
        <IconButton
          label={t("webTab.back")}
          disabled={!status?.canGoBack}
          onClick={() => void commandWebView(key, { action: "back" })}
        >
          <ArrowLeft aria-hidden="true" />
        </IconButton>
        <IconButton
          label={t("webTab.reload")}
          // A page that never arrived has nothing to reload: ask for the address again.
          onClick={() => (failed ? load(wanted) : void commandWebView(key, { action: "reload" }))}
        >
          <RotateCw aria-hidden="true" />
        </IconButton>
        <Input
          className="amby-web-tab-address"
          aria-label={t("webTab.address")}
          aria-invalid={invalid}
          spellCheck={false}
          autoCapitalize="off"
          value={address}
          onFocus={(event) => event.currentTarget.select()}
          onChange={(event) => {
            setInvalid(false)
            setDraft(event.target.value)
          }}
          onBlur={() => !invalid && setDraft(null)}
          onKeyDown={(event) => {
            if (isEnterKey(event) && !isComposingKeyEvent(event)) submit()
          }}
        />
        <IconButton
          label={t("webTab.openInBrowser")}
          onClick={() => {
            const current = typedAddress(status?.address ?? wanted)
            if (current) void openWebAddress(current).catch(() => setInvalid(true))
          }}
        >
          <ExternalLink aria-hidden="true" />
        </IconButton>
      </div>
      {invalid ? (
        <p className="amby-web-tab-note" role="alert">
          {t("webTab.invalidAddress")}
        </p>
      ) : null}
      <div ref={frame} className="amby-web-tab-frame">
        {failed ? (
          <p className="amby-web-tab-note" role="alert">
            {t("webTab.loadFailed")}
          </p>
        ) : null}
      </div>
    </div>
  )
}
