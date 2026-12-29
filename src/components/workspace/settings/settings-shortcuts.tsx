"use client"

import * as React from "react"
import { useTranslation } from "react-i18next"
import { RotateCcw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { usePluginCommands } from "../plugins/plugin-commands"
import { useSettingsStore } from "../use-settings-store"
import {
  DEFAULT_SHORTCUTS,
  SHORTCUT_DEFINITIONS,
  formatShortcut,
  shortcutFromEvent,
} from "../keyboard-shortcuts"

interface ShortcutRow {
  id: string
  label: string
  binding: string | null
  isDefault: boolean
  save: (binding: string) => void
  reset: () => void
}

export function ShortcutsTab() {
  const { t } = useTranslation()
  const shortcuts = useSettingsStore((state) => state.prefs.shortcuts)
  const pluginShortcuts = useSettingsStore((state) => state.prefs.pluginShortcuts)
  const setPrefs = useSettingsStore((state) => state.setPrefs)
  const pluginCommands = usePluginCommands()
  const [recording, setRecording] = React.useState<string | null>(null)
  // Why the last keys were refused, shown in the row they were for.
  const [message, setMessage] = React.useState<{ id: string; text: string } | null>(null)

  const appRows: ShortcutRow[] = SHORTCUT_DEFINITIONS.map(({ id, labelKey, defaultBinding }) => {
    const save = (binding: string) => void setPrefs({ shortcuts: { ...shortcuts, [id]: binding } })
    return {
      id,
      label: t(labelKey),
      binding: shortcuts[id],
      isDefault: shortcuts[id] === defaultBinding,
      save,
      reset: () => updateShortcut(id, defaultBinding, save),
    }
  })
  const pluginRows: ShortcutRow[] = pluginCommands.map((command) => ({
    id: command.key,
    label: `${command.pluginName}: ${command.title}`,
    binding: command.shortcut,
    isDefault: command.isDefaultShortcut,
    save: (binding) =>
      void setPrefs({ pluginShortcuts: { ...pluginShortcuts, [command.key]: binding } }),
    reset: () => {
      const { [command.key]: _removed, ...rest } = pluginShortcuts
      setMessage(null)
      void setPrefs({ pluginShortcuts: rest })
    },
  }))

  function updateShortcut(id: string, binding: string, save: (binding: string) => void) {
    const conflict = [...appRows, ...pluginRows].find(
      (row) => row.id !== id && row.binding === binding,
    )
    if (conflict) {
      setMessage({ id, text: t("settings.shortcuts.conflict", { action: conflict.label }) })
      return
    }
    setMessage(null)
    setRecording(null)
    save(binding)
  }

  const renderRow = (row: ShortcutRow) => {
    const isRecording = recording === row.id
    return (
      <div key={row.id} className="flex min-h-14 items-center justify-between gap-4 px-3 py-2.5">
        <div className="min-w-0 text-ui text-fg">
          {row.label}
          {message?.id === row.id && (
            <p role="alert" className="mt-0.5 text-2xs text-danger">
              {message.text}
            </p>
          )}
        </div>
        <div className="flex w-42 min-w-0 shrink-0 items-center gap-1.5">
          <Button
            variant={null}
            size={null}
            type="button"
            aria-label={t("settings.shortcuts.change", { action: row.label })}
            aria-pressed={isRecording}
            onClick={(event) => {
              // WebKit does not focus a clicked button, and the keys go to the focused element.
              event.currentTarget.focus()
              setMessage(null)
              setRecording(row.id)
            }}
            onBlur={() => setRecording((current) => (current === row.id ? null : current))}
            onKeyDown={(event) => {
              if (!isRecording) return
              event.preventDefault()
              event.stopPropagation()
              if (event.key === "Escape") {
                setRecording(null)
                setMessage(null)
                return
              }
              const result = shortcutFromEvent(event)
              if (result.status === "modifier-only") return
              if (result.status === "needs-modifier") {
                setMessage({ id: row.id, text: t("settings.shortcuts.needsModifier") })
                return
              }
              updateShortcut(row.id, result.binding, row.save)
            }}
            className={cn(
              "h-auto min-w-0 shrink text-left whitespace-normal w-full border px-3 py-1.5 font-mono text-2xs font-normal",
              isRecording
                ? "border-accent bg-accent/10 text-accent"
                : "border-line bg-surface-raised text-fg-muted hover:bg-surface-hover hover:text-fg",
            )}
          >
            {isRecording
              ? t("settings.shortcuts.recording")
              : row.binding
                ? formatShortcut(row.binding)
                : t("settings.shortcuts.notSet")}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            disabled={row.isDefault}
            title={t("settings.shortcuts.resetOne")}
            aria-label={t("settings.shortcuts.resetOne")}
            onClick={row.reset}
          >
            <RotateCcw className="size-3.5" />
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-4 py-1">
      <div className="flex items-start justify-between gap-4">
        <div className="max-w-2xl space-y-1 text-xs/[inherit] text-fg-muted">
          <p>{t("settings.shortcuts.description")}</p>
          <p>{t("settings.shortcuts.recordingHint")}</p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            setRecording(null)
            setMessage(null)
            void setPrefs({ shortcuts: { ...DEFAULT_SHORTCUTS }, pluginShortcuts: {} })
          }}
        >
          <RotateCcw className="size-3.5" />
          {t("settings.shortcuts.resetAll")}
        </Button>
      </div>

      <div className="divide-y divide-line rounded-lg border border-line">
        {appRows.map(renderRow)}
      </div>

      {pluginRows.length > 0 && (
        <section className="flex flex-col gap-2">
          <h3 className="text-ui font-medium text-fg">{t("settings.tabs.plugins")}</h3>
          <div className="divide-y divide-line rounded-lg border border-line">
            {pluginRows.map(renderRow)}
          </div>
        </section>
      )}
    </div>
  )
}
