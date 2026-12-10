"use client"

import * as React from "react"
import { useTranslation } from "react-i18next"
import { useTheme } from "next-themes"
import { Copy, Download, ExternalLink, Pencil, Plus, Trash2, Upload } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { exportTextFile, importTextFile } from "@/lib/storage"
import {
  BUILTIN_THEME_FAMILIES,
  BUILTIN_THEMES,
  builtinThemeFamilyForId,
  resolveThemePalette,
  themeById,
  withUniqueThemeId,
  type BuiltinTheme,
  type ThemeDefinition,
  type ThemeModePreference,
} from "@/lib/themes"
import { parseThemeImport } from "@/themes/convert-theme-v1"
import { NoticeLine } from "../notices/notice-line"
import { NoticeLevelIcon, NoticeShell } from "../notices/notice-level"
import { Row, selectTrigger } from "./settings-common"
import { ThemeEditorDialog, type ThemeEditorLaunch } from "./theme-editor/theme-editor-dialog"

function builtinThemeName(theme: BuiltinTheme, t: (key: string) => string): string {
  const key: Record<BuiltinTheme["id"], string> = {
    dark: "settings.appearance.themeDark",
    light: "settings.appearance.themeLight",
    system: "settings.appearance.themeSystem",
    catppuccin: "settings.appearance.themeCatppuccin",
    "catppuccin-light": "settings.appearance.themeCatppuccin",
    "catppuccin:system": "settings.appearance.themeCatppuccin",
    gruvbox: "settings.appearance.themeMaterialGruvbox",
    "gruvbox-light": "settings.appearance.themeMaterialGruvbox",
    "gruvbox:system": "settings.appearance.themeMaterialGruvbox",
  }
  return t(key[theme.id])
}

// This is a UI-only Select value. The leading underscores keep it outside the
// portable theme id grammar, so an imported theme can never collide with it.
const DEFAULT_THEME_FAMILY_ID = "__amby-default__"

function themeModeForFamily(
  family: { variants: Partial<Record<ThemeModePreference, BuiltinTheme["id"]>> },
  themeId: string,
): ThemeModePreference | null {
  const entry = (
    Object.entries(family.variants) as [ThemeModePreference, BuiltinTheme["id"]][]
  ).find(([, variantId]) => variantId === themeId)
  return entry?.[0] ?? null
}

const themeActionClass =
  "inline-flex items-center gap-1.5 rounded-md border border-line px-2.5 py-1.5 text-2xs text-fg hover:bg-surface-raised"

export function ThemeLibrary({
  selectedThemeId,
  themes,
  onSelect,
  onThemesChange,
}: {
  selectedThemeId: string
  themes: ThemeDefinition[]
  onSelect: (id: string) => void
  onThemesChange: (themes: ThemeDefinition[]) => void | Promise<void>
}) {
  const { t } = useTranslation()
  const { systemTheme } = useTheme()
  const [editor, setEditor] = React.useState<ThemeEditorLaunch | null>(null)
  const [importNotice, setImportNotice] = React.useState<string | null>(null)
  // The theme that was just removed, so it can be put back (docs/notices.md, section 9: a reversible action is
  // not asked about, it can be taken back).
  const [removed, setRemoved] = React.useState<{
    theme: ThemeDefinition
    index: number
    wasSelected: boolean
  } | null>(null)
  const selected = themeById(selectedThemeId, themes)
  const selectedCustomTheme = themes.find((theme) => theme.id === selected.id)
  const selectedFamily = builtinThemeFamilyForId(selected.id)
  const selectedMode = selectedFamily ? themeModeForFamily(selectedFamily, selected.id) : null

  function selectTheme(id: string) {
    const familyId = id === DEFAULT_THEME_FAMILY_ID ? "amby" : id
    const family = BUILTIN_THEME_FAMILIES.find((item) => item.id === familyId)
    if (family) {
      // Keep the current mode when switching palettes. If the new family does
      // not provide that mode, prefer dark and then the first available one.
      const nextId =
        (selectedMode && family.variants[selectedMode]) ??
        family.variants.dark ??
        Object.values(family.variants)[0]
      if (nextId) onSelect(nextId)
      return
    }
    onSelect(id)
  }

  function selectThemeMode(mode: string) {
    if (!selectedFamily) return
    const nextId = selectedFamily.variants[mode as ThemeModePreference]
    if (nextId) onSelect(nextId)
  }

  async function saveThemes(next: ThemeDefinition[]): Promise<boolean> {
    try {
      await onThemesChange(next)
      return true
    } catch {
      // The global settings save handler already reports the write failure.
      return false
    }
  }

  async function importTheme() {
    setImportNotice(null)
    let result
    try {
      const text = await importTextFile()
      if (!text) return
      result = parseThemeImport(JSON.parse(text.replace(/^\uFEFF/, "")))
    } catch {
      setImportNotice(t("settings.appearance.themeImportFailed"))
      return
    }
    if (!result.theme) {
      setImportNotice(t("settings.appearance.themeImportFailed"))
      return
    }
    const theme = withUniqueThemeId(result.theme, themes)
    if (!(await saveThemes([...themes, theme]))) return
    onSelect(theme.id)
    if (result.skippedTokens.length > 0) {
      const names = result.skippedTokens
        .slice(0, 5)
        .map((token) => token.slice(0, 100))
        .join(", ")
      setImportNotice(
        t("settings.appearance.themeImportSkipped", {
          total: result.skippedTokens.length,
          tokens: names,
        }),
      )
    }
  }

  function openEditor(kind: "edit" | "copy") {
    const palette = resolveThemePalette(selected, systemTheme)
    const mode = palette.mode === "light" ? "light" : "dark"
    const plugins = "plugins" in palette ? palette.plugins : undefined
    if (kind === "edit" && selectedCustomTheme) {
      setEditor({
        original: selectedCustomTheme,
        name: selectedCustomTheme.name,
        mode,
        tokens: { ...selectedCustomTheme.tokens } as Record<string, string>,
        plugins,
        baseTokens: {},
      })
      return
    }
    const name = "builtin" in selected ? builtinThemeName(selected, t) : selected.name
    setEditor({
      name: t("settings.appearance.themeEditor.copyName", { name }),
      mode,
      tokens: { ...palette.tokens } as Record<string, string>,
      plugins,
      // A copy of a built-in theme resets to the built-in value; a copy of a user theme to the defaults.
      baseTokens: "builtin" in selected ? ({ ...palette.tokens } as Record<string, string>) : {},
    })
  }

  async function saveEditedTheme(theme: ThemeDefinition): Promise<boolean> {
    const exists = themes.some((item) => item.id === theme.id)
    const saved = exists ? theme : withUniqueThemeId(theme, themes)
    const next = exists
      ? themes.map((item) => (item.id === theme.id ? theme : item))
      : [...themes, saved]
    if (!(await saveThemes(next))) return false
    onSelect(saved.id)
    return true
  }

  async function exportTheme(theme: ThemeDefinition) {
    try {
      await exportTextFile(`${JSON.stringify(theme, null, 2)}\n`, `${theme.id}.amby-theme.json`)
    } catch {
      // A cancelled native dialog intentionally leaves the library untouched.
    }
  }

  async function removeTheme(theme: ThemeDefinition) {
    const index = themes.findIndex((item) => item.id === theme.id)
    const wasSelected = selectedThemeId === theme.id
    if (!(await saveThemes(themes.filter((item) => item.id !== theme.id)))) return
    setRemoved({ theme, index, wasSelected })
    if (wasSelected) onSelect("dark")
  }

  async function restoreTheme() {
    if (!removed) return
    const next = themes.filter((item) => item.id !== removed.theme.id)
    next.splice(Math.min(removed.index, next.length), 0, removed.theme)
    if (!(await saveThemes(next))) return
    if (removed.wasSelected) onSelect(removed.theme.id)
    setRemoved(null)
  }

  return (
    <>
      <Row label={t("settings.appearance.theme")} hint={t("settings.appearance.themeLibraryHint")}>
        <div className="flex items-center gap-1.5">
          <Select
            value={
              selectedFamily?.id === "amby"
                ? DEFAULT_THEME_FAMILY_ID
                : (selectedFamily?.id ?? selected.id)
            }
            onValueChange={selectTheme}
          >
            <SelectTrigger className={selectTrigger}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectLabel>{t("settings.appearance.builtinThemes")}</SelectLabel>
                {BUILTIN_THEME_FAMILIES.map((family) => {
                  const variantId = family.variants.dark ?? family.variants.light
                  const theme = BUILTIN_THEMES.find((item) => item.id === variantId)
                  if (!theme) return null
                  return (
                    <SelectItem
                      key={family.id}
                      value={family.id === "amby" ? DEFAULT_THEME_FAMILY_ID : family.id}
                    >
                      {family.id === "amby"
                        ? t("settings.appearance.themeStandard")
                        : builtinThemeName(theme, t)}
                    </SelectItem>
                  )
                })}
              </SelectGroup>
              {themes.length > 0 && (
                <>
                  <SelectSeparator />
                  <SelectGroup>
                    <SelectLabel>{t("settings.appearance.importedThemes")}</SelectLabel>
                    {themes.map((theme) => (
                      <SelectItem key={theme.id} value={theme.id}>
                        {theme.author
                          ? `${theme.name} · ${t("settings.appearance.themeAuthor", { author: theme.author })}`
                          : theme.name}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </>
              )}
            </SelectContent>
          </Select>

          {selectedCustomTheme && (
            <>
              <Button
                type="button"
                variant="outline"
                size="icon-sm"
                title={t("settings.appearance.exportTheme")}
                aria-label={t("settings.appearance.exportTheme")}
                onClick={() => void exportTheme(selectedCustomTheme)}
              >
                <Download className="size-3.5" />
              </Button>
              <Button
                type="button"
                variant="outline"
                size="icon-sm"
                title={t("settings.appearance.removeTheme")}
                aria-label={t("settings.appearance.removeTheme")}
                onClick={() => void removeTheme(selectedCustomTheme)}
                className="hover:text-danger"
              >
                <Trash2 className="size-3.5" />
              </Button>
            </>
          )}
        </div>
      </Row>

      <Row
        label={t("settings.appearance.themeEditor.rowLabel")}
        hint={t("settings.appearance.themeEditor.rowHint")}
      >
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button
            type="button"
            variant={null}
            size={null}
            className={themeActionClass}
            onClick={() => openEditor(selectedCustomTheme ? "edit" : "copy")}
          >
            {selectedCustomTheme ? <Pencil className="size-3.5" /> : <Copy className="size-3.5" />}
            {t(
              selectedCustomTheme
                ? "settings.appearance.themeEditor.edit"
                : "settings.appearance.themeEditor.duplicate",
            )}
          </Button>
          <Button
            type="button"
            variant={null}
            size={null}
            className={themeActionClass}
            onClick={() => openEditor("copy")}
          >
            <Plus className="size-3.5" />
            {t("settings.appearance.themeEditor.newTheme")}
          </Button>
        </div>
      </Row>

      {selectedFamily && selectedMode && Object.keys(selectedFamily.variants).length > 1 && (
        <Row
          label={t("settings.appearance.themeMode")}
          hint={t("settings.appearance.themeModeHint")}
        >
          <Select value={selectedMode} onValueChange={selectThemeMode}>
            <SelectTrigger className={selectTrigger}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(Object.keys(selectedFamily.variants) as ThemeModePreference[]).map((mode) => (
                <SelectItem key={mode} value={mode}>
                  {t(`settings.appearance.theme${mode[0].toUpperCase()}${mode.slice(1)}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Row>
      )}

      <div className="flex min-h-14 items-center justify-between gap-4 px-4 py-3">
        <span className="text-ui text-fg">{t("settings.appearance.importedThemes")}</span>
        <div className="flex min-w-0 flex-wrap justify-end gap-2">
          <Button
            variant={null}
            size={null}
            type="button"
            className={cn(
              themeActionClass,
              "h-auto min-w-0 shrink text-left font-normal whitespace-normal",
            )}
            onClick={() => void importTheme()}
          >
            <Upload className="size-3.5" />
            {t("settings.appearance.importTheme")}
          </Button>
          <a
            className={themeActionClass}
            href="https://github.com/search?q=amby-theme.json&type=code"
            target="_blank"
            rel="noreferrer"
          >
            <ExternalLink className="size-3.5" />
            {t("settings.appearance.discoverThemes")}
          </a>
        </div>
      </div>
      {removed && (
        <NoticeShell
          level="info"
          variant="calm"
          data-testid="theme-removed"
          className="mx-4 my-2 flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs/[inherit]"
        >
          <NoticeLevelIcon level="info" className="size-3.5 shrink-0" />
          <span className="min-w-0 flex-1">
            {t("settings.appearance.themeRemoved", { name: removed.theme.name })}
          </span>
          <Button type="button" variant="outline" size="sm" onClick={() => void restoreTheme()}>
            {t("settings.appearance.themeUndo")}
          </Button>
        </NoticeShell>
      )}
      {importNotice && <NoticeLine text={importNotice} className="px-4 py-2" />}
      {editor && (
        <ThemeEditorDialog
          launch={editor}
          themes={themes}
          onSave={saveEditedTheme}
          onClose={() => setEditor(null)}
        />
      )}
    </>
  )
}
