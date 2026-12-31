"use client"

import * as React from "react"
import {
  Calendar,
  ChevronDown,
  ChevronRight,
  Database,
  FileText,
  Files,
  FolderPlus,
  Globe,
  LayoutGrid,
  PenLine,
  Plus,
  Puzzle,
} from "lucide-react"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { logger } from "@/lib/logger"
import {
  useCreateSections,
  useEmptyTabSections,
  type CreateSectionDropdownGroup,
  type CreateSectionOption,
  type CreateSectionProvider,
} from "@/lib/modules/host"
import { operationErrorCode } from "@/lib/operation-errors"
import { listNoteTemplates, type NoteTemplate } from "@/lib/storage"
import { usePluginActionContextStore } from "./plugin-action-context"
import { useWebTabStore } from "./web-tab/web-tab-store"

export interface NewItemActionsProps {
  onCreateNote: () => void
  onCreateFolder: () => void
  onCreateCanvas: () => void
  onCreateSketch: () => void
  onCreateDatabase?: () => void
  /** A note from a template; offered in a submenu while the Templates module is on. */
  onCreateFromTemplate?: (templateName?: string) => void
  /** Today's note; offered beneath the note while the Daily notes module is on. */
  onCreateDaily?: () => void
  canCreateDatabase?: boolean
  canvasEnabled?: boolean
  sketchEnabled?: boolean
}

export interface NewItemMenuProps extends NewItemActionsProps {
  children: React.ReactNode
  side?: "top" | "bottom" | "left" | "right"
  align?: "start" | "center" | "end"
  sideOffset?: number
  /** Return false to prevent opening (for example, to prompt for a vault first). */
  onBeforeOpen?: () => boolean
}

export interface NewItemModalProps extends NewItemActionsProps {
  open: boolean
  onClose: () => void
}

interface ResolvedGroupedEntry {
  groupKey: string
  meta: CreateSectionDropdownGroup
  items: CreateSectionOption[]
}

interface ResolvedCreateSection {
  section: CreateSectionProvider
  directOptions: CreateSectionOption[]
  groupedEntries: ResolvedGroupedEntry[]
  totalCount: number
}

/** The action of the Workshop that creates nothing, only opens it. */
const OPEN_WORKSHOP_ACTION = "workshop"
const MAX_INLINE_PLUGIN_OPTIONS = 2
const MAX_ROOT_PLUGIN_SUBMENUS = 3
const MAX_MENU_TEMPLATES = 12

const SUBMENU_CONTENT_CLASS =
  "w-60 max-w-72 max-h-[min(26rem,var(--radix-dropdown-menu-content-available-height))] overflow-y-auto border-line bg-surface-overlay text-fg"

const MUTED_LABEL_CLASS = "px-2 py-1 text-xs font-medium text-fg-subtle"

const MODAL_ROW_CLASS =
  "flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm text-fg outline-hidden hover:bg-surface-hover focus-visible:bg-surface-hover"

function resolvePluginSections(
  sections: CreateSectionProvider[],
  standingOptions: (sectionId: string) => CreateSectionOption[],
): ResolvedCreateSection[] {
  const resolved: ResolvedCreateSection[] = []
  for (const section of sections) {
    const own = section.getOptions().map((option) => ({
      ...option,
      onSelect: () => option.onSelect(usePluginActionContextStore.getState().context ?? undefined),
    }))
    const options = own.length > 0 ? own : standingOptions(section.id)
    if (options.length === 0) continue
    const dropdownGroups = section.dropdownGroups ?? {}
    const directOptions = options.filter(
      (option) => !option.group || !(option.group in dropdownGroups),
    )
    const groupedEntries = Object.entries(dropdownGroups)
      .map(([groupKey, meta]) => ({
        groupKey,
        meta,
        items: options.filter((option) => option.group === groupKey),
      }))
      .filter((entry) => entry.items.length > 0)
    const totalCount =
      directOptions.length + groupedEntries.reduce((sum, entry) => sum + entry.items.length, 0)
    if (totalCount === 0) continue
    resolved.push({ section, directOptions, groupedEntries, totalCount })
  }
  return resolved
}

/**
 * The sections of the plugins. A plugin may know what it can create only while its panel is open
 * (the Workshop did before 0.0.3); until then its section offers the actions it shows in an empty tab.
 */
function usePluginSections(): ResolvedCreateSection[] {
  const { t } = useTranslation()
  const sections = useCreateSections()
  const emptyTabSections = useEmptyTabSections()
  const ready = usePluginActionContextStore((state) => state.context !== null)
  return resolvePluginSections(sections, (sectionId) =>
    ready
      ? (emptyTabSections.find((entry) => entry.id === sectionId)?.actions ?? [])
          .filter((action) => action.id !== OPEN_WORKSHOP_ACTION)
          .map((action) => ({
            id: action.id,
            icon: action.icon,
            title: t(action.labelKey),
            onSelect: () => {
              const { context } = usePluginActionContextStore.getState()
              if (context) action.run(context)
            },
          }))
      : [],
  )
}

function useMenuTemplates(open: boolean, enabled: boolean): NoteTemplate[] {
  const [templates, setTemplates] = React.useState<NoteTemplate[]>([])

  React.useEffect(() => {
    if (!open || !enabled) return
    let active = true
    listNoteTemplates()
      .then((items) => {
        if (active) setTemplates(items.slice(0, MAX_MENU_TEMPLATES))
      })
      .catch((error: unknown) => {
        // Browser dev fallback has no templates runtime; the submenu still offers the full dialog.
        logger.debug("templates.menu_list_skipped", { failureCode: operationErrorCode(error) })
        if (active) setTemplates([])
      })
    return () => {
      active = false
    }
  }, [enabled, open])

  return enabled ? templates : []
}

function useCoreItems({
  onCreateFolder,
  onCreateCanvas,
  onCreateSketch,
  onCreateDatabase,
  canCreateDatabase = false,
  canvasEnabled = true,
  sketchEnabled = true,
}: Pick<
  NewItemActionsProps,
  | "onCreateFolder"
  | "onCreateCanvas"
  | "onCreateSketch"
  | "onCreateDatabase"
  | "canCreateDatabase"
  | "canvasEnabled"
  | "sketchEnabled"
>) {
  const { t } = useTranslation()
  // What a switched-off module would create is not offered at all.
  return [
    {
      id: "folder",
      icon: FolderPlus,
      label: t("newItem.folder"),
      desc: t("newItem.folderDesc"),
      run: onCreateFolder,
    },
    canvasEnabled
      ? {
          id: "canvas",
          icon: LayoutGrid,
          label: t("newItem.canvas"),
          desc: t("newItem.canvasDesc"),
          run: onCreateCanvas,
        }
      : null,
    sketchEnabled
      ? {
          id: "sketch",
          icon: PenLine,
          label: t("newItem.sketch"),
          desc: t("newItem.sketchDesc"),
          run: onCreateSketch,
        }
      : null,
    canCreateDatabase && onCreateDatabase
      ? {
          id: "database",
          icon: Database,
          label: t("newItem.database"),
          desc: t("newItem.databaseDesc"),
          run: onCreateDatabase,
        }
      : null,
  ].filter((item) => item !== null)
}

function PluginSectionMenuItems({
  resolved,
  includeHeader = false,
}: {
  resolved: ResolvedCreateSection
  includeHeader?: boolean
}) {
  const { t } = useTranslation()
  const { section, directOptions, groupedEntries } = resolved
  const SectionIcon = section.icon
  return (
    <>
      {includeHeader && (
        <DropdownMenuLabel className={`${MUTED_LABEL_CLASS} flex items-center gap-1.5`}>
          <SectionIcon className="size-3.5 shrink-0 text-fg-subtle" />
          <span className="truncate">{t(section.titleKey)}</span>
        </DropdownMenuLabel>
      )}
      {directOptions.map(({ id, dataId, icon: Icon, title, hint, onSelect }) => (
        <DropdownMenuItem
          key={id}
          title={hint}
          data-new-item={dataId ?? `${section.id}:${id}`}
          onSelect={() => onSelect()}
        >
          <Icon className="size-4 shrink-0" />
          <span className="truncate">{title}</span>
        </DropdownMenuItem>
      ))}
      {groupedEntries.map(({ groupKey, meta, items }, groupIndex) => (
        <React.Fragment key={groupKey}>
          {(directOptions.length > 0 || groupIndex > 0) && <DropdownMenuSeparator />}
          <DropdownMenuLabel
            className={MUTED_LABEL_CLASS}
            data-new-item={meta.dataId ?? `${section.id}:${groupKey}`}
          >
            {t(meta.labelKey)}
          </DropdownMenuLabel>
          {items.map(({ id, dataId, icon: Icon, title, hint, onSelect }) => (
            <DropdownMenuItem
              key={id}
              title={hint}
              data-new-item={dataId ?? `${section.id}:${id}`}
              onSelect={() => onSelect()}
            >
              <Icon className="size-4 shrink-0" />
              <span className="truncate">{title}</span>
            </DropdownMenuItem>
          ))}
        </React.Fragment>
      ))}
    </>
  )
}

/**
 * Lightweight Notion-style context menu anchored to a Create button.
 * Templates live in a submenu; plugin sections stay inline only for 1–2 simple options and
 * otherwise fold into per-plugin submenus (overflowing into "More plugins" past three plugins).
 */
export function NewItemMenu({
  children,
  side = "top",
  align = "start",
  sideOffset = 6,
  onBeforeOpen,
  onCreateNote,
  onCreateFolder,
  onCreateCanvas,
  onCreateSketch,
  onCreateDatabase,
  onCreateFromTemplate,
  onCreateDaily,
  canCreateDatabase = false,
  canvasEnabled = true,
  sketchEnabled = true,
}: NewItemMenuProps) {
  const { t } = useTranslation()
  const [open, setOpen] = React.useState(false)
  const openWebPage = useWebTabStore((state) => state.openWebPage)
  const webPageSelected = React.useRef(false)
  const templates = useMenuTemplates(open, Boolean(onCreateFromTemplate))
  const coreItems = useCoreItems({
    onCreateFolder,
    onCreateCanvas,
    onCreateSketch,
    onCreateDatabase,
    canCreateDatabase,
    canvasEnabled,
    sketchEnabled,
  })
  const resolvedSections = usePluginSections()

  const handleOpenChange = (next: boolean) => {
    if (next && onBeforeOpen && !onBeforeOpen()) return
    setOpen(next)
  }

  const inlineSinglePlugin =
    resolvedSections.length === 1 &&
    resolvedSections[0].groupedEntries.length === 0 &&
    resolvedSections[0].directOptions.length <= MAX_INLINE_PLUGIN_OPTIONS

  const rootSubmenuSections = inlineSinglePlugin
    ? []
    : resolvedSections.length > MAX_ROOT_PLUGIN_SUBMENUS
      ? resolvedSections.slice(0, MAX_ROOT_PLUGIN_SUBMENUS - 1)
      : resolvedSections

  const overflowSections =
    !inlineSinglePlugin && resolvedSections.length > MAX_ROOT_PLUGIN_SUBMENUS
      ? resolvedSections.slice(MAX_ROOT_PLUGIN_SUBMENUS - 1)
      : []

  return (
    <DropdownMenu open={open} onOpenChange={handleOpenChange}>
      <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
      <DropdownMenuContent
        side={side}
        align={align}
        sideOffset={sideOffset}
        collisionPadding={8}
        onCloseAutoFocus={(event) => {
          if (!webPageSelected.current) return
          webPageSelected.current = false
          const createWebPage = useWebTabStore.getState().openWebPage
          if (!createWebPage) return
          event.preventDefault()
          createWebPage()
        }}
        className="w-(--radix-dropdown-menu-trigger-width) max-w-72 min-w-60 border-line bg-surface-overlay text-fg"
      >
        <DropdownMenuItem
          data-new-item="note"
          title={t("newItem.noteDesc")}
          onSelect={() => onCreateNote()}
        >
          <FileText className="size-4 shrink-0" />
          <span className="truncate">{t("newItem.note")}</span>
        </DropdownMenuItem>

        {openWebPage && (
          <DropdownMenuItem
            data-new-item="web"
            onSelect={() => {
              webPageSelected.current = true
            }}
          >
            <Globe className="size-4 shrink-0" />
            <span className="truncate">{t("webTab.tab")}</span>
          </DropdownMenuItem>
        )}

        {onCreateDaily && (
          <DropdownMenuItem data-new-item="daily" onSelect={() => onCreateDaily()}>
            <Calendar className="size-4 shrink-0" />
            <span className="truncate">{t("newItem.daily")}</span>
          </DropdownMenuItem>
        )}

        {onCreateFromTemplate && (
          <DropdownMenuSub>
            <DropdownMenuSubTrigger data-new-item="template">
              <Files className="size-4 shrink-0" />
              <span className="truncate">{t("newItem.template")}</span>
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent collisionPadding={8} className={SUBMENU_CONTENT_CLASS}>
              {templates.map((tpl) => (
                <DropdownMenuItem
                  key={tpl.path}
                  data-new-item={`template:${tpl.name}`}
                  onSelect={() => onCreateFromTemplate(tpl.name)}
                >
                  <FileText className="size-4 shrink-0" />
                  <span className="truncate">{tpl.name}</span>
                </DropdownMenuItem>
              ))}
              {templates.length > 0 && <DropdownMenuSeparator />}
              <DropdownMenuItem
                data-new-item="template-all"
                className="text-fg-muted"
                onSelect={() => onCreateFromTemplate()}
              >
                <Plus className="size-4 shrink-0" />
                <span className="truncate">{t("newItem.allTemplates")}</span>
              </DropdownMenuItem>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        )}

        {coreItems.length > 0 && (
          <>
            <DropdownMenuSeparator />
            {coreItems.map(({ id, icon: Icon, label, desc, run }) => (
              <DropdownMenuItem key={id} data-new-item={id} title={desc} onSelect={() => run()}>
                <Icon className="size-4 shrink-0" />
                <span className="truncate">{label}</span>
              </DropdownMenuItem>
            ))}
          </>
        )}

        {inlineSinglePlugin && (
          <>
            <DropdownMenuSeparator />
            <PluginSectionMenuItems resolved={resolvedSections[0]} includeHeader />
          </>
        )}

        {rootSubmenuSections.length > 0 && (
          <>
            <DropdownMenuSeparator />
            {rootSubmenuSections.map((resolved) => {
              const SectionIcon = resolved.section.icon
              return (
                <DropdownMenuSub key={resolved.section.id}>
                  <DropdownMenuSubTrigger data-new-item={`section:${resolved.section.id}`}>
                    <SectionIcon className="size-4 shrink-0" />
                    <span className="truncate">{t(resolved.section.titleKey)}</span>
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent collisionPadding={8} className={SUBMENU_CONTENT_CLASS}>
                    <PluginSectionMenuItems resolved={resolved} />
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
              )
            })}
            {overflowSections.length > 0 && (
              <DropdownMenuSub>
                <DropdownMenuSubTrigger data-new-item="section:more-plugins">
                  <Puzzle className="size-4 shrink-0" />
                  <span className="truncate">{t("newItem.morePlugins")}</span>
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent collisionPadding={8} className={SUBMENU_CONTENT_CLASS}>
                  {overflowSections.map((resolved, index) => (
                    <React.Fragment key={resolved.section.id}>
                      {index > 0 && <DropdownMenuSeparator />}
                      <PluginSectionMenuItems resolved={resolved} includeHeader />
                    </React.Fragment>
                  ))}
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            )}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * Fallback centered menu dialog when "Create" is opened programmatically without a trigger button.
 * Uses the same compact menu rows and collapsible subsections as `NewItemMenu`.
 */
export function NewItemModal({
  open,
  onClose,
  onCreateNote,
  onCreateFolder,
  onCreateCanvas,
  onCreateSketch,
  onCreateDatabase,
  onCreateFromTemplate,
  onCreateDaily,
  canCreateDatabase = false,
  canvasEnabled = true,
  sketchEnabled = true,
}: NewItemModalProps) {
  const { t } = useTranslation()
  const openWebPage = useWebTabStore((state) => state.openWebPage)
  const webPageSelected = React.useRef(false)
  const templates = useMenuTemplates(open, Boolean(onCreateFromTemplate))
  const coreItems = useCoreItems({
    onCreateFolder,
    onCreateCanvas,
    onCreateSketch,
    onCreateDatabase,
    canCreateDatabase,
    canvasEnabled,
    sketchEnabled,
  })
  const resolvedSections = usePluginSections()
  const [expanded, setExpanded] = React.useState<Record<string, boolean>>({})

  React.useEffect(() => {
    if (!open) setExpanded({})
  }, [open])

  const run = (action: () => void) => {
    onClose()
    action()
  }

  const toggle = (key: string) => {
    setExpanded((prev) => ({ ...prev, [key]: !prev[key] }))
  }

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent
        showCloseButton={false}
        // As in the menu: the page is opened once the dialog is gone, so that neither its focus
        // trap nor its focus return takes the focus away from the address bar.
        onCloseAutoFocus={(event) => {
          if (!webPageSelected.current) return
          webPageSelected.current = false
          event.preventDefault()
          useWebTabStore.getState().openWebPage?.()
        }}
        className="w-[calc(100vw-2rem)] max-w-xs gap-0 border-line bg-surface-overlay p-1.5 text-fg shadow-3"
      >
        <DialogHeader className="sr-only">
          <DialogTitle>{t("newItem.title")}</DialogTitle>
        </DialogHeader>
        <div className="flex max-h-[75vh] flex-col gap-0.5 overflow-y-auto">
          <Button
            variant={null}
            size={null}
            type="button"
            data-new-item="note"
            title={t("newItem.noteDesc")}
            onClick={() => run(onCreateNote)}
            className={MODAL_ROW_CLASS}
          >
            <FileText className="size-4 shrink-0 text-fg-muted" />
            <span className="truncate">{t("newItem.note")}</span>
          </Button>

          {openWebPage && (
            <Button
              variant={null}
              size={null}
              type="button"
              data-new-item="web"
              onClick={() => {
                webPageSelected.current = true
                onClose()
              }}
              className={MODAL_ROW_CLASS}
            >
              <Globe className="size-4 shrink-0 text-fg-muted" />
              <span className="truncate">{t("webTab.tab")}</span>
            </Button>
          )}

          {onCreateDaily && (
            <Button
              variant={null}
              size={null}
              type="button"
              data-new-item="daily"
              onClick={() => run(onCreateDaily)}
              className={MODAL_ROW_CLASS}
            >
              <Calendar className="size-4 shrink-0 text-fg-muted" />
              <span className="truncate">{t("newItem.daily")}</span>
            </Button>
          )}

          {onCreateFromTemplate && (
            <>
              <Button
                variant={null}
                size={null}
                type="button"
                data-new-item="template"
                aria-expanded={Boolean(expanded.templates)}
                onClick={() => toggle("templates")}
                className={MODAL_ROW_CLASS}
              >
                <Files className="size-4 shrink-0 text-fg-muted" />
                <span className="min-w-0 flex-1 truncate">{t("newItem.template")}</span>
                {expanded.templates ? (
                  <ChevronDown className="size-3.5 shrink-0 text-fg-subtle" />
                ) : (
                  <ChevronRight className="size-3.5 shrink-0 text-fg-subtle" />
                )}
              </Button>
              {expanded.templates && (
                <div className="flex flex-col gap-0.5 pl-4">
                  {templates.map((tpl) => (
                    <Button
                      variant={null}
                      size={null}
                      key={tpl.path}
                      type="button"
                      data-new-item={`template:${tpl.name}`}
                      onClick={() => run(() => onCreateFromTemplate(tpl.name))}
                      className={MODAL_ROW_CLASS}
                    >
                      <FileText className="size-4 shrink-0 text-fg-muted" />
                      <span className="truncate">{tpl.name}</span>
                    </Button>
                  ))}
                  <Button
                    variant={null}
                    size={null}
                    type="button"
                    data-new-item="template-all"
                    onClick={() => run(() => onCreateFromTemplate())}
                    className={`${MODAL_ROW_CLASS} text-fg-muted`}
                  >
                    <Plus className="size-4 shrink-0 text-fg-muted" />
                    <span className="truncate">{t("newItem.allTemplates")}</span>
                  </Button>
                </div>
              )}
            </>
          )}

          {coreItems.length > 0 && (
            <>
              <div className="my-1 h-px bg-line" />
              {coreItems.map(({ id, icon: Icon, label, desc, run: action }) => (
                <Button
                  variant={null}
                  size={null}
                  key={id}
                  type="button"
                  data-new-item={id}
                  title={desc}
                  onClick={() => run(action)}
                  className={MODAL_ROW_CLASS}
                >
                  <Icon className="size-4 shrink-0 text-fg-muted" />
                  <span className="truncate">{label}</span>
                </Button>
              ))}
            </>
          )}

          {resolvedSections.length > 0 && (
            <>
              <div className="my-1 h-px bg-line" />
              {resolvedSections.map(({ section, directOptions, groupedEntries }) => {
                const SectionIcon = section.icon
                const isOpen = Boolean(expanded[section.id])
                return (
                  <React.Fragment key={section.id}>
                    <Button
                      variant={null}
                      size={null}
                      type="button"
                      data-new-item={`section:${section.id}`}
                      aria-expanded={isOpen}
                      onClick={() => toggle(section.id)}
                      className={MODAL_ROW_CLASS}
                    >
                      <SectionIcon className="size-4 shrink-0 text-fg-muted" />
                      <span className="min-w-0 flex-1 truncate">{t(section.titleKey)}</span>
                      {isOpen ? (
                        <ChevronDown className="size-3.5 shrink-0 text-fg-subtle" />
                      ) : (
                        <ChevronRight className="size-3.5 shrink-0 text-fg-subtle" />
                      )}
                    </Button>
                    {isOpen && (
                      <div className="flex flex-col gap-0.5 pl-4">
                        {directOptions.map(({ id, dataId, icon: Icon, title, hint, onSelect }) => (
                          <Button
                            variant={null}
                            size={null}
                            key={id}
                            type="button"
                            title={hint}
                            data-new-item={dataId ?? `${section.id}:${id}`}
                            onClick={() => run(onSelect)}
                            className={MODAL_ROW_CLASS}
                          >
                            <Icon className="size-4 shrink-0 text-fg-muted" />
                            <span className="truncate">{title}</span>
                          </Button>
                        ))}
                        {groupedEntries.map(({ groupKey, meta, items }) => (
                          <React.Fragment key={groupKey}>
                            <div
                              className={MUTED_LABEL_CLASS}
                              data-new-item={meta.dataId ?? `${section.id}:${groupKey}`}
                            >
                              {t(meta.labelKey)}
                            </div>
                            {items.map(({ id, dataId, icon: Icon, title, hint, onSelect }) => (
                              <Button
                                variant={null}
                                size={null}
                                key={id}
                                type="button"
                                title={hint}
                                data-new-item={dataId ?? `${section.id}:${id}`}
                                onClick={() => run(onSelect)}
                                className={MODAL_ROW_CLASS}
                              >
                                <Icon className="size-4 shrink-0 text-fg-muted" />
                                <span className="truncate">{title}</span>
                              </Button>
                            ))}
                          </React.Fragment>
                        ))}
                      </div>
                    )}
                  </React.Fragment>
                )
              })}
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
