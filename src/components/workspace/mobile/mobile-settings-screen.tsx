import * as React from "react"
import { useTranslation } from "react-i18next"
import { useTheme } from "next-themes"
import { builtinThemeFamilyForId, themeById, type ThemeModePreference } from "@/lib/themes"
import {
  MOBILE_APP_ICON_APPEARANCE_KEY,
  readMobileAppIconAppearance,
  resolveAndroidAliasKey,
  type AppIconAppearance,
} from "@/lib/storage/app-icon-port"
import { motion, useReducedMotion } from "motion/react"
import {
  ArrowLeft,
  Bold,
  BookOpen,
  Check,
  ChevronRight,
  Cloud,
  CloudCheck,
  CloudOff,
  CloudUpload,
  ExternalLink,
  GripVertical,
  HardDrive,
  Heading2,
  ImagePlus,
  Info,
  LayoutGrid,
  Link2,
  List,
  ListIndentIncrease,
  ListTodo,
  Plus,
  Puzzle,
  Redo2,
  Search,
  SlidersHorizontal,
  SquarePen,
  Sun,
  TableProperties,
  Undo2,
  X,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { mobileTransition } from "@/lib/motion-config"
import { SUPPORTED_LANGUAGES, setLanguage, type LanguageCode } from "@/lib/i18n"
import { FONT_SIZE } from "@/themes/preferences"
import { isAndroidShell } from "@/lib/platform"
import { SyncSettings } from "../sync/sync-settings"
import { AndroidUpdateSettings } from "./android-update-settings"
import type { RefreshSyncState } from "../sync/use-refresh-sync"
import { useSettingsStore } from "../use-settings-store"
import { useVaultStore } from "../use-vault-store"
import { useKeyboardToolbarConfig, type KeyboardToolId } from "./keyboard-toolbar-config"
import { NOTE_TEXT_SIZE, useNoteTextSize } from "./note-text-size"
import { useMobileShellStore, type MobileSettingsSection } from "./use-mobile-shell-store"

const MOBILE_DOCS_URL = "https://ambynotes.com/docs/mobile"

export interface MobileSettingsScreenProps {
  section: MobileSettingsSection
  syncState: RefreshSyncState
  vaultName: string | undefined
  onClose: () => void
}

const TOOL_ICON: Record<KeyboardToolId, React.ElementType> = {
  undo: Undo2,
  bold: Bold,
  "bullet-list": List,
  "task-list": ListTodo,
  link: Link2,
  photo: ImagePlus,
  heading: Heading2,
  slash: Plus,
  indent: ListIndentIncrease,
  redo: Redo2,
}

const TOOL_LABEL_KEY: Record<KeyboardToolId, string> = {
  undo: "mobile.navigation.undo",
  bold: "mobile.keyboard.bold",
  "bullet-list": "mobile.keyboard.bulletList",
  "task-list": "mobile.keyboard.taskList",
  link: "mobile.keyboard.link",
  photo: "mobile.keyboard.photo",
  heading: "mobile.keyboard.heading",
  slash: "mobile.keyboard.insertBlock",
  indent: "mobile.keyboard.indent",
  redo: "mobile.navigation.redo",
}

function KeyboardToolbarConfigurator() {
  const { t } = useTranslation()
  const tools = useKeyboardToolbarConfig((s) => s.tools)
  const toggleTool = useKeyboardToolbarConfig((s) => s.toggleTool)
  const moveTool = useKeyboardToolbarConfig((s) => s.moveTool)
  const resetTools = useKeyboardToolbarConfig((s) => s.resetTools)
  const listRef = React.useRef<HTMLDivElement | null>(null)
  const [draggingId, setDraggingId] = React.useState<KeyboardToolId | null>(null)

  const handleGripPointerDown = (
    event: React.PointerEvent<HTMLSpanElement>,
    id: KeyboardToolId,
  ) => {
    event.preventDefault()
    event.stopPropagation()
    setDraggingId(id)
    try {
      event.currentTarget.setPointerCapture(event.pointerId)
    } catch {
      // Ignore if pointer capture is unavailable in synthetic environments.
    }
  }

  const handleGripPointerMove = (event: React.PointerEvent<HTMLSpanElement>) => {
    if (!draggingId || !listRef.current) return
    event.preventDefault()
    const rows = Array.from(listRef.current.querySelectorAll<HTMLElement>("[data-kb-id]"))
    const currentIdx = rows.findIndex((el) => el.dataset.kbId === draggingId)
    if (currentIdx < 0) return
    let targetIdx = currentIdx
    for (let i = 0; i < rows.length; i++) {
      if (i === currentIdx) continue
      const rect = rows[i].getBoundingClientRect()
      const mid = rect.top + rect.height / 2
      if (i < currentIdx && event.clientY < mid) {
        targetIdx = i
        break
      }
      if (i > currentIdx && event.clientY > mid) {
        targetIdx = i
      }
    }
    if (targetIdx !== currentIdx) {
      moveTool(draggingId, targetIdx)
    }
  }

  const endDrag = () => setDraggingId(null)

  const enabledTools = tools.filter((item) => item.enabled)

  return (
    <section className="amby-mobile-settings-section">
      <div className="amby-mobile-kb-config-head">
        <p className="amby-mobile-search-heading" style={{ margin: 0 }}>
          {t("mobile.settings.keyboardBarHeading")}
        </p>
        <Button
          variant="custom"
          type="button"
          className="amby-mobile-link-btn"
          data-mobile-action="kb-tool-reset"
          onClick={resetTools}
        >
          {t("common.reset")}
        </Button>
      </div>

      <div className="amby-mobile-kb-preview" aria-label={t("mobile.keyboard.label")}>
        {enabledTools.length === 0 ? (
          <span className="amby-mobile-row-meta">{t("mobile.settings.keyboardEmpty")}</span>
        ) : (
          enabledTools.map((item) => {
            const Icon = TOOL_ICON[item.id]
            return (
              <span
                key={item.id}
                className="amby-mobile-kb-preview-chip"
                title={t(TOOL_LABEL_KEY[item.id])}
              >
                <Icon className="size-4" aria-hidden="true" />
              </span>
            )
          })
        )}
      </div>

      <div ref={listRef} className="amby-mobile-card" data-kb-config-list="">
        {tools.map((item) => {
          const Icon = TOOL_ICON[item.id]
          const isDragging = draggingId === item.id
          return (
            <div
              key={item.id}
              data-kb-id={item.id}
              className={`amby-mobile-kb-config-row${item.enabled ? "" : " is-off"}${isDragging ? " is-dragging" : ""}`}
            >
              <span
                className="amby-mobile-kb-grip"
                aria-hidden="true"
                onPointerDown={(event) => handleGripPointerDown(event, item.id)}
                onPointerMove={handleGripPointerMove}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
              >
                <GripVertical className="size-4" />
              </span>
              <Button
                variant="custom"
                type="button"
                role="checkbox"
                aria-checked={item.enabled}
                className="amby-mobile-kb-toggle"
                data-mobile-kb-toggle={item.id}
                onClick={() => toggleTool(item.id)}
              >
                <span
                  className="amby-mobile-checkbox"
                  data-checked={item.enabled ? "true" : "false"}
                  aria-hidden="true"
                >
                  {item.enabled ? <Check className="size-3.5" /> : null}
                </span>
                <Icon className="size-4 shrink-0 text-fg-muted" aria-hidden="true" />
                <span className="truncate">{t(TOOL_LABEL_KEY[item.id])}</span>
              </Button>
            </div>
          )
        })}
      </div>
    </section>
  )
}

const APP_ICON_STORAGE_KEY = "amby.mobile.appIcon"

type AppIconId = "default" | "writer" | "legacy"

const APP_ICONS: readonly {
  id: AppIconId
  labelKey: string
  lightSrc: string
  darkSrc: string
}[] = [
  {
    id: "default",
    labelKey: "mobile.settings.iconDefault",
    lightSrc: "/app-icons/default-light.png",
    darkSrc: "/app-icons/default.png",
  },
  {
    id: "writer",
    labelKey: "mobile.settings.iconWriter",
    lightSrc: "/app-icons/writer.png",
    darkSrc: "/app-icons/writer-dark.png",
  },
  {
    id: "legacy",
    labelKey: "mobile.settings.iconLegacy",
    lightSrc: "/app-icons/legacy-light.png",
    darkSrc: "/app-icons/legacy.png",
  },
]

function parseNativeStyle(native: string | undefined): AppIconId | null {
  if (!native) return null
  if (native === "default" || native === "default-light") return "default"
  if (native === "writer" || native === "writer-dark") return "writer"
  if (native === "legacy" || native === "legacy-light") return "legacy"
  // The minimal icon was replaced by the default one.
  if (native === "minimal" || native === "minimal-dark") return "default"
  return null
}

function readStoredAppIcon(): AppIconId {
  const native = parseNativeStyle(window.AmbyAndroid?.appIcon?.())
  if (native) return native
  try {
    const stored = localStorage.getItem(APP_ICON_STORAGE_KEY)
    if (stored === "default" || stored === "writer" || stored === "legacy") {
      return stored
    }
  } catch {
    // ignore storage errors
  }
  return "default"
}

export function MobileSettingsScreen({
  section,
  syncState,
  vaultName,
  onClose,
}: MobileSettingsScreenProps) {
  const { t, i18n } = useTranslation()
  const reducedMotion = useReducedMotion()
  const { resolvedTheme } = useTheme()
  const prefs = useSettingsStore((s) => s.prefs)
  const setPrefs = useSettingsStore((s) => s.setPrefs)
  const vault = useVaultStore((s) => s.vault)
  const openSettings = useMobileShellStore((s) => s.openSettings)
  const openSheet = useMobileShellStore((s) => s.openSheet)
  const [query, setQuery] = React.useState("")
  const noteTextSize = useNoteTextSize((s) => s.size) ?? NOTE_TEXT_SIZE.standard
  const setNoteTextSize = useNoteTextSize((s) => s.setSize)
  const [appIcon, setAppIcon] = React.useState<AppIconId>(readStoredAppIcon)
  const [appIconAppearance, setAppIconAppearance] = React.useState<AppIconAppearance>(
    readMobileAppIconAppearance,
  )

  // The theme is a stored preference: changed anywhere else, the preference puts it back at once.
  // The palette of the current family is kept; the phone chooses only light, dark or system.
  const selectThemeMode = (mode: ThemeModePreference) => {
    const variants = builtinThemeFamilyForId(prefs.theme)?.variants
    void setPrefs({ theme: variants?.[mode] ?? mode })
  }

  const effectiveIconTone =
    appIconAppearance === "auto"
      ? resolvedTheme === "light"
        ? "light"
        : "dark"
      : appIconAppearance

  const applyMobileIcon = (id: AppIconId, appearance: AppIconAppearance) => {
    const tone = appearance === "auto" ? (resolvedTheme === "light" ? "light" : "dark") : appearance
    window.AmbyAndroid?.setAppIcon?.(resolveAndroidAliasKey(id, tone))
  }

  const handleSelectAppIcon = (id: AppIconId) => {
    setAppIcon(id)
    try {
      localStorage.setItem(APP_ICON_STORAGE_KEY, id)
    } catch {
      // ignore storage errors
    }
    applyMobileIcon(id, appIconAppearance)
  }

  const handleSelectAppIconAppearance = (appearance: AppIconAppearance) => {
    setAppIconAppearance(appearance)
    try {
      localStorage.setItem(MOBILE_APP_ICON_APPEARANCE_KEY, appearance)
    } catch {
      // ignore storage errors
    }
    applyMobileIcon(appIcon, appearance)
  }

  const sectionTitle = React.useMemo(() => {
    switch (section) {
      case "general":
        return t("settings.tabs.general")
      case "appearance":
        return t("settings.tabs.appearance")
      case "interface":
        return t("settings.tabs.interface")
      case "editor":
        return t("settings.tabs.editor")
      case "modules":
        return t("settings.tabs.modules")
      case "plugins":
        return t("settings.tabs.plugins")
      case "sync":
        return t("settings.tabs.sync")
      case "about":
        return t("settings.tabs.about")
      default:
        return t("common.settings")
    }
  }, [section, t])

  const themes = useSettingsStore((s) => s.themes)
  const themeMode = themeById(prefs.theme, themes).mode
  const themeLabel =
    themeMode === "dark"
      ? t("mobile.settings.themeDark")
      : themeMode === "light"
        ? t("mobile.settings.themeLight")
        : t("mobile.settings.themeSystem")

  const currentUiScale = prefs.fontSize ?? FONT_SIZE.default
  const currentLang = (i18n.language || "en") as LanguageCode
  const currentLangLabel =
    SUPPORTED_LANGUAGES.find((entry) => entry.code === currentLang)?.nativeName ?? currentLang

  const SyncIcon =
    syncState === "problem"
      ? CloudOff
      : syncState === "synced"
        ? CloudCheck
        : syncState === "running" || syncState === "pending"
          ? CloudUpload
          : Cloud

  const syncSummary =
    syncState === "synced"
      ? t("mobile.sync.synced")
      : syncState === "running" || syncState === "pending"
        ? t("mobile.sync.syncing")
        : syncState === "problem"
          ? t("mobile.sync.problem")
          : t("mobile.sync.notConfigured")

  const handleBack = () => {
    if (section !== "root") {
      openSettings("root")
      return
    }
    onClose()
  }

  const trimmedQuery = query.trim().toLowerCase()

  const rootItems = React.useMemo(
    () => [
      {
        id: "general" as const,
        icon: SlidersHorizontal,
        title: t("settings.tabs.general"),
        meta: `${currentLangLabel} · ${vaultName ?? t("workspace.name")}`,
      },
      {
        id: "appearance" as const,
        icon: Sun,
        title: t("settings.tabs.appearance"),
        meta: `${themeLabel} · ${currentUiScale}%`,
      },
      {
        id: "interface" as const,
        icon: LayoutGrid,
        title: t("settings.tabs.interface"),
        meta: t("mobile.settings.interfaceMeta"),
      },
      {
        id: "editor" as const,
        icon: SquarePen,
        title: t("settings.tabs.editor"),
        meta: t("mobile.settings.editorMeta"),
      },
      {
        id: "modules" as const,
        icon: TableProperties,
        title: t("settings.tabs.modules"),
        meta: t("mobile.settings.modulesMeta"),
      },
      {
        id: "plugins" as const,
        icon: Puzzle,
        title: t("settings.tabs.plugins"),
        meta: t("mobile.settings.pluginsMeta"),
      },
      {
        id: "about" as const,
        icon: Info,
        title: t("settings.tabs.about"),
        meta: t("app.name"),
      },
    ],
    [currentLangLabel, currentUiScale, t, themeLabel, vaultName],
  )

  const filteredItems = React.useMemo(() => {
    if (!trimmedQuery) return rootItems
    return rootItems.filter(
      (item) =>
        item.title.toLowerCase().includes(trimmedQuery) ||
        item.meta.toLowerCase().includes(trimmedQuery),
    )
  }, [rootItems, trimmedQuery])

  const syncMatches =
    !trimmedQuery ||
    t("settings.tabs.sync").toLowerCase().includes(trimmedQuery) ||
    syncSummary.toLowerCase().includes(trimmedQuery)

  return (
    <motion.div
      className="amby-mobile-settings z-dialog"
      data-mobile-settings={section}
      initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 12 }}
      animate={reducedMotion ? { opacity: 1 } : { opacity: 1, y: 0 }}
      exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 12 }}
      transition={mobileTransition("std", reducedMotion)}
    >
      <header className="amby-mobile-settings-topbar">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="amby-mobile-touch-btn amby-mobile-round-btn"
          data-mobile-action="settings-back"
          aria-label={t("mobile.navigation.back")}
          onClick={handleBack}
        >
          <ArrowLeft className="size-5" />
        </Button>
        <h2 className="amby-mobile-settings-title">{sectionTitle}</h2>
        <span className="size-11 shrink-0" aria-hidden="true" />
      </header>

      <div className="amby-mobile-settings-body">
        {section === "root" ? (
          <>
            <div className="amby-mobile-settings-search">
              <Search className="size-4 shrink-0 text-fg-muted" aria-hidden="true" />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={t("mobile.settings.searchPlaceholder")}
                aria-label={t("mobile.settings.searchPlaceholder")}
              />
              {query ? (
                <Button
                  variant="custom"
                  type="button"
                  className="amby-mobile-settings-search-clear"
                  aria-label={t("search.clear")}
                  onClick={() => setQuery("")}
                >
                  <X className="size-4" />
                </Button>
              ) : null}
            </div>

            {syncMatches ? (
              <Button
                variant="custom"
                type="button"
                className="amby-mobile-settings-sync-hero"
                data-mobile-settings-item="sync"
                onClick={() => openSettings("sync")}
              >
                <span className="amby-mobile-settings-sync-icon" data-sync-state={syncState}>
                  <SyncIcon className="size-5" />
                </span>
                <span className="amby-mobile-row-main">
                  <span className="amby-mobile-row-title">{t("settings.tabs.sync")}</span>
                  <span className="amby-mobile-row-meta">{syncSummary}</span>
                </span>
                <ChevronRight className="size-4 shrink-0 text-fg-muted" aria-hidden="true" />
              </Button>
            ) : null}

            {filteredItems.length > 0 ? (
              <div className="amby-mobile-card">
                {filteredItems.map((item) => {
                  const Icon = item.icon
                  return (
                    <Button
                      variant="custom"
                      key={item.id}
                      type="button"
                      className="amby-mobile-vault-row"
                      data-mobile-settings-item={item.id}
                      onClick={() => openSettings(item.id)}
                    >
                      <span className="amby-mobile-row-icon" aria-hidden="true">
                        <Icon className="size-4" />
                      </span>
                      <span className="amby-mobile-row-main">
                        <span className="amby-mobile-row-title">{item.title}</span>
                        <span className="amby-mobile-row-meta">{item.meta}</span>
                      </span>
                      <ChevronRight className="size-4 shrink-0 text-fg-muted" aria-hidden="true" />
                    </Button>
                  )
                })}
              </div>
            ) : !syncMatches ? (
              <div className="amby-mobile-search-empty">
                <Search className="size-6" aria-hidden="true" />
                <p>{t("search.notFound")}</p>
              </div>
            ) : null}
          </>
        ) : null}

        {section === "general" ? (
          <>
            <section className="amby-mobile-settings-section">
              <p className="amby-mobile-search-heading">{t("mobile.settings.languageTitle")}</p>
              <div className="amby-mobile-card">
                {SUPPORTED_LANGUAGES.map((lang) => {
                  const active = lang.code === currentLang
                  return (
                    <Button
                      variant="custom"
                      key={lang.code}
                      type="button"
                      className="amby-mobile-vault-row"
                      aria-pressed={active}
                      onClick={() => {
                        void setLanguage(lang.code)
                        void setPrefs({ language: lang.code })
                      }}
                    >
                      <span className="amby-mobile-row-main">
                        <span className="amby-mobile-row-title">{lang.nativeName}</span>
                      </span>
                      {active ? (
                        <Check className="size-4 shrink-0 text-accent-fg" aria-hidden="true" />
                      ) : null}
                    </Button>
                  )
                })}
              </div>
            </section>

            <section className="amby-mobile-settings-section">
              <p className="amby-mobile-search-heading">{t("mobile.settings.storageAndFiles")}</p>
              <div className="amby-mobile-card">
                <Button
                  variant="custom"
                  type="button"
                  className="amby-mobile-vault-row"
                  onClick={() => {
                    onClose()
                    openSheet("vaults")
                  }}
                >
                  <span className="amby-mobile-row-icon" aria-hidden="true">
                    <HardDrive className="size-4" />
                  </span>
                  <span className="amby-mobile-row-main">
                    <span className="amby-mobile-row-title">
                      {vaultName ?? t("workspace.name")}
                    </span>
                    <span className="amby-mobile-row-meta">{t("mobile.vaults.manageHint")}</span>
                  </span>
                  <ChevronRight className="size-4 shrink-0 text-fg-muted" aria-hidden="true" />
                </Button>
              </div>
            </section>

            <section className="amby-mobile-settings-section">
              <p className="amby-mobile-search-heading">{t("mobile.settings.diagnostics")}</p>
              <div className="amby-mobile-card">
                <Button
                  variant="custom"
                  type="button"
                  className="amby-mobile-vault-row"
                  onClick={() => openSettings("sync")}
                >
                  <span className="amby-mobile-row-main">
                    <span className="amby-mobile-row-title">{t("settings.tabs.sync")}</span>
                    <span className="amby-mobile-row-meta">
                      {t("mobile.settings.diagnosticsMeta")}
                    </span>
                  </span>
                  <ChevronRight className="size-4 shrink-0 text-fg-muted" aria-hidden="true" />
                </Button>
              </div>
            </section>
          </>
        ) : null}

        {section === "appearance" ? (
          <>
            <section className="amby-mobile-settings-section">
              <p className="amby-mobile-search-heading">{t("mobile.settings.themeTitle")}</p>
              <div className="amby-mobile-segment" role="group">
                {(
                  [
                    ["system", "mobile.settings.themeSystem"],
                    ["light", "mobile.settings.themeLight"],
                    ["dark", "mobile.settings.themeDark"],
                  ] as const
                ).map(([mode, labelKey]) => (
                  <Button
                    variant="custom"
                    key={mode}
                    type="button"
                    className="amby-mobile-seg-btn"
                    data-mobile-theme={mode}
                    aria-pressed={themeMode === mode}
                    onClick={() => selectThemeMode(mode)}
                  >
                    {t(labelKey)}
                  </Button>
                ))}
              </div>
            </section>

            <section className="amby-mobile-settings-section">
              <p className="amby-mobile-search-heading">{t("mobile.settings.appIconHeading")}</p>
              <div
                className="amby-mobile-segment"
                role="group"
                aria-label={t("settings.appearance.appIconToneLabel")}
                style={{ marginBottom: 8 }}
              >
                {(
                  [
                    ["auto", "settings.appearance.appIconToneAuto"],
                    ["light", "settings.appearance.themeLight"],
                    ["dark", "settings.appearance.themeDark"],
                  ] as const
                ).map(([mode, labelKey]) => (
                  <Button
                    variant="custom"
                    key={mode}
                    type="button"
                    className="amby-mobile-seg-btn"
                    aria-pressed={appIconAppearance === mode}
                    onClick={() => handleSelectAppIconAppearance(mode)}
                  >
                    {t(labelKey)}
                  </Button>
                ))}
              </div>
              <div
                className="amby-mobile-icon-grid"
                role="group"
                aria-label={t("mobile.settings.appIconHeading")}
              >
                {APP_ICONS.map((iconOption) => {
                  const active = appIcon === iconOption.id
                  const src =
                    effectiveIconTone === "light" ? iconOption.lightSrc : iconOption.darkSrc
                  return (
                    <Button
                      variant="custom"
                      key={iconOption.id}
                      type="button"
                      className={`amby-mobile-icon-card${active ? " is-active" : ""}`}
                      data-mobile-app-icon={iconOption.id}
                      aria-pressed={active}
                      onClick={() => handleSelectAppIcon(iconOption.id)}
                    >
                      <span className="amby-mobile-icon-frame">
                        <img src={src} alt="" className="amby-mobile-icon-img" />
                        {active ? (
                          <span className="amby-mobile-icon-check" aria-hidden="true">
                            <Check className="size-3" />
                          </span>
                        ) : null}
                      </span>
                      <span className="amby-mobile-icon-label">{t(iconOption.labelKey)}</span>
                    </Button>
                  )
                })}
              </div>
              <p className="amby-mobile-row-meta amby-mobile-wrap-text" style={{ marginTop: 6 }}>
                {t("mobile.settings.appIconHint")}
              </p>
            </section>

            <section className="amby-mobile-settings-section">
              <p className="amby-mobile-search-heading">{t("mobile.settings.uiScaleHeading")}</p>
              <div className="amby-mobile-card amby-mobile-card-pad">
                <div className="amby-mobile-slider-head">
                  <span className="amby-mobile-row-title">{t("mobile.settings.uiScaleLabel")}</span>
                  <span className="amby-mobile-slider-val">{currentUiScale}%</span>
                </div>
                <input
                  type="range"
                  className="amby-mobile-range"
                  min={FONT_SIZE.min}
                  max={FONT_SIZE.max}
                  step={2}
                  value={currentUiScale}
                  aria-label={t("mobile.settings.uiScaleLabel")}
                  onChange={(event) => void setPrefs({ fontSize: Number(event.target.value) })}
                />
                <div className="amby-mobile-slider-ticks">
                  <span>{FONT_SIZE.min}%</span>
                  <span>{FONT_SIZE.default}%</span>
                  <span>{FONT_SIZE.max}%</span>
                </div>
              </div>
            </section>
          </>
        ) : null}

        {section === "interface" ? (
          <section className="amby-mobile-settings-section">
            <p className="amby-mobile-search-heading">{t("mobile.settings.interfaceMeta")}</p>
            <div className="amby-mobile-card amby-mobile-card-pad">
              <p className="amby-mobile-row-meta amby-mobile-wrap-text">
                {t("mobile.settings.interfaceNote")}
              </p>
            </div>
          </section>
        ) : null}

        {section === "editor" ? (
          <>
            <section className="amby-mobile-settings-section">
              <p className="amby-mobile-search-heading">{t("mobile.settings.textSizeHeading")}</p>
              <div className="amby-mobile-card amby-mobile-card-pad">
                <div className="amby-mobile-slider-head">
                  <span className="amby-mobile-row-title">
                    {t("mobile.settings.textSizeLabel")}
                  </span>
                  <span className="amby-mobile-slider-val">
                    {t("mobile.settings.textSizeValue", { size: noteTextSize })}
                  </span>
                </div>
                <input
                  type="range"
                  className="amby-mobile-range"
                  min={NOTE_TEXT_SIZE.min}
                  max={NOTE_TEXT_SIZE.max}
                  step={1}
                  value={noteTextSize}
                  aria-label={t("mobile.settings.textSizeLabel")}
                  onChange={(event) => setNoteTextSize(Number(event.target.value))}
                />
                <div className="amby-mobile-slider-ticks">
                  <span>{NOTE_TEXT_SIZE.min}</span>
                  <span>{NOTE_TEXT_SIZE.standard}</span>
                  <span>{NOTE_TEXT_SIZE.max}</span>
                </div>
                <p
                  className="amby-mobile-settings-preview"
                  style={{ fontSize: `${noteTextSize}px` }}
                >
                  {t("mobile.settings.textPreview")}
                </p>
              </div>
            </section>

            <KeyboardToolbarConfigurator />
          </>
        ) : null}

        {section === "modules" ? (
          <section className="amby-mobile-settings-section">
            <p className="amby-mobile-search-heading">{t("mobile.settings.modulesHeading")}</p>
            <div className="amby-mobile-card amby-mobile-card-pad">
              <p className="amby-mobile-row-meta amby-mobile-wrap-text">
                {t("mobile.settings.modulesDesktopNote")}
              </p>
            </div>
          </section>
        ) : null}

        {section === "plugins" ? (
          <section className="amby-mobile-settings-section">
            <div className="amby-mobile-card amby-mobile-card-pad">
              <p className="amby-mobile-row-title">{t("mobile.settings.pluginsMeta")}</p>
              <p className="amby-mobile-row-meta amby-mobile-wrap-text">
                {t("mobile.settings.pluginsDesktopNote")}
              </p>
            </div>
          </section>
        ) : null}

        {section === "sync" ? <SyncSettings vault={vault} /> : null}

        {section === "about" ? (
          <>
            <div className="amby-mobile-card amby-mobile-card-pad amby-mobile-about-card">
              <div className="amby-mobile-about-name">{t("app.name")}</div>
              <p className="amby-mobile-row-meta amby-mobile-wrap-text">
                {t("mobile.help.versionFooter")}
              </p>
            </div>
            {isAndroidShell() ? (
              <section className="amby-mobile-settings-section">
                <p className="amby-mobile-search-heading">
                  {t("settings.updates.android.heading")}
                </p>
                <AndroidUpdateSettings />
              </section>
            ) : null}
            <Button
              variant="custom"
              type="button"
              className="amby-mobile-help-docs-card"
              onClick={() => window.open(MOBILE_DOCS_URL, "_blank", "noopener,noreferrer")}
            >
              <span className="amby-mobile-help-docs-icon" aria-hidden="true">
                <BookOpen className="size-4" />
              </span>
              <span className="amby-mobile-row-main">
                <span className="amby-mobile-row-title">{t("mobile.help.docsTitle")}</span>
                <span className="amby-mobile-row-meta">{t("mobile.help.docsSubtitle")}</span>
              </span>
              <ExternalLink className="size-4 shrink-0 text-fg-muted" aria-hidden="true" />
            </Button>
          </>
        ) : null}
      </div>
    </motion.div>
  )
}
