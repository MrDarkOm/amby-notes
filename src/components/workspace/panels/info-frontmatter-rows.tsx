import { IconButton } from "@/components/ui/icon-button"
import { Button } from "@/components/ui/button"
import { parseOptionColors, parseOptions, optionColor, serializeOptions } from "../property-options"
import { OptionChip, OptionPicker } from "./option-picker"
import { PropertyOptionsEditor } from "./property-options-editor"
import { PROPERTY_TYPE_FALLBACKS, frontmatterPropertyIcon } from "./info-property-icons"
import { PropertyValueTextarea } from "./info-note-property-rows"
import { AmbySelect } from "@/components/ui/amby-select"
import * as React from "react"
import { Check, Trash2 } from "lucide-react"
import { useTranslation } from "react-i18next"
import { cn } from "@/lib/utils"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import type { FrontmatterProperty } from "@/lib/storage"
import { IconValue } from "../icon-value"
import { EmojiPickerPanel } from "../tiptap/EmojiPickerPanel"
import { isEnterKey } from "@/lib/keyboard"

function parseYamlList(value: string): string[] {
  const trimmed = value.trim()
  if (!trimmed) return []
  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    // A list that holds a comma in an item is written as JSON (З62).
    try {
      const parsed: unknown = JSON.parse(trimmed)
      if (Array.isArray(parsed) && parsed.every((item) => typeof item === "string")) {
        return parsed.filter(Boolean)
      }
    } catch {
      /* a flow list in the YAML form below */
    }
    return trimmed
      .slice(1, -1)
      .split(",")
      .map((item) => item.trim().replace(/^['"]|['"]$/gu, ""))
      .filter(Boolean)
  }
  const lines = trimmed.split("\n")
  const items: string[] = []
  let hasDash = false
  for (const line of lines) {
    const itemMatch = /^\s*-\s*(.+)$/u.exec(line)
    if (itemMatch) {
      hasDash = true
      items.push(itemMatch[1].trim().replace(/^['"]|['"]$/gu, ""))
    } else if (line.trim()) {
      items.push(line.trim().replace(/^['"]|['"]$/gu, ""))
    }
  }
  if (!hasDash && items.length === 1 && items[0].includes(",")) {
    return items[0]
      .split(",")
      .map((item) => item.trim().replace(/^['"]|['"]$/gu, ""))
      .filter(Boolean)
  }
  return items.filter(Boolean)
}

/** The list as the text the backend turns into a YAML list; a comma inside an item needs JSON. */
function listValueText(items: string[]): string {
  return items.some((item) => /[,"[\]]/u.test(item)) ? JSON.stringify(items) : items.join(", ")
}

/** The value of a select or a multi-select: its chips, and the window that chooses (З63 г). */
function OptionValue({
  multi,
  settings,
  selected,
  disabled,
  onSelect,
  onChangeSettings,
}: {
  multi: boolean
  settings: string
  selected: string[]
  disabled?: boolean
  onSelect: (selected: string[]) => void
  onChangeSettings?: (settings: string) => Promise<void> | void
}) {
  const [local, setLocal] = React.useState(settings)
  React.useEffect(() => setLocal(settings), [settings])
  const parsed = parseOptions(local)
  const colors = parseOptionColors(local)
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="row"
          size={null}
          type="button"
          data-testid="option-trigger"
          disabled={disabled}
          className="h-auto min-h-7 min-w-0 shrink flex-wrap gap-1 px-1 py-1 text-left text-xs whitespace-normal hover:bg-surface-hover/40 focus-visible:bg-surface-hover/40 disabled:pointer-events-auto disabled:opacity-100"
        >
          {selected.length > 0 ? (
            selected.map((value) => (
              <OptionChip
                key={value}
                label={value}
                color={parsed.options.includes(value) ? optionColor(value, colors) : "gray"}
              />
            ))
          ) : (
            <span className="text-fg-muted">—</span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        side="bottom"
        sideOffset={4}
        collisionPadding={16}
        className="z-popover w-auto rounded-xl border border-line bg-surface-overlay p-2 text-fg shadow-3"
      >
        <OptionPicker
          options={parsed.options}
          colors={colors}
          selected={selected}
          multi={multi}
          disabled={disabled}
          onSelect={onSelect}
          onOptionsChange={(change) => {
            const next = serializeOptions(change.options, parsed.default, change.colors)
            setLocal(next)
            if (next) void Promise.resolve(onChangeSettings?.(next)).catch(() => setLocal(settings))
          }}
        />
      </PopoverContent>
    </Popover>
  )
}

export function FrontmatterPropertyValue({
  property,
  propertyType,
  settings = "",
  onSave,
  onSaveList,
  onChangeSettings,
  disabled,
}: {
  property: FrontmatterProperty
  propertyType?: string
  settings?: string
  /** The options and their colours are written to `settings` (З62, З63). */
  onChangeSettings?: (settings: string) => Promise<void> | void
  onSave?: (value: string) => Promise<void>
  /** A list is written as its items, never glued with commas (docs/sync-plan.md, З62). */
  onSaveList?: (items: string[]) => Promise<void>
  disabled?: boolean
}) {
  const effectiveType =
    propertyType ||
    (property.valueKind === "checkbox" || property.value === "true" || property.value === "false"
      ? "checkbox"
      : property.valueKind === "number"
        ? "number"
        : property.valueKind === "date"
          ? "date"
          : property.valueKind === "list"
            ? "list"
            : property.valueKind === "url" ||
                property.value.startsWith("http://") ||
                property.value.startsWith("https://")
              ? "url"
              : "text")

  async function commitValue(next: string) {
    try {
      await onSave?.(next)
    } catch {
      /* The panel displays the write failure. */
    }
  }
  const [value, setValue] = React.useState(property.value)
  const [isEditingList, setIsEditingList] = React.useState(false)
  React.useEffect(() => setValue(property.value), [property.value])

  // The items of a list: from the header as they are; the text is only for the old payloads.
  const [localItems, setLocalItems] = React.useState<string[] | null>(null)
  React.useEffect(() => setLocalItems(null), [property.items, property.value])
  const currentItems = React.useMemo(
    () => localItems ?? (property.items?.length ? property.items : parseYamlList(value)),
    [localItems, property.items, value],
  )
  if (effectiveType === "checkbox") {
    const checked = value === "true"
    return (
      <div className="flex h-7 items-center px-1">
        <Button
          variant={null}
          size="icon-xs"
          type="button"
          role="checkbox"
          aria-checked={checked}
          aria-label={property.key}
          disabled={disabled}
          onClick={async () => {
            const next = checked ? "false" : "true"
            setValue(next)
            await commitValue(next)
          }}
          className={cn(
            "size-4 rounded border disabled:pointer-events-auto disabled:opacity-100",
            checked
              ? "border-accent bg-accent text-fg-on-accent"
              : "border-line bg-surface hover:border-accent/50",
          )}
        >
          {checked && <Check className="size-3" />}
        </Button>
      </div>
    )
  }

  if (effectiveType === "select") {
    return (
      <OptionValue
        multi={false}
        settings={settings}
        selected={value ? [value] : []}
        disabled={disabled}
        onChangeSettings={onChangeSettings}
        onSelect={(next) => {
          const chosen = next[0] ?? ""
          setValue(chosen)
          void commitValue(chosen)
        }}
      />
    )
  }

  if (effectiveType === "number") {
    return (
      <input
        type="number"
        aria-label={property.key}
        step="any"
        inputMode="decimal"
        value={value}
        disabled={disabled}
        onChange={(event) => setValue(event.target.value)}
        onBlur={(event) => {
          if (!event.currentTarget.validity.valid) {
            event.currentTarget.value = property.value
            setValue(property.value)
            return
          }
          if (value !== property.value) void commitValue(value)
        }}
        onKeyDown={(event) => {
          if (isEnterKey(event)) event.currentTarget.blur()
          if (event.key === "Escape") {
            setValue(property.value)
            event.currentTarget.blur()
          }
        }}
        className="amby-property-number h-7 w-full min-w-0 rounded-md bg-transparent px-1 font-mono text-xs tabular-nums text-fg outline-hidden focus:bg-surface-hover/40"
      />
    )
  }

  if (effectiveType === "date") {
    return (
      <input
        type="date"
        value={value}
        disabled={disabled}
        onChange={(event) => setValue(event.target.value)}
        onBlur={(event) => {
          if (!event.currentTarget.validity.valid) {
            event.currentTarget.value = property.value
            setValue(property.value)
            return
          }
          if (value !== property.value) void commitValue(value)
        }}
        className="h-7 w-full min-w-0 rounded-md bg-transparent px-1 text-xs text-fg outline-hidden focus:bg-surface-hover/40"
      />
    )
  }

  if (effectiveType === "list" && parseOptions(settings).options.length > 0) {
    return (
      <OptionValue
        multi
        settings={settings}
        selected={currentItems}
        disabled={disabled}
        onChangeSettings={onChangeSettings}
        onSelect={async (next) => {
          setLocalItems(next)
          if (onSaveList) {
            try {
              await onSaveList(next)
            } catch {
              /* The panel displays the write failure. */
            }
            return
          }
          const text = listValueText(next)
          setValue(text)
          await commitValue(text)
        }}
      />
    )
  }

  if (effectiveType === "list" && !isEditingList) {
    const items = parseYamlList(value)
    return (
      <Button
        variant="row"
        size={null}
        type="button"
        disabled={disabled}
        onClick={() => setIsEditingList(true)}
        className="h-auto min-h-7 min-w-0 shrink flex-wrap gap-1 px-1 py-1 text-left text-xs whitespace-normal hover:bg-surface-hover/40 focus-visible:bg-surface-hover/40 disabled:pointer-events-auto disabled:opacity-100"
      >
        {items.length > 0 ? (
          items.map((item, index) => (
            <span
              key={`${item}-${index}`}
              className="inline-flex items-center rounded bg-surface-sunken px-1.5 py-0.5 text-2xs font-medium text-fg"
            >
              {item}
            </span>
          ))
        ) : (
          <span className="text-fg-muted">—</span>
        )}
      </Button>
    )
  }

  return (
    <PropertyValueTextarea
      value={value}
      initialValue={property.value}
      disabled={Boolean(disabled)}
      onChange={setValue}
      onSave={async () => {
        setIsEditingList(false)
        if (value !== property.value) await commitValue(value)
      }}
      onReset={() => {
        setValue(property.value)
        setIsEditingList(false)
      }}
    />
  )
}

export function FrontmatterPropertyRow({
  property,
  iconValue,
  propertyType = "text",
  settings = "",
  onIconChange,
  onRename,
  onChangeType,
  onChangeSettings,
  onSave,
  onSaveList,
  onDelete,
  disabled,
}: {
  property: FrontmatterProperty
  iconValue?: string
  propertyType?: string
  settings?: string
  onIconChange?: (icon: string) => Promise<void> | void
  onRename?: (name: string) => Promise<void> | void
  onChangeType?: (type: string) => Promise<void> | void
  onChangeSettings?: (settings: string) => Promise<void> | void
  onSaveList?: (items: string[]) => Promise<void>
  onSave?: (value: string) => Promise<void>
  onDelete?: () => Promise<void>
  disabled?: boolean
}) {
  const { t } = useTranslation()
  const PropertyIcon = frontmatterPropertyIcon(property, propertyType)
  const [popoverOpen, setPopoverOpen] = React.useState(false)
  const [showEmojiPicker, setShowEmojiPicker] = React.useState(false)
  const [nameDraft, setNameDraft] = React.useState(property.key)
  const [selectedType, setSelectedType] = React.useState(propertyType)
  const [settingsDraft, setSettingsDraft] = React.useState(settings)
  const [isRenaming, setIsRenaming] = React.useState(false)
  const [currentIcon, setCurrentIcon] = React.useState(iconValue)
  const triggerRef = React.useRef<HTMLButtonElement>(null)
  const iconButtonRef = React.useRef<HTMLButtonElement>(null)
  const inputRef = React.useRef<HTMLInputElement>(null)

  React.useEffect(() => {
    setCurrentIcon(iconValue)
  }, [iconValue])

  const handleSelectIcon = React.useCallback(
    (newIcon: string) => {
      setCurrentIcon(newIcon)
      setShowEmojiPicker(false)
      void Promise.resolve(onIconChange?.(newIcon)).catch(() => setCurrentIcon(iconValue))
    },
    [iconValue, onIconChange],
  )

  const handleClearIcon = React.useCallback(() => {
    setCurrentIcon("")
    setShowEmojiPicker(false)
    void Promise.resolve(onIconChange?.("")).catch(() => setCurrentIcon(iconValue))
  }, [iconValue, onIconChange])

  React.useEffect(() => {
    if (!popoverOpen) {
      setNameDraft(property.key)
      setSelectedType(propertyType)
      setSettingsDraft(settings)
      setShowEmojiPicker(false)
    } else {
      setSelectedType(propertyType)
      setSettingsDraft(settings)
      requestAnimationFrame(() => {
        inputRef.current?.focus()
        inputRef.current?.select()
      })
    }
  }, [popoverOpen, property.key, propertyType, settings])

  // One rename at a time: the blur that follows Enter (the field is disabled while it goes on) and
  // the closing of the popover would otherwise send it again with the old name.
  const renaming = React.useRef(false)
  const commitRename = React.useCallback(async () => {
    if (renaming.current) return
    const trimmed = nameDraft.trim()
    if (!trimmed || trimmed === property.key) {
      setNameDraft(property.key)
      return
    }
    renaming.current = true
    try {
      setIsRenaming(true)
      await onRename?.(trimmed)
    } catch {
      setNameDraft(property.key)
    } finally {
      renaming.current = false
      setIsRenaming(false)
    }
  }, [nameDraft, onRename, property.key])

  const handleTypeChange = React.useCallback(
    async (nextType: string) => {
      setSelectedType(nextType)
      try {
        await onChangeType?.(nextType)
      } catch {
        setSelectedType(propertyType)
      }
    },
    [onChangeType, propertyType],
  )

  const handleSettingsCommit = React.useCallback(async () => {
    if (settingsDraft !== settings) {
      try {
        await onChangeSettings?.(settingsDraft)
      } catch {
        setSettingsDraft(settings)
      }
    }
  }, [onChangeSettings, settings, settingsDraft])

  return (
    <div
      role="listitem"
      className="group/item relative grid min-h-8 grid-cols-[minmax(7rem,42%)_minmax(0,1fr)] items-start gap-1"
    >
      <div className="flex min-h-8 min-w-0 items-start py-0.5">
        <Popover
          open={popoverOpen}
          onOpenChange={(open) => {
            if (!open) {
              if (settingsDraft !== settings) {
                void handleSettingsCommit()
              }
              void commitRename()
            }
            setPopoverOpen(open)
          }}
        >
          <PopoverTrigger asChild>
            <button
              ref={triggerRef}
              type="button"
              disabled={disabled}
              className={
                /* The property row opens its editor and includes the icon and full property label. */ cn(
                  "group/property flex h-7 min-h-7 w-full min-w-0 items-center gap-1.5 rounded-md px-1.5 text-left outline-hidden",
                  !disabled &&
                    "hover:bg-surface-hover/60 focus-visible:ring-1 focus-visible:ring-focus cursor-pointer",
                  popoverOpen && "bg-surface-hover/60",
                )
              }
              title={property.key}
              aria-label={property.key}
            >
              <div className="flex size-4 shrink-0 items-center justify-center leading-none text-fg-muted group-hover/property:text-fg">
                <IconValue
                  value={currentIcon && currentIcon !== "◆" ? currentIcon : undefined}
                  fallback={<PropertyIcon className="size-3.5" aria-hidden="true" />}
                  className="size-3.5"
                />
              </div>
              <span className="min-w-0 flex-1 truncate text-xs leading-4 text-fg-muted group-hover/property:text-fg">
                {property.key}
              </span>
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="start"
            side="bottom"
            sideOffset={4}
            collisionPadding={16}
            className={cn(
              "z-popover",
              showEmojiPicker
                ? "w-auto border-0 bg-transparent p-0 shadow-none"
                : "w-64 rounded-xl border border-line bg-surface-overlay p-2 text-fg shadow-3",
            )}
            onKeyDown={(event) => {
              if (event.key === "Escape" && showEmojiPicker) {
                event.stopPropagation()
                event.preventDefault()
                setShowEmojiPicker(false)
              }
            }}
            onCloseAutoFocus={(event) => event.preventDefault()}
          >
            {showEmojiPicker ? (
              <EmojiPickerPanel
                triggerRef={iconButtonRef}
                onSelect={(emoji) => handleSelectIcon(emoji.native)}
                onClear={handleClearIcon}
                clearLabel={t("tree.resetIcon")}
                onClose={() => setShowEmojiPicker(false)}
              />
            ) : (
              <div className="flex flex-col gap-2">
                <div className="flex items-center gap-2">
                  <IconButton
                    variant={null}
                    size="icon-sm"
                    ref={iconButtonRef}
                    label={t("infoPanel.propertyIcon")}
                    disabled={!onIconChange}
                    onClick={() => setShowEmojiPicker(true)}
                    className="cursor-pointer rounded-lg border border-line bg-surface hover:bg-surface-hover disabled:cursor-default disabled:pointer-events-auto disabled:opacity-100"
                  >
                    <IconValue
                      value={currentIcon && currentIcon !== "◆" ? currentIcon : undefined}
                      fallback={<PropertyIcon className="size-4" />}
                      className="size-4"
                    />
                  </IconButton>
                  <div className="flex h-8 min-w-0 flex-1 items-center rounded-lg border border-line bg-surface px-2 focus-within:ring-1 focus-within:ring-focus">
                    <input
                      ref={inputRef}
                      value={nameDraft}
                      disabled={isRenaming}
                      aria-label={t("infoPanel.propertyName")}
                      className="min-w-0 flex-1 bg-transparent text-xs font-medium text-fg outline-hidden disabled:opacity-60"
                      onChange={(e) => setNameDraft(e.target.value)}
                      onBlur={() => void commitRename()}
                      onKeyDown={(e) => {
                        e.stopPropagation()
                        if (isEnterKey(e)) {
                          e.preventDefault()
                          void commitRename().then(() => setPopoverOpen(false))
                        }
                        if (e.key === "Escape") {
                          e.preventDefault()
                          setNameDraft(property.key)
                          setPopoverOpen(false)
                        }
                      }}
                    />
                  </div>
                </div>

                {onChangeType && (
                  <div className="flex items-center justify-between gap-2 px-1">
                    <span className="text-2xs text-fg-muted">{t("infoPanel.propertyType")}</span>
                    <AmbySelect
                      size="sm"
                      className="w-32"
                      value={selectedType}
                      aria-label={t("infoPanel.propertyType")}
                      options={(
                        ["text", "number", "checkbox", "date", "select", "list", "url"] as const
                      ).map((type) => ({
                        value: type,
                        label: t(`infoPanel.propertyTypes.${type}`, {
                          defaultValue: PROPERTY_TYPE_FALLBACKS[type],
                        }),
                      }))}
                      onValueChange={(next) => void handleTypeChange(next)}
                    />
                  </div>
                )}

                {(selectedType === "select" || selectedType === "list") && (
                  <div className="px-1">
                    <PropertyOptionsEditor
                      settings={settingsDraft}
                      onChange={setSettingsDraft}
                      onCommit={(next) => {
                        // A select needs an option: an empty list is not sent (З62).
                        if (next && next !== settings)
                          void Promise.resolve(onChangeSettings?.(next))
                      }}
                    />
                  </div>
                )}

                {onDelete && (
                  <>
                    <div className="my-0.5 h-px bg-line" />
                    <Button
                      variant="danger"
                      size={null}
                      type="button"
                      onClick={async () => {
                        setPopoverOpen(false)
                        try {
                          await onDelete()
                        } catch {
                          /* The panel displays the write failure. */
                        }
                      }}
                      className="w-full justify-start px-2 py-1.5 text-xs font-normal"
                      title={t("infoPanel.deleteProperty")}
                    >
                      <Trash2 className="size-3.5" />
                      <span>{t("infoPanel.deleteProperty")}</span>
                    </Button>
                  </>
                )}
              </div>
            )}
          </PopoverContent>
        </Popover>
      </div>
      <div className="min-h-8 min-w-0 px-1 py-0.5">
        <FrontmatterPropertyValue
          property={property}
          propertyType={propertyType}
          settings={settings}
          onSave={onSave}
          onSaveList={onSaveList}
          onChangeSettings={onChangeSettings}
          disabled={disabled}
        />
      </div>
    </div>
  )
}
