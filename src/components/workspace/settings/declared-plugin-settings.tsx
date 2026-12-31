import * as React from "react"
import { useTranslation } from "react-i18next"
import { AmbySelect } from "@/components/ui/amby-select"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { isEnterKey } from "@/lib/keyboard"
import { errorType, logger } from "@/lib/logger"
import {
  fitsSettingField,
  validSettingFields,
  type PluginSettingField,
  type PluginSettingsApi,
  type PluginSettingsData,
} from "@/lib/modules/host/plugin-settings"
import { NoticeLine } from "../notices/notice-line"
import { Row, selectTrigger } from "./settings-common"

/** Saves on leaving the field, so that a number is not stored digit by digit. */
function DraftInput({
  field,
  value,
  label,
  onCommit,
}: {
  field: Extract<PluginSettingField, { type: "text" | "number" }>
  value: unknown
  label: string
  onCommit: (value: string | number) => void
}) {
  const [draft, setDraft] = React.useState(String(value))
  React.useEffect(() => setDraft(String(value)), [value])
  const commit = () => {
    const next = field.type === "number" ? (draft.trim() ? Number(draft) : NaN) : draft
    if (next === value) return
    if (fitsSettingField(field, next)) onCommit(next)
    else setDraft(String(value))
  }
  return (
    <Input
      aria-label={label}
      className="w-44"
      {...(field.type === "number"
        ? { type: "number", min: field.min, max: field.max, step: field.step }
        : { type: "text", placeholder: field.placeholder })}
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (isEnterKey(event)) commit()
      }}
    />
  )
}

/** The settings a plugin declared, drawn the way Amby's own are. */
export function DeclaredPluginSettings({
  namespace,
  api,
  fields,
}: {
  /** The plugin's ID: its translation resources are kept under it. */
  namespace: string
  api: Pick<PluginSettingsApi, "values" | "update">
  fields: readonly PluginSettingField[]
}) {
  const { t } = useTranslation()
  const declared = React.useMemo(() => validSettingFields(fields), [fields])
  const [values, setValues] = React.useState<PluginSettingsData | null>(null)
  const [failed, setFailed] = React.useState(false)
  const sections = React.useMemo(() => {
    const groups = new Map<string, PluginSettingField[]>()
    for (const field of declared) {
      const section = field.section ?? ""
      groups.set(section, [...(groups.get(section) ?? []), field])
    }
    return [...groups]
  }, [declared])
  // A plugin's text may be a key of its resources or the text itself.
  const text = (value: string) => t(value, { ns: namespace, defaultValue: value })

  const report = React.useCallback((error: unknown) => {
    setFailed(true)
    logger.warn("settings.plugin_fields_failed", { errorType: errorType(error) })
  }, [])

  React.useEffect(() => {
    let current = true
    savesRef.current = {}
    api.values(declared).then(
      (loaded) => current && setValues(loaded),
      (error: unknown) => current && report(error),
    )
    return () => {
      current = false
    }
  }, [api, declared, report])

  // Per key: what is known to be saved, the newest save asked for, and whether that one failed.
  const savesRef = React.useRef<
    Record<string, { saved: unknown; savedSeq: number; seq: number; failed: boolean }>
  >({})
  const save = (field: PluginSettingField, value: unknown) => {
    const state = (savesRef.current[field.key] ??= {
      saved: values?.[field.key],
      savedSeq: 0,
      seq: 0,
      failed: false,
    })
    const seq = ++state.seq
    state.failed = false
    const show = (shown: unknown) => setValues((now) => ({ ...now, [field.key]: shown }))
    setFailed(false)
    show(value)
    api.update(field.scope ?? "vault", { [field.key]: value }).then(
      () => {
        if (seq < state.savedSeq) return
        state.saved = value
        state.savedSeq = seq
        // The newest save has already failed: this one is what the plugin keeps.
        if (state.failed) show(value)
      },
      (error: unknown) => {
        if (state.seq !== seq) return
        state.failed = true
        show(state.saved)
        report(error)
      },
    )
  }

  return (
    <div className="mb-4">
      {failed && <NoticeLine role="alert" text={t("noteModules.saveFailed")} />}
      {values &&
        sections.map(([section, group]) => (
          <section key={section} className="mb-4 last:mb-0">
            {section && (
              <h3 className="mb-2 text-xs/[inherit] font-medium text-fg-muted">{text(section)}</h3>
            )}
            <div className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface-raised/30">
              {group.map((field) => {
                const label = text(field.label)
                const value = values[field.key]
                return (
                  <Row
                    key={field.key}
                    label={label}
                    hint={field.description ? text(field.description) : undefined}
                  >
                    {field.type === "toggle" ? (
                      <Switch
                        aria-label={label}
                        checked={value === true}
                        onCheckedChange={(checked) => save(field, checked)}
                      />
                    ) : field.type === "select" ? (
                      <AmbySelect
                        aria-label={label}
                        className={selectTrigger}
                        value={String(value)}
                        onValueChange={(next) => save(field, next)}
                        options={field.options.map((option) => ({
                          value: option.value,
                          label: text(option.label),
                        }))}
                      />
                    ) : (
                      <DraftInput
                        field={field}
                        value={value}
                        label={label}
                        onCommit={(next) => save(field, next)}
                      />
                    )}
                  </Row>
                )
              })}
            </div>
          </section>
        ))}
    </div>
  )
}
