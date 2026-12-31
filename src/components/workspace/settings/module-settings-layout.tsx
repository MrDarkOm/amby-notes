import { Badge } from "@/components/ui/primitives"
import { Button } from "@/components/ui/button"
import type { ComponentType, ReactNode } from "react"
import { useTranslation } from "react-i18next"
import {
  Blocks,
  Bot,
  Calendar,
  Clock3,
  Cloud,
  Database,
  Feather,
  Files,
  GitBranch,
  Globe,
  Layout,
  PenTool,
  Star,
  Tags,
} from "lucide-react"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Switch } from "@/components/ui/switch"
import { toShortModuleId } from "@/lib/modules/types"
import { cn } from "@/lib/utils"
import { CompositeNoteIcon } from "@/themes/composite-note-icon"
import { isModuleAvailable, type ModuleDef } from "../modules"

const MODULE_ICONS: Record<string, ComponentType<{ className?: string }>> = {
  tags: Tags,
  favorites: Star,
  databases: Database,
  history: Clock3,
  links: GitBranch,
  graph: GitBranch,
  sync: Cloud,
  ai: Bot,
  excalidraw: PenTool,
  canvas: Layout,
  supernotes: CompositeNoteIcon,
  creative: Feather,
  templates: Files,
  daily: Calendar,
  browser: Globe,
}

export function ModuleSettingsIcon({ id, className }: { id: string; className?: string }) {
  const Icon = MODULE_ICONS[id] ?? Blocks
  return <Icon className={className} />
}

export function ModuleMessage({ title, description }: { title: string; description: string }) {
  return (
    <div className="rounded-lg border border-dashed border-line px-5 py-8 text-center">
      <p className="text-ui font-medium text-fg">{title}</p>
      <p className="mx-auto mt-1 max-w-md text-2xs leading-5 text-fg-muted">{description}</p>
    </div>
  )
}

export function ModuleSettingsLayout({
  controls,
  list,
  footer,
  details,
}: {
  controls: ReactNode
  list: ReactNode
  footer?: ReactNode
  details: ReactNode
}) {
  return (
    // The list column is pinned on the left at a fixed width, whatever the window size. Its
    // placement is set inline so that stylesheets a plugin brings cannot move it.
    <div className="min-h-0 flex-1" style={{ display: "flex", flexDirection: "row" }}>
      <aside
        className={cn(
          "border-r border-line p-2",
          footer ? "flex min-h-0 flex-col overflow-y-auto" : "overflow-y-auto",
        )}
        style={{ order: 0, flex: "0 0 220px", width: 220 }}
      >
        {controls}
        {footer ? <div className="min-h-12 flex-1 overflow-y-auto">{list}</div> : list}
        {footer}
      </aside>
      <section className="flex min-h-0 min-w-0 flex-col" style={{ order: 1, flex: "1 1 0%" }}>
        <ScrollArea className="min-h-0 flex-1 [&_[data-radix-scroll-area-viewport]>div]:block!">
          <div className="px-4 pb-6 pt-4 sm:px-5">{details}</div>
        </ScrollArea>
      </section>
    </div>
  )
}

export function ModuleSettingsList({
  entries,
  activeModules,
  selectedId,
  onSelectedChange,
  onToggle,
  experimental,
  busy = false,
  itemStatus,
  itemLabel,
  itemBadge,
  itemDisabled,
  itemToggleHidden,
}: {
  entries: ModuleDef[]
  activeModules: string[]
  selectedId: string | undefined
  onSelectedChange: (id: string) => void
  onToggle: (module: ModuleDef, enabled: boolean) => void
  experimental?: Parameters<typeof isModuleAvailable>[1]
  busy?: boolean
  /** Optional status label shown instead of an on/off switch (e.g. "Needs download"). */
  itemStatus?: (module: ModuleDef) => string | null
  /** Optional display label override for dynamically installed plugins without locale keys. */
  itemLabel?: (module: ModuleDef) => string
  /** Optional quiet badge (e.g. "Third-party") shown alongside the module title. */
  itemBadge?: (module: ModuleDef) => string | null
  /** Optional per-item switch disable predicate (e.g. when third-party plugins are globally off). */
  itemDisabled?: (module: ModuleDef) => boolean
  itemToggleHidden?: (module: ModuleDef) => boolean
}) {
  const { t } = useTranslation()
  const enabled = new Set(activeModules.map(toShortModuleId))
  return (
    <div className="grid grid-cols-1 gap-1">
      {entries.map((module) => {
        const label = itemLabel ? itemLabel(module) : t(module.labelKey)
        const badge = itemBadge?.(module) ?? null
        const isEnabled = enabled.has(module.id) || enabled.has(toShortModuleId(module.id))
        const status = itemStatus?.(module) ?? null
        const switchDisabled =
          busy ||
          Boolean(itemDisabled?.(module)) ||
          (!isEnabled && !module.plugin && !isModuleAvailable(module.id, experimental))
        return (
          <div
            key={module.id}
            className={cn(
              "flex items-center gap-1 rounded-md",
              selectedId === module.id ? "bg-surface-hover text-fg" : "hover:bg-surface-hover/50",
            )}
          >
            <Button
              variant={null}
              size={null}
              type="button"
              onClick={() => onSelectedChange(module.id)}
              className="min-w-0 flex-1 shrink justify-start px-2 py-2 text-left text-sm/[inherit] font-normal"
            >
              <ModuleSettingsIcon id={module.id} className="size-4 shrink-0 text-fg-muted" />
              {/* A badge with no room beside the name goes under it: the name wraps at words. */}
              <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5">
                <span className="min-w-0 max-w-full whitespace-normal break-words text-ui text-fg">
                  {label}
                </span>
                {badge && <Badge className="shrink-0 rounded px-1.5 text-3xs">{badge}</Badge>}
              </span>
            </Button>
            {status ? (
              <Badge className="mr-2 shrink-0 rounded px-1.5 text-2xs font-normal">{status}</Badge>
            ) : !itemToggleHidden?.(module) ? (
              <Switch
                className="mr-2"
                checked={isEnabled}
                disabled={switchDisabled}
                onCheckedChange={(next) => onToggle(module, next)}
                aria-label={label}
              />
            ) : null}
          </div>
        )
      })}
    </div>
  )
}
