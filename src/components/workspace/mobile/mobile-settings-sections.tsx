import { useTranslation } from "react-i18next"
import { Check, FolderOpen, Monitor, Palette, PencilLine, Sparkles, Type } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { AmbySelect } from "@/components/ui/amby-select"
import { SUPPORTED_LANGUAGES, setLanguage } from "@/lib/i18n"
import { ACCENT_HEX } from "@/lib/themes"
import { userColorStyle } from "@/themes/user-color-style"
import {
  ACCENTS,
  type ContentWidth,
  type Density,
  type FontFamily,
  type Language,
  type NotePagesPref,
  type ViewModePref,
} from "../app-config"
import { Row, SettingsGroup } from "../settings/settings-common"
import {
  DataTab,
  DeleteConfirmationSetting,
  DeleteModeSetting,
  FolderClickSetting,
} from "../settings/settings-data"
import { ThemeLibrary } from "../settings/settings-theme-library"
import { useSettingsStore } from "../use-settings-store"

/** The phone settings pages: the rows of the desktop window, drawn as the phone's cards. */

function Segment<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: T
  options: readonly (readonly [T, string])[]
  onChange: (value: T) => void
}) {
  return (
    <section className="amby-mobile-settings-section">
      <p className="amby-mobile-search-heading">{label}</p>
      <div className="amby-mobile-segment" role="group" aria-label={label}>
        {options.map(([option, text]) => (
          <Button
            variant="custom"
            key={option}
            type="button"
            className="amby-mobile-seg-btn"
            aria-pressed={value === option}
            onClick={() => onChange(option)}
          >
            {text}
          </Button>
        ))}
      </div>
    </section>
  )
}

export function GeneralSettings({ vault }: { vault: string | null }) {
  const { t } = useTranslation()
  const prefs = useSettingsStore((s) => s.prefs)
  const setPrefs = useSettingsStore((s) => s.setPrefs)
  return (
    <>
      <SettingsGroup title={t("settings.appearance.language")} icon={Sparkles}>
        <Row label={t("settings.appearance.language")}>
          <AmbySelect
            aria-label={t("settings.appearance.language")}
            value={prefs.language}
            onValueChange={(value) => {
              void setLanguage(value as Language)
              void setPrefs({ language: value as Language })
            }}
            options={SUPPORTED_LANGUAGES.map(({ code, nativeName }) => ({
              value: code,
              label: nativeName,
            }))}
          />
        </Row>
      </SettingsGroup>
      <SettingsGroup title={t("settings.groups.workspace")} icon={Monitor}>
        <DeleteModeSetting />
        <DeleteConfirmationSetting vault={vault} />
        <FolderClickSetting />
      </SettingsGroup>
      <SettingsGroup title={t("settings.groups.startup")} icon={Sparkles}>
        <Row label={t("settings.startup.reopenLastVault")}>
          <Switch
            checked={prefs.startup.reopenLastVault}
            onCheckedChange={(reopenLastVault) =>
              void setPrefs({ startup: { ...prefs.startup, reopenLastVault } })
            }
          />
        </Row>
        <Row label={t("settings.startup.restoreSession")}>
          <Switch
            checked={prefs.startup.restoreSession}
            onCheckedChange={(restoreSession) =>
              void setPrefs({ startup: { ...prefs.startup, restoreSession } })
            }
          />
        </Row>
      </SettingsGroup>
      <SettingsGroup title={t("settings.groups.data")} icon={FolderOpen}>
        <DataTab vault={vault} />
      </SettingsGroup>
    </>
  )
}

export function AppearanceSettings() {
  const { t } = useTranslation()
  const prefs = useSettingsStore((s) => s.prefs)
  const themes = useSettingsStore((s) => s.themes)
  const setPrefs = useSettingsStore((s) => s.setPrefs)
  const setThemes = useSettingsStore((s) => s.setThemes)
  return (
    <>
      <SettingsGroup title={t("settings.appearance.themeLibrary")} icon={Palette}>
        <ThemeLibrary
          selectedThemeId={prefs.theme}
          themes={themes}
          onSelect={(theme) => void setPrefs({ theme })}
          onThemesChange={setThemes}
          showModeChoice={false}
        />
        <div className="amby-mobile-accent-row">
          <span className="amby-mobile-accent-label">{t("settings.appearance.accent")}</span>
          <div role="group" aria-label={t("settings.appearance.accent")}>
            {ACCENTS.map((accent) => (
              <Button
                variant="custom"
                key={accent}
                type="button"
                className="amby-mobile-accent"
                aria-label={t(`welcome.appearance.accents.${accent}`)}
                aria-pressed={prefs.accent === accent}
                style={userColorStyle({ background: ACCENT_HEX[accent] })}
                onClick={() => void setPrefs({ accent })}
              >
                {prefs.accent === accent && <Check className="size-4" aria-hidden="true" />}
              </Button>
            ))}
          </div>
        </div>
      </SettingsGroup>
      <SettingsGroup title={t("mobile.settings.fileTree")} icon={Palette}>
        <Row label={t("settings.appearance.rainbowTree")}>
          <Switch
            checked={prefs.rainbowTree}
            onCheckedChange={(rainbowTree) => void setPrefs({ rainbowTree })}
          />
        </Row>
        <Row label={t("settings.appearance.treeGuides")}>
          <Switch
            checked={prefs.treeGuides}
            onCheckedChange={(treeGuides) => void setPrefs({ treeGuides })}
          />
        </Row>
      </SettingsGroup>
      <SettingsGroup title={t("settings.groups.typography")} icon={Type}>
        <Row label={t("settings.appearance.fontFamily")}>
          <AmbySelect
            aria-label={t("settings.appearance.fontFamily")}
            value={prefs.fontFamily}
            onValueChange={(value) => void setPrefs({ fontFamily: value as FontFamily })}
            options={[
              { value: "system", label: t("settings.appearance.fontSystem") },
              { value: "sans", label: t("settings.appearance.fontSans") },
              { value: "serif", label: t("settings.appearance.fontSerif") },
              { value: "mono", label: t("settings.appearance.fontMono") },
            ]}
          />
        </Row>
      </SettingsGroup>
    </>
  )
}

export function InterfaceSettings() {
  const { t } = useTranslation()
  const prefs = useSettingsStore((s) => s.prefs)
  const setPrefs = useSettingsStore((s) => s.setPrefs)
  const widths = (["normal", "wide", "full"] as const).map((value) => ({
    value,
    label: t(`settings.editor.${value}`),
  }))
  return (
    <>
      <Segment<Density>
        label={t("settings.appearance.density")}
        value={prefs.density}
        options={[
          ["compact", t("settings.appearance.compact")],
          ["comfortable", t("settings.appearance.comfortable")],
        ]}
        onChange={(density) => void setPrefs({ density })}
      />
      <SettingsGroup title={t("settings.groups.interface")} icon={Monitor}>
        <Row label={t("settings.interface.rightPanel")}>
          <Switch
            aria-label={t("settings.interface.rightPanel")}
            checked={prefs.docks.rightEnabled}
            onCheckedChange={(rightEnabled) =>
              void setPrefs({ docks: { ...prefs.docks, rightEnabled } })
            }
          />
        </Row>
        <Row label={t("settings.interface.bottomBar")}>
          <Switch
            aria-label={t("settings.interface.bottomBar")}
            checked={prefs.editor.showAreaControls ?? true}
            onCheckedChange={(showAreaControls) =>
              void setPrefs({ editor: { ...prefs.editor, showAreaControls } })
            }
          />
        </Row>
        <Row label={t("settings.interface.noteWidth")}>
          <AmbySelect
            aria-label={t("settings.interface.noteWidth")}
            value={prefs.editor.contentWidth}
            onValueChange={(value) =>
              void setPrefs({ editor: { ...prefs.editor, contentWidth: value as ContentWidth } })
            }
            options={widths}
          />
        </Row>
        <Row label={t("settings.interface.databaseWidth")}>
          <AmbySelect
            aria-label={t("settings.interface.databaseWidth")}
            value={prefs.editor.databaseContentWidth}
            onValueChange={(value) =>
              void setPrefs({
                editor: { ...prefs.editor, databaseContentWidth: value as ContentWidth },
              })
            }
            options={widths}
          />
        </Row>
      </SettingsGroup>
    </>
  )
}

const AUTOSAVE_CHOICES = [200, 500, 1000, 2000, 5000, 10000]

export function EditorSettings() {
  const { t, i18n } = useTranslation()
  const prefs = useSettingsStore((s) => s.prefs)
  const setPrefs = useSettingsStore((s) => s.setPrefs)
  const current = prefs.editor.autosaveMs
  // A delay typed on the computer stays in the list beside the phone's choices.
  const delays = [...new Set([...AUTOSAVE_CHOICES, current])].sort((a, b) => a - b)
  return (
    <>
      <Segment<ViewModePref>
        label={t("settings.editor.defaultViewMode")}
        value={prefs.editor.defaultViewMode}
        options={[
          ["live", t("settings.editor.live")],
          ["source", t("settings.editor.source")],
          ["read", t("settings.editor.read")],
        ]}
        onChange={(defaultViewMode) =>
          void setPrefs({ editor: { ...prefs.editor, defaultViewMode } })
        }
      />
      <SettingsGroup title={t("settings.groups.editing")} icon={PencilLine}>
        <Row label={t("settings.editor.autosave")} help={t("settings.editor.autosaveHint")}>
          <AmbySelect
            aria-label={t("settings.editor.autosave")}
            value={String(current)}
            onValueChange={(value) =>
              void setPrefs({ editor: { ...prefs.editor, autosaveMs: Number(value) } })
            }
            options={delays.map((ms) => ({
              value: String(ms),
              label: new Intl.NumberFormat(i18n.language, {
                style: "unit",
                unit: "millisecond",
              }).format(ms),
            }))}
          />
        </Row>
        <Row label={t("settings.editor.notePages")} help={t("settings.editor.notePagesHint")}>
          <AmbySelect
            aria-label={t("settings.editor.notePages")}
            value={prefs.editor.notePages}
            onValueChange={(value) =>
              void setPrefs({ editor: { ...prefs.editor, notePages: value as NotePagesPref } })
            }
            options={[
              { value: "flagged", label: t("settings.editor.notePagesFlagged") },
              { value: "always", label: t("settings.editor.notePagesAlways") },
              { value: "off", label: t("settings.editor.notePagesOff") },
            ]}
          />
        </Row>
      </SettingsGroup>
    </>
  )
}
