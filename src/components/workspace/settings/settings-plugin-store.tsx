import {
  Check,
  Download,
  ExternalLink,
  Link2,
  Power,
  RefreshCw,
  Search,
  Settings2,
  Store,
  Trash2,
} from "lucide-react"
import { useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/primitives"
import { Switch } from "@/components/ui/switch"
import { prepareGithubReadme } from "@/lib/modules/package-manager/readme-html"
import {
  loadPluginStoreDetails,
  loadReadmeImage,
  type PluginStoreDetails,
} from "@/lib/modules/package-manager/store-details"
import { openWebAddress } from "@/lib/storage"
import { errorType, logger } from "@/lib/logger"
import { cn } from "@/lib/utils"

import { ModuleSettingsIcon } from "./module-settings-layout"

export type StoreItemAction =
  "install" | "update" | "installed" | "download" | "incompatible" | "installing" | "updating"

/** One plugin as the store shows it; the parent owns install/update state and actions. */
export interface StoreItem {
  id: string
  name: string
  description: string
  author: string
  repo: string
  community: boolean
  iconId: string | null
  installed: boolean
  installedVersion?: string
  availableVersion?: string
  action: StoreItemAction
  actionDisabled: boolean
  onAction: () => void
  /** Installed plugins only: whether it runs in this workspace, and its actions. */
  enabled?: boolean
  onToggleEnabled?: () => void
  onRemove?: () => void
  authorUrl?: string
}

type DetailsState =
  { status: "loading" } | { status: "ready"; details: PluginStoreDetails } | { status: "failed" }

export function PluginStoreBrowser({
  items,
  communityEmpty,
  submitUrl,
  onOpenInstalled,
  header,
}: {
  header?: ReactNode
  items: StoreItem[]
  communityEmpty: boolean
  submitUrl: string
  onOpenInstalled: (id: string) => void
}) {
  const { t } = useTranslation()
  const [search, setSearch] = useState("")
  const [officialOnly, setOfficialOnly] = useState(false)
  const [installedOnly, setInstalledOnly] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(null)

  const query = search.trim().toLocaleLowerCase()
  const visible = useMemo(
    () =>
      items.filter(
        (item) =>
          (!officialOnly || !item.community) &&
          (!installedOnly || item.installed) &&
          [item.name, item.description, item.author, item.repo].some((value) =>
            value?.toLocaleLowerCase().includes(query),
          ),
      ),
    [items, officialOnly, installedOnly, query],
  )
  const selected = visible.find((item) => item.id === selectedId) ?? visible[0] ?? null

  return (
    <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,2fr)_minmax(0,3fr)] md:grid-cols-[220px_minmax(0,1fr)]">
      <aside className="flex min-h-0 flex-col border-r border-line p-2">
        {header}
        <div className="space-y-2 border-b border-line px-1 pb-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-fg-muted" />
            <Input
              type="search"
              className="amby-inset-icon-input h-8 pl-8 text-xs md:text-xs"
              value={search}
              onChange={(event) => setSearch(event.currentTarget.value)}
              aria-label={t("settings.plugins.search")}
              placeholder={t("settings.plugins.search")}
            />
          </div>
          <label className="flex items-center justify-between gap-2 text-xs text-fg">
            {t("settings.plugins.officialOnly")}
            <Switch
              checked={officialOnly}
              onCheckedChange={setOfficialOnly}
              aria-label={t("settings.plugins.officialOnly")}
            />
          </label>
          <label className="flex items-center justify-between gap-2 text-xs text-fg">
            {t("settings.plugins.installedOnly")}
            <Switch
              checked={installedOnly}
              onCheckedChange={setInstalledOnly}
              aria-label={t("settings.plugins.installedOnly")}
            />
          </label>
          <p className="text-2xs text-fg-muted" role="status">
            {t("settings.plugins.storeCount", { count: visible.length })}
          </p>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto pt-2">
          {visible.length > 0 ? (
            <ul className="space-y-1.5">
              {visible.map((item) => (
                <li key={item.id}>
                  <Button
                    type="button"
                    variant={null}
                    size={null}
                    aria-current={item.id === selected?.id ? "true" : undefined}
                    className={cn(
                      "block h-auto w-full whitespace-normal rounded-lg border border-transparent px-3 py-2.5 text-left font-normal hover:bg-fg/[0.04]",
                      item.id === selected?.id && "border-line bg-fg/[0.06]",
                    )}
                    onClick={() => setSelectedId(item.id)}
                  >
                    <span className="flex flex-wrap items-center gap-1.5">
                      <span className="text-ui font-medium text-fg">{item.name}</span>
                      {item.installed && (
                        <Badge tone="accent" className="rounded px-1.5 text-3xs">
                          {t("settings.plugins.installedBadge")}
                        </Badge>
                      )}
                    </span>
                    <span className="mt-0.5 block text-2xs text-fg-muted">
                      {item.author}
                      {item.community ? "" : ` · ${t("settings.plugins.officialBadge")}`}
                    </span>
                    {item.description && (
                      <span className="mt-1 line-clamp-2 block text-xs text-fg-muted">
                        {item.description}
                      </span>
                    )}
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-2 py-6 text-center text-xs text-fg-muted">
              {t("settings.plugins.noSearchResults")}
            </p>
          )}
          {communityEmpty && !query && !officialOnly && !installedOnly && (
            <p className="flex flex-wrap items-center gap-x-1.5 px-2 pt-3 text-2xs text-fg-muted">
              <span>{t("settings.plugins.storeCommunityEmptyTitle")}</span>
              <span aria-hidden="true">·</span>
              <Button
                variant="link"
                size={null}
                type="button"
                className="h-auto gap-1 text-2xs font-normal"
                onClick={() => void openWebAddress(submitUrl)}
              >
                {t("settings.plugins.storeCommunitySubmitLink")}
                <ExternalLink className="size-3" />
              </Button>
            </p>
          )}
        </div>
      </aside>
      <section className="min-h-0 overflow-y-auto">
        {selected ? (
          <PluginStoreDetailsPane
            key={selected.id}
            item={selected}
            onOpenInstalled={onOpenInstalled}
          />
        ) : (
          <p className="p-8 text-center text-xs text-fg-muted">
            {t("settings.plugins.storeSelectPlugin")}
          </p>
        )}
      </section>
    </div>
  )
}

function PluginStoreDetailsPane({
  item,
  onOpenInstalled,
}: {
  item: StoreItem
  onOpenInstalled: (id: string) => void
}) {
  const { t, i18n } = useTranslation()
  const [state, setState] = useState<DetailsState>({ status: "loading" })
  const [attempt, setAttempt] = useState(0)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), 2000)
    return () => window.clearTimeout(timer)
  }, [copied])

  useEffect(() => {
    let current = true
    setState({ status: "loading" })
    loadPluginStoreDetails(item.repo).then(
      (details) => current && setState({ status: "ready", details }),
      () => current && setState({ status: "failed" }),
    )
    return () => {
      current = false
    }
  }, [item.repo, attempt])

  const readmeHtml = useMemo(
    () =>
      state.status === "ready" && state.details.readmeHtml
        ? prepareGithubReadme(state.details.readmeHtml, item.repo)
        : null,
    [state, item.repo],
  )
  const updatedAt = state.status === "ready" ? state.details.updatedAt : null
  const packageSize = state.status === "ready" ? state.details.packageSize : null
  const readmeRef = useRef<HTMLDivElement>(null)

  // Images arrive as data: URLs from the desktop backend; the alt text stays until then.
  useEffect(() => {
    const root = readmeRef.current
    if (!root || !readmeHtml) return
    let current = true
    for (const image of Array.from(
      root.querySelectorAll<HTMLImageElement>("img[data-readme-src]"),
    )) {
      const address = image.dataset.readmeSrc
      if (!address) continue
      loadReadmeImage(address).then(
        (dataUrl) => {
          if (current) image.src = dataUrl
        },
        () => {
          if (current) image.dataset.readmeFailed = ""
        },
      )
    }
    return () => {
      current = false
    }
  }, [readmeHtml])
  const version = item.availableVersion ?? item.installedVersion

  const openReadmeLink = (event: MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement
    const link = target.closest<HTMLAnchorElement>("a[data-readme-link]")
    const anchor = target.closest<HTMLElement>("[data-readme-anchor]")
    if (!link && !anchor) return
    event.preventDefault()
    if (link) {
      void openWebAddress(link.href)
      return
    }
    const id = anchor?.dataset.readmeAnchor ?? ""
    const heading = Array.from(readmeRef.current?.querySelectorAll<HTMLElement>("[id]") ?? []).find(
      (element) => element.id === id || element.id === `user-content-${id}`,
    )
    heading?.scrollIntoView({ block: "start" })
  }

  return (
    <div className="space-y-5 px-4 py-5 md:px-6">
      <div className="flex items-start gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-fg/5 text-fg-muted">
          {item.iconId ? (
            <ModuleSettingsIcon id={item.iconId} className="size-5" />
          ) : (
            <Store className="size-5" />
          )}
        </span>
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-base font-semibold text-fg">{item.name}</h3>
            <Badge className="rounded bg-fg/10 px-1.5 text-3xs">
              {t(
                item.community
                  ? "settings.plugins.thirdPartyBadge"
                  : "settings.plugins.officialBadge",
              )}
            </Badge>
            {item.installed && (
              <Badge tone="accent" className="rounded px-1.5 text-3xs">
                {t("settings.plugins.installedBadge")}
              </Badge>
            )}
          </div>
          {item.description && <p className="text-xs text-fg-muted">{item.description}</p>}
        </div>
      </div>

      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-xs">
        {version && (
          <>
            <dt className="text-fg-muted">{t("settings.plugins.detailsVersion")}</dt>
            <dd className="text-fg">
              {item.installedVersion &&
              item.availableVersion &&
              item.installedVersion !== item.availableVersion
                ? t("settings.plugins.detailsVersionInstalled", {
                    version: item.availableVersion,
                    installed: item.installedVersion,
                  })
                : `v${version}`}
            </dd>
          </>
        )}
        <dt className="text-fg-muted">{t("settings.plugins.detailsAuthor")}</dt>
        <dd className="text-fg">{item.author}</dd>
        <dt className="text-fg-muted">{t("settings.plugins.detailsRepository")}</dt>
        <dd className="min-w-0">
          <Button
            variant="link"
            size={null}
            type="button"
            className="h-auto max-w-full gap-1 text-xs font-normal"
            onClick={() => void openWebAddress(`https://github.com/${item.repo}`)}
          >
            <span className="truncate">{item.repo}</span>
            <ExternalLink className="size-3 shrink-0" />
          </Button>
        </dd>
        {packageSize !== null && (
          <>
            <dt className="text-fg-muted">{t("settings.plugins.detailsSize")}</dt>
            <dd className="text-fg">{formatBytes(packageSize, i18n.language)}</dd>
          </>
        )}
        {updatedAt && (
          <>
            <dt className="text-fg-muted">{t("settings.plugins.detailsUpdated")}</dt>
            <dd className="text-fg">
              <span title={new Date(updatedAt).toLocaleString(i18n.language)}>
                {formatRelative(updatedAt, i18n.language)}
              </span>
            </dd>
          </>
        )}
      </dl>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant={item.action === "update" ? "default" : item.installed ? "outline" : "default"}
          size="sm"
          disabled={item.actionDisabled}
          onClick={item.onAction}
        >
          {item.action === "install" || item.action === "download" ? (
            <Download className="size-3.5" />
          ) : item.action === "installed" ? (
            <Check className="size-3.5" />
          ) : null}
          {t(`settings.plugins.${item.action}`)}
        </Button>
        {item.installed && (
          <Button variant="outline" size="sm" onClick={() => onOpenInstalled(item.id)}>
            <Settings2 className="size-3.5" />
            {t("settings.plugins.openPluginSettings")}
          </Button>
        )}
        {item.onToggleEnabled && (
          <Button variant="outline" size="sm" onClick={item.onToggleEnabled}>
            <Power className="size-3.5" />
            <StableLabel
              shown={
                item.enabled ? "settings.plugins.disablePlugin" : "settings.plugins.enablePlugin"
              }
              labels={["settings.plugins.enablePlugin", "settings.plugins.disablePlugin"]}
            />
          </Button>
        )}
        {item.onRemove && (
          <Button
            variant="outline"
            size="sm"
            className="text-danger hover:bg-danger/10 hover:text-danger"
            onClick={item.onRemove}
          >
            <Trash2 className="size-3.5" />
            {t("settings.plugins.remove")}
          </Button>
        )}
        <Button
          variant="outline"
          size="sm"
          onClick={() =>
            void navigator.clipboard
              .writeText(`https://github.com/${item.repo}`)
              .then(() => setCopied(true))
              // The label simply stays "Share link": there is nothing to recover, and the
              // address is also shown in the Repository row.
              .catch((failure: unknown) =>
                logger.debug("modules.plugin_link_copy_failed", { errorType: errorType(failure) }),
              )
          }
        >
          {copied ? <Check className="size-3.5" /> : <Link2 className="size-3.5" />}
          <StableLabel
            shown={copied ? "settings.plugins.linkCopied" : "settings.plugins.shareLink"}
            labels={["settings.plugins.shareLink", "settings.plugins.linkCopied"]}
          />
        </Button>
        {item.authorUrl && (
          <Button variant="outline" size="sm" onClick={() => void openWebAddress(item.authorUrl!)}>
            <ExternalLink className="size-3.5" />
            {t("settings.plugins.authorLink")}
          </Button>
        )}
      </div>

      <div className="border-t border-line pt-4">
        {state.status === "loading" ? (
          <p className="text-xs text-fg-muted" role="status">
            {t("settings.plugins.readmeLoading")}
          </p>
        ) : state.status === "failed" ? (
          <p className="flex flex-wrap items-center gap-2 text-xs text-fg-muted">
            {t("settings.plugins.readmeFailed")}
            <Button variant="outline" size="sm" onClick={() => setAttempt((n) => n + 1)}>
              <RefreshCw className="size-3.5" />
              {t("settings.plugins.readmeRetry")}
            </Button>
          </p>
        ) : readmeHtml ? (
          <div
            ref={readmeRef}
            className="amby-plugin-readme"
            onClick={openReadmeLink}
            // GitHub's sanitized rendering, cleaned again by prepareGithubReadme.
            dangerouslySetInnerHTML={{ __html: readmeHtml }}
          />
        ) : (
          <p className="text-xs text-fg-muted">{t("settings.plugins.readmeMissing")}</p>
        )}
      </div>
    </div>
  )
}

function formatRelative(iso: string, language: string): string {
  const then = new Date(iso).getTime()
  if (Number.isNaN(then)) return iso
  const seconds = Math.round((then - Date.now()) / 1000)
  const units: [Intl.RelativeTimeFormatUnit, number][] = [
    ["year", 31_536_000],
    ["month", 2_592_000],
    ["day", 86_400],
    ["hour", 3_600],
    ["minute", 60],
  ]
  const format = new Intl.RelativeTimeFormat(language, { numeric: "auto" })
  for (const [unit, size] of units) {
    if (Math.abs(seconds) >= size) return format.format(Math.round(seconds / size), unit)
  }
  return format.format(0, "minute")
}

function formatBytes(bytes: number, language: string): string {
  const units = ["byte", "kilobyte", "megabyte"] as const
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  return new Intl.NumberFormat(language, {
    style: "unit",
    unit: units[unit],
    unitDisplay: "short",
    maximumFractionDigits: unit === 0 ? 0 : 1,
  }).format(value)
}

/** A button label that keeps the width of its longest variant, so toggling it never moves the
    buttons after it to another line. */
function StableLabel({ shown, labels }: { shown: string; labels: string[] }) {
  const { t } = useTranslation()
  return (
    <span className="inline-grid">
      {labels.map((key) => (
        <span
          key={key}
          aria-hidden={key === shown ? undefined : true}
          className={cn("col-start-1 row-start-1", key !== shown && "invisible")}
        >
          {t(key)}
        </span>
      ))}
    </span>
  )
}
