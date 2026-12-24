import type * as React from "react"
import i18n from "@/lib/i18n"
import { errorType, logger } from "@/lib/logger"
import type { PanelDef, PanelRenderProps, Side } from "./panel-types"
import { PluginApiError } from "./plugin-error"
import { pluginScopedId } from "./plugin-ids"
import type { PanelContributionRegistry, TabKindRegistry } from "./registries"
import type { TabRenderHost } from "./sdk"
import type { TabTarget } from "./tab-types"

type Icon = React.ComponentType<{ className?: string }>

export interface PluginPanel {
  /** Unique inside the plugin. The place on the dock is saved under it, so do not rename it. */
  id: string
  /** Read each time it is shown, so a function can answer in the current language. */
  title: string | (() => string)
  icon: Icon
  /** The dock where the button appears first; people can move or hide it. "right" when omitted. */
  side?: Side
  render: (props: PanelRenderProps) => React.ReactNode
}

export interface PluginTab {
  /** Unique inside the plugin. */
  id: string
  /** The name of the tab for a `key`; `host.onRetitleTab` changes it later. */
  title: string | ((key: string) => string)
  icon?: Icon
  /** `key` is what the plugin gave to `open`, or an empty string. */
  render: (key: string, host: TabRenderHost) => React.ReactNode
}

export interface PluginTabOpenOptions {
  /** Tells apart several tabs of one kind, such as an id of a report. Up to 512 characters. */
  key?: string
  /** Leave the current tab as it is. */
  newTab?: boolean
}

/** What the workspace does for plugins that ask from outside a panel or a tab. */
export interface PluginWorkspaceService {
  openTab: (target: TabTarget, newTab: boolean) => void
  openPanel: (panelId: PanelDef["id"]) => void
}

const MAX_TAB_KEY = 512

/** A plugin that throws while it names itself must not break the window that asks. */
function safeTitle(moduleId: string, fallback: string, read: () => string): string {
  try {
    return String(read()) || fallback
  } catch (error) {
    logger.warn("module_host.title_failed", { moduleId, errorType: errorType(error) })
    return fallback
  }
}

function requireRender(value: { id: string; render: unknown }): void {
  if (typeof value.render !== "function") {
    throw new PluginApiError("invalidArgument", `"${value.id}" has no render()`)
  }
}

export function registerPluginPanel(
  registry: PanelContributionRegistry,
  moduleId: string,
  panel: PluginPanel,
  render: PanelDef["render"],
): () => void {
  const id = pluginScopedId(moduleId, panel.id)
  requireRender(panel)
  if (registry.getPanel(id)) {
    throw new PluginApiError("invalidArgument", `Panel "${panel.id}" is already registered`)
  }
  const { title } = panel
  return registry.register(
    {
      id,
      labelKey: id,
      title: () =>
        safeTitle(moduleId, panel.id, () => (typeof title === "function" ? title() : title)),
      icon: panel.icon,
      kind: "view",
      side: panel.side === "left" ? "left" : "right",
      render,
    },
    moduleId,
  )
}

function tabFileId(kind: string, key: string): string {
  try {
    return `plugin:${kind}/${encodeURIComponent(key)}`
  } catch {
    // A lone surrogate cannot be encoded.
    throw new PluginApiError("invalidArgument", "Invalid key of a tab")
  }
}

/** Null when the id is not one of this kind of tab. */
function tabKeyOf(kind: string, fileId: string): string | null {
  const prefix = tabFileId(kind, "")
  if (!fileId.startsWith(prefix)) return null
  try {
    return decodeURIComponent(fileId.slice(prefix.length))
  } catch {
    // Not an id this module made.
    return null
  }
}

export function registerPluginTab(
  registry: TabKindRegistry,
  moduleId: string,
  tab: PluginTab,
  render: (key: string, host: TabRenderHost) => React.ReactNode,
): () => void {
  const kind = pluginScopedId(moduleId, tab.id)
  requireRender(tab)
  if (registry.get(kind)) {
    throw new PluginApiError("invalidArgument", `Tab "${tab.id}" is already registered`)
  }
  const { icon } = tab
  return registry.register(
    {
      kind,
      isVirtual: true,
      resolveHistoryTarget: (fileId) => {
        const key = tabKeyOf(kind, fileId)
        return key === null ? null : { kind, fileId, title: pluginTabTitle(moduleId, tab, key) }
      },
      getTabIcon: () => (icon ? { Icon: icon } : null),
      render: (host) => render(tabKeyOf(kind, host.tab.fileId) ?? "", host),
    },
    moduleId,
  )
}

function pluginTabTitle(moduleId: string, { id, title }: PluginTab, key: string): string {
  return safeTitle(moduleId, id, () => (typeof title === "function" ? title(key) : title))
}

export interface PluginSurfaceGate {
  moduleId: string
  panels: PanelContributionRegistry
  tabKinds: TabKindRegistry
  getWorkspace: () => PluginWorkspaceService | null
  /** Aborted when the plugin is turned off. */
  lifetime: AbortSignal
}

function workspaceOf(gate: PluginSurfaceGate): PluginWorkspaceService {
  if (gate.lifetime.aborted) throw new PluginApiError("cancelled", "The plugin was turned off")
  const workspace = gate.getWorkspace()
  if (!workspace) throw new PluginApiError("unavailable", "No workspace is open")
  return workspace
}

export function openPluginPanel(gate: PluginSurfaceGate, id: string): void {
  const panelId = pluginScopedId(gate.moduleId, id)
  const workspace = workspaceOf(gate)
  if (!gate.panels.getPanel(panelId)) {
    throw new PluginApiError("invalidArgument", `Panel "${id}" is not registered`)
  }
  workspace.openPanel(panelId)
}

export function openPluginTab(
  gate: PluginSurfaceGate,
  id: string,
  options: PluginTabOpenOptions = {},
): void {
  const kind = pluginScopedId(gate.moduleId, id)
  const key = options.key ?? ""
  if (typeof key !== "string" || key.length > MAX_TAB_KEY) {
    throw new PluginApiError("invalidArgument", "Invalid key of a tab")
  }
  const workspace = workspaceOf(gate)
  const target = gate.tabKinds.get(kind)?.resolveHistoryTarget?.(tabFileId(kind, key), i18n.t)
  if (!target) throw new PluginApiError("invalidArgument", `Tab "${id}" is not registered`)
  workspace.openTab(target, options.newTab === true)
}
