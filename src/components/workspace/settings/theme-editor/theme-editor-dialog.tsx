import * as React from "react"
import { useTranslation } from "react-i18next"
import { RotateCcw } from "lucide-react"
import { Badge } from "@/components/ui/primitives"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { IconButton } from "@/components/ui/icon-button"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { confirm } from "@/lib/confirm"
import { moduleHost } from "@/lib/modules"
import type { ThemeDefinition } from "@/lib/themes"
import {
  buildEditorCategories,
  buildSavedTheme,
  themeIdFromName,
  tokenLabel,
  validateEditorValue,
  validateThemeName,
  type EditorCategoryId,
  type EditorGroup,
  type EditorToken,
} from "@/themes/theme-editor-model"
import { pluginTokenKind } from "@/themes/plugin-tokens"
import { userColorStyle } from "@/themes/user-color-style"
import { DEFAULT_PREFS } from "../../app-config"
import { useSettingsStore } from "../../use-settings-store"
import { NoticeLine } from "../../notices/notice-line"
import { ThemeEditorPreview } from "./theme-editor-preview"
import { useThemePreview } from "./use-theme-preview"

export interface ThemeEditorLaunch {
  /** The stored theme being edited. Absent when the editor creates a new theme. */
  original?: ThemeDefinition
  name: string
  mode: "light" | "dark"
  tokens: Record<string, string>
  plugins?: Record<string, Record<string, string>>
  /** Values a row returns to on reset: the theme the draft was copied from, if any. */
  baseTokens: Record<string, string>
}

type Plugins = Record<string, Record<string, string>>

function clonePlugins(plugins: Plugins | undefined): Plugins {
  return Object.fromEntries(
    Object.entries(plugins ?? {}).map(([id, section]) => [id, { ...section }]),
  )
}

interface RowProps {
  token: EditorToken
  label: string
  value: string
  text: string | undefined
  placeholder: string
  modified: boolean
  readOnly?: boolean
  invalid: boolean
  onChange: (text: string) => void
  onReset: () => void
}

function TokenRow({
  token,
  label,
  value,
  text,
  placeholder,
  modified,
  readOnly,
  invalid,
  onChange,
  onReset,
}: RowProps) {
  const { t } = useTranslation()
  const shown = text ?? value
  const errorId = React.useId()
  const swatch = invalid ? "" : shown || placeholder
  return (
    <div className="flex flex-col gap-1 py-1.5">
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <div className="truncate text-xs font-medium text-fg">{label}</div>
          {label !== token.name && (
            <code className="block truncate text-2xs text-fg-muted">{token.name}</code>
          )}
        </div>
        {token.kind === "color" && (
          <span
            aria-hidden="true"
            className="size-5 shrink-0 rounded-sm border border-line"
            style={userColorStyle({ backgroundColor: swatch })}
          />
        )}
        <Input
          value={shown}
          readOnly={readOnly}
          placeholder={placeholder}
          spellCheck={false}
          aria-label={t("settings.appearance.themeEditor.valueFor", { name: label })}
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? errorId : undefined}
          onChange={(event) => onChange(event.target.value)}
          className="h-8 w-48 font-mono text-xs"
        />
        {!readOnly && (
          <IconButton
            label={t("settings.appearance.themeEditor.resetToken", { name: label })}
            disabled={!modified && !invalid}
            onClick={onReset}
          >
            <RotateCcw />
          </IconButton>
        )}
      </div>
      {invalid && (
        <NoticeLine
          id={errorId}
          level="warning"
          text={t("settings.appearance.themeEditor.invalidValue")}
        />
      )}
    </div>
  )
}

export function ThemeEditorDialog({
  launch,
  themes,
  onSave,
  onClose,
}: {
  launch: ThemeEditorLaunch
  themes: ThemeDefinition[]
  /** Writes the theme into the library. Resolves to false when saving failed (the editor stays open). */
  onSave: (theme: ThemeDefinition) => Promise<boolean>
  onClose: () => void
}) {
  const { t } = useTranslation()
  const te = (key: string, options?: { name: string }) =>
    options
      ? t(`settings.appearance.themeEditor.${key}`, options)
      : t(`settings.appearance.themeEditor.${key}`)
  const prefs = useSettingsStore((state) => state.prefs)
  const { original } = launch
  const [name, setName] = React.useState(launch.name)
  const [mode, setMode] = React.useState(launch.mode)
  const [tokens, setTokens] = React.useState(() => ({ ...launch.tokens }))
  const [plugins, setPlugins] = React.useState(() => clonePlugins(launch.plugins))
  // What the person typed in a row; a row with invalid text keeps its last valid value in `tokens`.
  const [typed, setTyped] = React.useState<Record<string, string>>({})
  const [invalid, setInvalid] = React.useState<ReadonlySet<string>>(new Set())
  const [categoryId, setCategoryId] = React.useState<EditorCategoryId>("color")
  const [query, setQuery] = React.useState("")
  const [saving, setSaving] = React.useState(false)
  const asking = React.useRef(false)
  const initial = React.useRef(
    JSON.stringify([launch.name, launch.mode, launch.tokens, launch.plugins ?? {}]),
  )

  const activeTokens = moduleHost.getActivePluginTokens()
  const categories = React.useMemo(() => buildEditorCategories(activeTokens), [activeTokens])
  const { base, keepApplied } = useThemePreview({ tokens, plugins, mode }, prefs)
  const accentLocked = prefs.accent !== DEFAULT_PREFS.accent

  const nameProblem = validateThemeName(name, themes, original?.id)
  const dirty = JSON.stringify([name, mode, tokens, plugins]) !== initial.current
  const canSave = !nameProblem && invalid.size === 0 && !saving

  function valueOf(token: EditorToken): string {
    return (token.pluginId ? plugins[token.pluginId]?.[token.name] : tokens[token.name]) ?? ""
  }

  function baseValueOf(token: EditorToken): string | undefined {
    return token.pluginId ? undefined : launch.baseTokens[token.name]
  }

  function setValue(token: EditorToken, value: string | undefined) {
    if (token.pluginId) {
      const pluginId = token.pluginId
      setPlugins((current) => {
        const section = { ...current[pluginId] }
        if (value === undefined) delete section[token.name]
        else section[token.name] = value
        return { ...current, [pluginId]: section }
      })
      return
    }
    setTokens((current) => {
      const next = { ...current }
      if (value === undefined) delete next[token.name]
      else next[token.name] = value
      return next
    })
  }

  function setInvalidFlag(tokenName: string, flag: boolean) {
    setInvalid((current) => {
      if (current.has(tokenName) === flag) return current
      const next = new Set(current)
      if (flag) next.add(tokenName)
      else next.delete(tokenName)
      return next
    })
  }

  function change(token: EditorToken, text: string) {
    setTyped((current) => ({ ...current, [token.name]: text }))
    if (text.trim() === "") {
      // An empty field means "no override": the value falls back to the base.
      setInvalidFlag(token.name, false)
      setValue(token, baseValueOf(token))
      return
    }
    const result = validateEditorValue(token, text)
    setInvalidFlag(token.name, !result.ok)
    if (result.ok) setValue(token, result.value)
  }

  function reset(token: EditorToken) {
    setTyped((current) => {
      const next = { ...current }
      delete next[token.name]
      return next
    })
    setInvalidFlag(token.name, false)
    setValue(token, baseValueOf(token))
  }

  async function requestClose() {
    if (saving || asking.current) return
    if (!dirty) {
      onClose()
      return
    }
    asking.current = true
    try {
      const discard = await confirm({
        title: te("discardTitle", { name: name.trim() || launch.name }),
        description: te("discardDescription"),
        confirmLabel: te("discardConfirm"),
        cancelLabel: te("keepEditing"),
        destructive: true,
      })
      if (discard) onClose()
    } finally {
      asking.current = false
    }
  }

  async function save() {
    if (!canSave) return
    setSaving(true)
    const trimmed = name.trim()
    const theme = buildSavedTheme({
      original,
      id: original?.id ?? themeIdFromName(trimmed),
      name: trimmed,
      mode,
      tokens,
      plugins,
    })
    let saved: boolean
    try {
      saved = await onSave(theme)
    } finally {
      setSaving(false)
    }
    if (!saved) return
    keepApplied()
    onClose()
  }

  // Core tokens have a localized label per language; a plugin token uses the description its manifest declares.
  const labelOf = (token: EditorToken): string =>
    token.pluginId
      ? token.description || tokenLabel(token.name)
      : t(`settings.appearance.themeEditor.tokens.${token.name.slice(2)}`, {
          defaultValue: tokenLabel(token.name),
        })

  const words = query.trim().toLocaleLowerCase().split(/\s+/u).filter(Boolean)
  const matches = (token: EditorToken) => {
    if (words.length === 0) return true
    const haystack = `${token.name} ${labelOf(token)} ${token.description}`.toLocaleLowerCase()
    return words.every((word) => haystack.includes(word))
  }

  const searching = words.length > 0
  const visible: { key: string; title: string; group: EditorGroup }[] = []
  for (const category of categories) {
    if (!searching && category.id !== categoryId) continue
    for (const group of category.groups) {
      const tokensShown = group.tokens.filter(matches)
      if (tokensShown.length === 0) continue
      visible.push({
        key: `${category.id}/${group.id}/${group.pluginId ?? ""}`,
        title: group.pluginId ?? te(`group.${group.id}`),
        group: { ...group, tokens: tokensShown },
      })
    }
  }
  // Stored overrides of plugins that are not installed are shown read-only and saved unchanged.
  const absent = Object.entries(plugins)
    .filter(([id, section]) => !activeTokens.has(id) && Object.keys(section).length > 0)
    .map(([id, section]) => ({
      id,
      tokens: Object.entries(section).filter(
        ([tokenName]) =>
          !searching || words.every((word) => `${id} ${tokenName}`.toLowerCase().includes(word)),
      ),
    }))
    .filter((entry) => entry.tokens.length > 0)
  const showAbsent = searching || categoryId === "plugins"

  const rowFor = (token: EditorToken) => {
    const label = labelOf(token)
    const value = valueOf(token)
    const baseValue = baseValueOf(token)
    return (
      <TokenRow
        key={token.name}
        token={token}
        label={label}
        value={value}
        text={typed[token.name]}
        placeholder={baseValue ?? base[token.name] ?? ""}
        modified={value !== (baseValue ?? "")}
        invalid={invalid.has(token.name)}
        onChange={(text) => change(token, text)}
        onReset={() => reset(token)}
      />
    )
  }

  return (
    <Dialog open onOpenChange={(open) => !open && void requestClose()}>
      <DialogContent
        className="flex h-[85vh] max-h-[52rem] flex-col gap-3 sm:max-w-6xl"
        onInteractOutside={(event) => event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>{original ? te("title") : launch.name}</DialogTitle>
          <DialogDescription>{te("description")}</DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-start gap-3">
          <div className="flex min-w-48 flex-1 flex-col gap-1">
            <label htmlFor="theme-editor-name" className="text-xs font-medium text-fg-muted">
              {te("name")}
            </label>
            <Input
              id="theme-editor-name"
              value={name}
              maxLength={80}
              aria-invalid={nameProblem ? true : undefined}
              onChange={(event) => setName(event.target.value)}
              className="h-8"
            />
            {nameProblem && (
              <NoticeLine
                level="warning"
                text={te(nameProblem === "required" ? "nameRequired" : "nameTaken")}
              />
            )}
          </div>
          <div className="flex flex-col gap-1">
            <span className="text-xs font-medium text-fg-muted">
              {t("settings.appearance.themeMode")}
            </span>
            <Select value={mode} onValueChange={(value) => setMode(value as "light" | "dark")}>
              <SelectTrigger
                aria-label={t("settings.appearance.themeMode")}
                className="h-8 w-36 data-[size=default]:h-8"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="light">{t("settings.appearance.themeLight")}</SelectItem>
                <SelectItem value="dark">{t("settings.appearance.themeDark")}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="flex min-w-48 flex-1 flex-col gap-1">
            <label htmlFor="theme-editor-search" className="text-xs font-medium text-fg-muted">
              {te("search")}
            </label>
            <Input
              id="theme-editor-search"
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className="h-8"
            />
          </div>
        </div>

        <div className="grid min-h-0 flex-1 grid-cols-[9rem_minmax(0,1fr)_18rem] gap-4">
          <nav aria-label={te("categoriesLabel")} className="flex flex-col gap-0.5">
            {categories.map((category) => (
              <Button
                key={category.id}
                type="button"
                variant={!searching && category.id === categoryId ? "secondary" : "row"}
                size="sm"
                aria-current={!searching && category.id === categoryId ? "true" : undefined}
                onClick={() => {
                  setQuery("")
                  setCategoryId(category.id)
                }}
                className="justify-start"
              >
                {te(`category.${category.id}`)}
              </Button>
            ))}
          </nav>

          <div className="min-h-0 overflow-y-auto pr-1">
            {accentLocked && (searching || categoryId === "color") && (
              <NoticeLine level="info" text={te("accentLocked")} className="mb-2" />
            )}
            {visible.map(({ key, title, group }) => (
              <section key={key} aria-label={title} className="mb-3">
                <h4 className="sticky top-0 z-sticky bg-surface py-1 text-xs font-medium text-fg-muted">
                  {title}
                </h4>
                <div className="divide-y divide-line-subtle">{group.tokens.map(rowFor)}</div>
              </section>
            ))}
            {showAbsent &&
              absent.map((entry) => (
                <section key={`absent/${entry.id}`} aria-label={entry.id} className="mb-3">
                  <h4 className="sticky top-0 z-sticky flex items-center gap-2 bg-surface py-1 text-xs font-medium text-fg-muted">
                    {entry.id}
                    <Badge>{te("notInstalled")}</Badge>
                  </h4>
                  <p className="pb-1 text-2xs text-fg-muted">{te("notInstalledHint")}</p>
                  <div className="divide-y divide-line-subtle">
                    {entry.tokens.map(([tokenName, tokenValue]) => (
                      <TokenRow
                        key={tokenName}
                        token={{
                          name: tokenName,
                          kind: pluginTokenKind(entry.id, tokenName) ?? "color",
                          description: "",
                          groupId: "plugin",
                          pluginId: entry.id,
                        }}
                        label={tokenName}
                        value={tokenValue}
                        text={undefined}
                        placeholder=""
                        modified={false}
                        readOnly
                        invalid={false}
                        onChange={() => undefined}
                        onReset={() => undefined}
                      />
                    ))}
                  </div>
                </section>
              ))}
            {visible.length === 0 && !(showAbsent && absent.length > 0) && (
              <p className="py-6 text-center text-xs text-fg-muted">
                {te(searching ? "noMatches" : "noPlugins")}
              </p>
            )}
          </div>

          <ThemeEditorPreview />
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => void requestClose()}>
            {t("common.cancel")}
          </Button>
          <Button type="button" disabled={!canSave} onClick={() => void save()}>
            {te("save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
