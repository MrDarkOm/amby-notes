"use client"

import { MotionIconButton } from "@/components/ui/icon-button"
import * as React from "react"
import { useTranslation } from "react-i18next"
import { userColorStyle } from "@/themes/user-color-style"
import { Input } from "@/components/ui/input"
import {
  Blocks,
  Bug,
  Check,
  FolderOpen,
  Info,
  Keyboard,
  Languages,
  Monitor,
  Palette,
  PencilLine,
  Puzzle,
  RefreshCw,
  Search,
  Sparkles,
  SwatchBook,
  GlassWater,
  Type,
  UserRound,
} from "lucide-react"

import { cn } from "@/lib/utils"
import { motionTransitions } from "@/lib/motion-config"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Switch } from "@/components/ui/switch"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { ACCENT_HEX } from "@/lib/themes"
import i18n, { SUPPORTED_LANGUAGES } from "@/lib/i18n"
import { useSettingsStore } from "./use-settings-store"
import type {
  ChangeModuleEnabled,
  SettingsNavigationTarget,
  SettingsSectionId,
} from "./settings-navigation"
import { MODULE_REGISTRY } from "./modules"
import {
  ACCENTS,
  GLASS_STYLES,
  type ContentWidth,
  type Density,
  type FontFamily,
  type GlassStyle,
  type Language,
  type ThemePref,
  type NotePagesPref,
  type ViewModePref,
} from "./app-config"
import { SHORTCUT_DEFINITIONS } from "./keyboard-shortcuts"
import {
  Row,
  selectTrigger,
  SettingsGroup,
  UpdateSettings,
  CliPathSettings,
  AboutSettings,
  ThemeLibrary,
  ShortcutsTab,
  ModulesTab,
  DataTab,
  DeleteConfirmationSetting,
  DeleteModeSetting,
  FolderClickSetting,
  SearchResults,
  DebugSettings,
} from "./settings"
import { useSettingsSaveError } from "./settings/settings-save-errors"
import { SettingsWindowFrame } from "./settings/settings-window-frame"
import { SmoothSlider } from "./settings/smooth-slider"
import { FONT_SIZE, fontScaleOf } from "@/themes/preferences"
import { SyncSettings } from "./sync/sync-settings"

const PluginsTab = React.lazy(() =>
  import("./settings/settings-plugins").then((module) => ({ default: module.PluginsTab })),
)

/** Tooltip delay on the slider: 0–2 s, and the far right end turns tooltips off (stored as -1). */
const TOOLTIP_DELAY_MAX = 2000
const TOOLTIP_DELAY_STEP = 100
const TOOLTIP_OFF = TOOLTIP_DELAY_MAX + TOOLTIP_DELAY_STEP

const SETTINGS_NAV = [
  { id: "general", labelKey: "settings.tabs.general", icon: UserRound },
  { id: "appearance", labelKey: "settings.tabs.appearance", icon: Palette },
  { id: "interface", labelKey: "settings.tabs.interface", icon: Monitor },
  { id: "editor", labelKey: "settings.tabs.editor", icon: PencilLine },
  { id: "shortcuts", labelKey: "settings.tabs.shortcuts", icon: Keyboard },
  { id: "modules", labelKey: "settings.tabs.modules", icon: Blocks },
  { id: "plugins", labelKey: "settings.tabs.plugins", icon: Puzzle },
  { id: "sync", labelKey: "settings.tabs.sync", icon: RefreshCw },
  { id: "about", labelKey: "settings.tabs.about", icon: Info },
] as const

interface SettingsDialogProps {
  open: boolean
  onOpenChange: (v: boolean) => void
  vault: string | null
  navigationTarget?: SettingsNavigationTarget | null
  activeModules: string[]
  onModuleEnabledChange: ChangeModuleEnabled
  /** The user picked or edited a preset in the settings: the app should run that one. */
  onPresetChange?: (id: string) => void
}

export function SettingsDialog({
  open,
  onOpenChange,
  vault,
  navigationTarget = null,
  activeModules,
  onModuleEnabledChange,
  onPresetChange,
}: SettingsDialogProps) {
  const { t } = useTranslation()
  const prefs = useSettingsStore((s) => s.prefs)
  const themes = useSettingsStore((s) => s.themes)
  const setPrefs = useSettingsStore((s) => s.setPrefs)
  const setThemes = useSettingsStore((s) => s.setThemes)
  const searchInputRef = React.useRef<HTMLInputElement>(null)
  const saveError = useSettingsSaveError()
  const [activeSection, setActiveSection] = React.useState<SettingsSectionId>(
    navigationTarget?.section ?? "general",
  )
  const [selectedModuleId, setSelectedModuleId] = React.useState(
    navigationTarget?.moduleId ?? MODULE_REGISTRY[0]?.id ?? "",
  )
  const [query, setQuery] = React.useState("")
  const sectionPanelRef = React.useRef<HTMLDivElement>(null)
  // All sections share one scrolling panel, so a new section starts at the top.
  React.useLayoutEffect(() => {
    sectionPanelRef.current?.scrollTo({ top: 0 })
  }, [activeSection])
  React.useEffect(() => {
    if (!navigationTarget) return
    setActiveSection(navigationTarget.section)
    if (navigationTarget.moduleId) setSelectedModuleId(navigationTarget.moduleId)
    setQuery("")
  }, [navigationTarget])

  React.useEffect(() => {
    if (!open) {
      setQuery("")
    }
  }, [open])

  const searchResults = React.useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase()
    if (!normalized) return []
    const entries: Array<{
      section: SettingsSectionId
      label: string
      description: string
      targetId?: string
    }> = [
      {
        section: "general",
        label: t("settings.groups.startup"),
        description: `${t("settings.startup.reopenLastVault")} · ${t("settings.startup.restoreSession")}`,
      },
      { section: "sync", label: t("backups.title"), description: t("backups.intro") },
      {
        section: "about",
        label: t("settings.tabs.about"),
        description: `${t("settings.updates.currentVersion")} · ${t("settings.updates.license")} · ${t("settings.updates.licenses")}`,
      },
      {
        section: "general",
        label: t("settings.groups.commandLine"),
        description: `${t("settings.cliPath.label")} · PATH · MCP · Claude Code · Codex · Cursor`,
      },
      {
        section: "about",
        label: t("settings.groups.updates"),
        description: `${t("settings.updates.autoUpdate")} · ${t("settings.updates.check")} · ${t("settings.updates.channel")}`,
      },
      {
        section: "general",
        label: t("settings.groups.workspace"),
        description: t("settings.general.confirmFileDelete"),
      },
      {
        section: "general",
        label: t("settings.appearance.language"),
        description: [
          t("settings.appearance.russian"),
          t("settings.appearance.english"),
          ...SUPPORTED_LANGUAGES.map(({ nativeName }) => nativeName),
        ].join(" · "),
      },
      {
        section: "general",
        label: t("settings.groups.data"),
        description: `${t("settings.data.location")} · ${t("settings.data.reset")}`,
      },
      {
        section: "about",
        label: t("settings.debug.groupTitle"),
        description: `${t("settings.debug.enabled")} · ${t("settings.debug.logLevel")} · ${t("settings.debug.logToFile")} · ${t("settings.debug.viewLogs")}`,
      },
      {
        section: "appearance",
        label: t("settings.appearance.themeLibrary"),
        description: `${t("settings.appearance.theme")} · ${t("settings.appearance.themeMode")} · ${t("settings.appearance.importTheme")} · ${t("settings.appearance.accent")} · ${t("settings.appearance.rainbowTree")} · ${t("settings.appearance.treeGuides")}`,
      },
      {
        section: "interface",
        label: t("settings.groups.interface"),
        description: `${t("settings.appearance.density")} · ${t("settings.interface.noteWidth")} · ${t("settings.interface.databaseWidth")} · ${t("settings.interface.tooltipDelay")}`,
      },
      {
        section: "editor",
        label: t("settings.tabs.editor"),
        description: `${t("settings.editor.defaultViewMode")} · ${t("settings.editor.autosave")} · ${t("settings.editor.notePages")}`,
      },
      {
        section: "shortcuts",
        label: t("settings.tabs.shortcuts"),
        description: SHORTCUT_DEFINITIONS.map(({ labelKey }) => t(labelKey)).join(" · "),
      },
      {
        section: "sync" as const,
        label: t("sync.title"),
        description: `${t("sync.wizard.server.address")} · ${t("sync.wizard.choice.create")} · ${t("sync.recovery.title")} · ${t("sync.connected.devices")}`,
      },
      ...MODULE_REGISTRY.map((module) => ({
        section: module.plugin ? ("plugins" as const) : ("modules" as const),
        label: t(module.labelKey),
        description: t(module.descriptionKey),
        targetId: module.id,
      })),
    ]
    return entries.filter(({ label, description }) =>
      `${label} ${description}`.toLocaleLowerCase().includes(normalized),
    )
  }, [query, t])

  return (
    <SettingsWindowFrame
      open={open}
      onOpenChange={onOpenChange}
      searchInputRef={searchInputRef}
      toolbar={
        <div className="relative w-54 max-w-full">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-fg-muted" />
          <Input
            ref={searchInputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("settings.search.placeholder")}
            aria-label={t("settings.search.placeholder")}
            className="amby-inset-icon-input h-8 min-w-0 bg-surface pl-8 text-xs dark:bg-surface"
          />
        </div>
      }
    >
      <Tabs
        value={activeSection}
        onValueChange={(value) => setActiveSection(value as SettingsSectionId)}
        data-glass-frame=""
        className="min-h-0 flex-1 flex-row gap-0 bg-surface"
      >
        <TabsList className="h-auto w-14 shrink-0 flex-col overflow-y-auto items-stretch justify-start gap-1 rounded-none bg-transparent p-2 pt-0 sm:w-60 sm:p-3 sm:pt-0">
          {saveError && (
            <p role="alert" className="mb-2 hidden px-2 text-2xs text-danger sm:block">
              {saveError}
            </p>
          )}
          {SETTINGS_NAV.map(({ id, labelKey, icon: Icon }) => (
            <TabsTrigger
              key={id}
              value={id}
              title={t(labelKey)}
              className="h-10 w-full flex-none justify-center rounded-lg px-0 text-left sm:justify-start sm:px-3 data-[state=active]:bg-surface-raised data-[state=active]:shadow-1"
            >
              <Icon className="size-4 shrink-0" />
              <span className="hidden truncate sm:inline">{t(labelKey)}</span>
            </TabsTrigger>
          ))}
        </TabsList>

        <div
          ref={sectionPanelRef}
          className={cn(
            "settings-section-panel m-3 mt-0 ml-0 min-w-0 flex-1 rounded-xl border border-line bg-panel-bg shadow-1",
            (activeSection === "modules" || activeSection === "plugins") && !query.trim()
              ? "flex flex-col overflow-hidden p-0"
              : "overflow-y-auto px-4 py-5 sm:px-7",
          )}
        >
          {query.trim() ? (
            <SearchResults
              query={query}
              results={searchResults}
              onOpen={(section, targetId) => {
                setActiveSection(section)
                if (targetId) setSelectedModuleId(targetId)
                setQuery("")
              }}
            />
          ) : (
            <>
              {/* ── General ──────────────────────────────────────────────── */}
              <TabsContent value="general" className="space-y-6">
                <SettingsGroup title={t("settings.appearance.language")} icon={Languages}>
                  <Row label={t("settings.appearance.language")}>
                    <Select
                      value={prefs.language}
                      onValueChange={(v) => setPrefs({ language: v as Language })}
                    >
                      <SelectTrigger
                        className={selectTrigger}
                        aria-label={t("settings.appearance.language")}
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {SUPPORTED_LANGUAGES.map((language) => (
                          <SelectItem
                            key={language.code}
                            value={language.code}
                            lang={language.code}
                          >
                            {language.nativeName}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Row>
                </SettingsGroup>
                <SettingsGroup title={t("settings.groups.workspace")} icon={Monitor}>
                  <DeleteModeSetting />
                  <FolderClickSetting />
                  <DeleteConfirmationSetting vault={vault} />
                </SettingsGroup>
                <SettingsGroup title={t("settings.groups.startup")} icon={Sparkles}>
                  <Row label={t("settings.startup.reopenLastVault")}>
                    <Switch
                      checked={prefs.startup.reopenLastVault}
                      onCheckedChange={(c) =>
                        setPrefs({ startup: { ...prefs.startup, reopenLastVault: c } })
                      }
                    />
                  </Row>
                  <Row label={t("settings.startup.restoreSession")}>
                    <Switch
                      checked={prefs.startup.restoreSession}
                      onCheckedChange={(c) =>
                        setPrefs({ startup: { ...prefs.startup, restoreSession: c } })
                      }
                    />
                  </Row>
                </SettingsGroup>
                <CliPathSettings vault={vault} />
                <SettingsGroup title={t("settings.groups.data")} icon={FolderOpen}>
                  <DataTab vault={vault} />
                </SettingsGroup>
              </TabsContent>

              {/* ── Appearance ───────────────────────────────────────────── */}
              <TabsContent value="appearance" className="space-y-6">
                <SettingsGroup title={t("settings.appearance.themeLibrary")} icon={Palette}>
                  <ThemeLibrary
                    selectedThemeId={prefs.theme}
                    themes={themes}
                    onSelect={(theme: ThemePref) => setPrefs({ theme })}
                    onThemesChange={setThemes}
                  />
                </SettingsGroup>
                <SettingsGroup title={t("settings.groups.glass")} icon={GlassWater}>
                  <Row
                    label={t("settings.appearance.glassEffects")}
                    hint={t("settings.appearance.glassHint")}
                    badge={t("settings.appearance.experimental")}
                  >
                    <Switch
                      aria-label={t("settings.appearance.glassEffects")}
                      checked={prefs.glassEffects}
                      onCheckedChange={(glassEffects) => setPrefs({ glassEffects })}
                    />
                  </Row>
                  <Row label={t("settings.appearance.glassStyle")}>
                    <Select
                      value={prefs.glassStyle}
                      disabled={!prefs.glassEffects}
                      onValueChange={(v) => setPrefs({ glassStyle: v as GlassStyle })}
                    >
                      <SelectTrigger
                        className={selectTrigger}
                        aria-label={t("settings.appearance.glassStyle")}
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {GLASS_STYLES.map((style) => (
                          <SelectItem key={style} value={style}>
                            {t(`settings.appearance.glassStyles.${style}`)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Row>
                </SettingsGroup>
                <SettingsGroup title={t("settings.groups.colorsEffects")} icon={SwatchBook}>
                  <Row label={t("settings.appearance.accent")}>
                    <div className="flex items-center gap-1.5">
                      {ACCENTS.map((a) => (
                        <MotionIconButton
                          variant={null}
                          size="icon-xs"
                          key={a}
                          label={t(`welcome.appearance.accents.${a}`)}
                          aria-pressed={prefs.accent === a}
                          onClick={() => setPrefs({ accent: a })}
                          style={userColorStyle({ background: ACCENT_HEX[a] })}
                          className={cn(
                            "rounded-full ring-2 ring-offset-2 ring-offset-surface focus-visible:ring-2 focus-visible:ring-focus",
                            prefs.accent === a ? "ring-fg/80" : "ring-transparent hover:ring-fg/30",
                          )}
                          initial={false}
                          animate={{ scale: prefs.accent === a ? 1.08 : 1 }}
                          whileTap={{ scale: 0.94 }}
                          transition={motionTransitions.default}
                        >
                          {prefs.accent === a && <Check className="size-3.5 text-fg-on-accent" />}
                        </MotionIconButton>
                      ))}
                    </div>
                  </Row>
                  <Row
                    label={t("settings.appearance.rainbowTree")}
                    hint={t("settings.appearance.rainbowTreeHint")}
                  >
                    <Switch
                      checked={prefs.rainbowTree}
                      onCheckedChange={(rainbowTree) => setPrefs({ rainbowTree })}
                    />
                  </Row>
                  <Row
                    label={t("settings.appearance.treeGuides")}
                    hint={t("settings.appearance.treeGuidesHint")}
                  >
                    <Switch
                      checked={prefs.treeGuides}
                      onCheckedChange={(treeGuides) => setPrefs({ treeGuides })}
                    />
                  </Row>
                </SettingsGroup>
                <SettingsGroup title={t("settings.groups.typography")} icon={Type}>
                  <Row label={t("settings.appearance.fontFamily")}>
                    <Select
                      value={prefs.fontFamily}
                      onValueChange={(fontFamily) =>
                        setPrefs({ fontFamily: fontFamily as FontFamily })
                      }
                    >
                      <SelectTrigger className={selectTrigger}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="system">
                          {t("settings.appearance.fontSystem")}
                        </SelectItem>
                        <SelectItem value="sans">{t("settings.appearance.fontSans")}</SelectItem>
                        <SelectItem value="serif">{t("settings.appearance.fontSerif")}</SelectItem>
                        <SelectItem value="mono">{t("settings.appearance.fontMono")}</SelectItem>
                      </SelectContent>
                    </Select>
                  </Row>
                  <Row label={t("settings.appearance.fontScale")}>
                    <SmoothSlider
                      value={prefs.fontSize}
                      min={FONT_SIZE.min}
                      max={FONT_SIZE.max}
                      snap={FONT_SIZE.default}
                      format={(size) => `${size}%`}
                      ariaLabel={t("settings.appearance.fontScale")}
                      // The whole interface follows the thumb while it moves; the size is saved
                      // once it is let go.
                      onPreview={(size) =>
                        document.documentElement.style.setProperty(
                          "--app-font-scale",
                          String(size / 100),
                        )
                      }
                      onChange={(fontSize) =>
                        setPrefs({ fontSize, fontScale: fontScaleOf(fontSize) })
                      }
                    />
                  </Row>
                </SettingsGroup>
              </TabsContent>

              {/* ── Interface ────────────────────────────────────────────── */}
              <TabsContent value="interface" className="space-y-6">
                <SettingsGroup title={t("settings.groups.interface")} icon={Monitor}>
                  <Row label={t("settings.appearance.density")}>
                    <Select
                      value={prefs.density}
                      onValueChange={(v) => setPrefs({ density: v as Density })}
                    >
                      <SelectTrigger className={selectTrigger}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="comfortable">
                          {t("settings.appearance.comfortable")}
                        </SelectItem>
                        <SelectItem value="compact">{t("settings.appearance.compact")}</SelectItem>
                      </SelectContent>
                    </Select>
                  </Row>
                  <Row
                    label={t("settings.interface.rightPanel")}
                    hint={t("settings.interface.rightPanelHint")}
                  >
                    <Switch
                      checked={prefs.docks.rightEnabled}
                      onCheckedChange={(rightEnabled) =>
                        setPrefs({ docks: { ...prefs.docks, rightEnabled } })
                      }
                      aria-label={t("settings.interface.rightPanel")}
                    />
                  </Row>
                  <Row
                    label={t("settings.interface.bottomBar")}
                    hint={t("settings.interface.bottomBarHint")}
                  >
                    <Switch
                      checked={prefs.editor.showAreaControls ?? true}
                      onCheckedChange={(showAreaControls) =>
                        setPrefs({ editor: { ...prefs.editor, showAreaControls } })
                      }
                      aria-label={t("settings.interface.bottomBar")}
                    />
                  </Row>
                  <Row
                    label={t("settings.interface.noteWidth")}
                    hint={t("settings.interface.widthHint")}
                  >
                    <Select
                      value={prefs.editor.contentWidth}
                      onValueChange={(v) =>
                        setPrefs({ editor: { ...prefs.editor, contentWidth: v as ContentWidth } })
                      }
                    >
                      <SelectTrigger className={selectTrigger}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="normal">{t("settings.editor.normal")}</SelectItem>
                        <SelectItem value="wide">{t("settings.editor.wide")}</SelectItem>
                        <SelectItem value="full">{t("settings.editor.full")}</SelectItem>
                      </SelectContent>
                    </Select>
                  </Row>
                  <Row
                    label={t("settings.interface.databaseWidth")}
                    hint={t("settings.interface.widthHint")}
                  >
                    <Select
                      value={prefs.editor.databaseContentWidth}
                      onValueChange={(v) =>
                        setPrefs({
                          editor: { ...prefs.editor, databaseContentWidth: v as ContentWidth },
                        })
                      }
                    >
                      <SelectTrigger className={selectTrigger}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="normal">{t("settings.editor.normal")}</SelectItem>
                        <SelectItem value="wide">{t("settings.editor.wide")}</SelectItem>
                        <SelectItem value="full">{t("settings.editor.full")}</SelectItem>
                      </SelectContent>
                    </Select>
                  </Row>
                  <Row label={t("settings.interface.tooltipDelay")}>
                    <SmoothSlider
                      value={
                        prefs.tooltipDelayMs < 0
                          ? TOOLTIP_OFF
                          : Math.min(TOOLTIP_DELAY_MAX, prefs.tooltipDelayMs)
                      }
                      min={0}
                      max={TOOLTIP_OFF}
                      step={TOOLTIP_DELAY_STEP}
                      bigStep={500}
                      valueClassName="w-24 text-left"
                      format={(ms) =>
                        ms >= TOOLTIP_OFF
                          ? t("settings.interface.tooltipDisabled")
                          : ms === 0
                            ? t("settings.interface.tooltipNone")
                            : t("settings.interface.tooltipSeconds", {
                                seconds: new Intl.NumberFormat(i18n.language, {
                                  maximumFractionDigits: 1,
                                }).format(ms / 1000),
                              })
                      }
                      ariaLabel={t("settings.interface.tooltipDelay")}
                      onChange={(ms) => setPrefs({ tooltipDelayMs: ms >= TOOLTIP_OFF ? -1 : ms })}
                    />
                  </Row>
                </SettingsGroup>
              </TabsContent>

              {/* ── Editor ───────────────────────────────────────────────── */}
              <TabsContent value="editor" className="space-y-6">
                <SettingsGroup title={t("settings.groups.editing")} icon={PencilLine}>
                  <Row label={t("settings.editor.defaultViewMode")}>
                    <Select
                      value={prefs.editor.defaultViewMode}
                      onValueChange={(v) =>
                        setPrefs({
                          editor: { ...prefs.editor, defaultViewMode: v as ViewModePref },
                        })
                      }
                    >
                      <SelectTrigger className={selectTrigger}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="live">{t("settings.editor.live")}</SelectItem>
                        <SelectItem value="source">{t("settings.editor.source")}</SelectItem>
                        <SelectItem value="read">{t("settings.editor.read")}</SelectItem>
                      </SelectContent>
                    </Select>
                  </Row>

                  <Row
                    label={t("settings.editor.autosave")}
                    hint={t("settings.editor.autosaveHint")}
                  >
                    <input
                      type="number"
                      min={200}
                      max={10000}
                      step={100}
                      value={prefs.editor.autosaveMs}
                      onChange={(e) => {
                        const n = Number(e.target.value)
                        if (Number.isFinite(n))
                          setPrefs({ editor: { ...prefs.editor, autosaveMs: n } })
                      }}
                      className="amby-plain-number h-8 w-24 rounded-md border border-line bg-surface-raised px-2 text-right text-ui text-fg outline-hidden focus:border-line"
                    />
                  </Row>

                  <Row
                    label={t("settings.editor.notePages")}
                    hint={t("settings.editor.notePagesHint")}
                  >
                    <Select
                      value={prefs.editor.notePages}
                      onValueChange={(v) =>
                        setPrefs({ editor: { ...prefs.editor, notePages: v as NotePagesPref } })
                      }
                    >
                      <SelectTrigger className={selectTrigger}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="flagged">
                          {t("settings.editor.notePagesFlagged")}
                        </SelectItem>
                        <SelectItem value="always">
                          {t("settings.editor.notePagesAlways")}
                        </SelectItem>
                        <SelectItem value="off">{t("settings.editor.notePagesOff")}</SelectItem>
                      </SelectContent>
                    </Select>
                  </Row>
                </SettingsGroup>
              </TabsContent>

              {/* ── Keyboard shortcuts ─────────────────────────────────── */}
              <TabsContent value="shortcuts" className="space-y-6">
                <ShortcutsTab />
              </TabsContent>

              {/* ── Synchronization ───────────────────────────────────────── */}
              <TabsContent value="sync" className="space-y-6">
                <SyncSettings vault={vault} />
              </TabsContent>

              <TabsContent value="about" className="space-y-6">
                <AboutSettings updates={<UpdateSettings />}>
                  <SettingsGroup title={t("settings.debug.groupTitle")} icon={Bug}>
                    <DebugSettings />
                  </SettingsGroup>
                </AboutSettings>
              </TabsContent>

              <TabsContent
                value="modules"
                className="flex min-h-0 flex-1 flex-col data-[state=inactive]:hidden"
                data-settings-list-detail=""
              >
                <ModulesTab
                  activeModules={activeModules}
                  onModuleEnabledChange={onModuleEnabledChange}
                  onPresetChange={onPresetChange}
                  selectedId={selectedModuleId}
                  onSelectedChange={setSelectedModuleId}
                />
              </TabsContent>
              <TabsContent
                value="plugins"
                className="flex min-h-0 flex-1 flex-col data-[state=inactive]:hidden"
                data-settings-list-detail=""
              >
                <React.Suspense fallback={null}>
                  <PluginsTab
                    activeModules={activeModules}
                    onModuleEnabledChange={onModuleEnabledChange}
                    selectedId={selectedModuleId}
                    onSelectedChange={setSelectedModuleId}
                  />
                </React.Suspense>
              </TabsContent>
            </>
          )}
        </div>
      </Tabs>
    </SettingsWindowFrame>
  )
}
