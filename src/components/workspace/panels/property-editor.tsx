"use client"

import { Card } from "@/components/ui/primitives"
import { IconButton } from "@/components/ui/icon-button"
import { AmbySelect } from "@/components/ui/amby-select"
import { isSaidByNoteCard } from "../note-notices/use-note-notices-store"
import { NoticeLine } from "../notices/notice-line"
import * as React from "react"
import { Trash2 } from "lucide-react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { operationErrorCode } from "@/lib/operation-errors"
import { propertyNameKey } from "@/lib/properties/property-name"
import type { CustomProperty } from "@/lib/storage"
import { EmojiPickerPanel } from "../tiptap/EmojiPickerPanel"
import { IconValue } from "../icon-value"
import {
  parseOptionColors,
  parseOptions,
  serializeOptions,
  validateOptions,
} from "../property-options"
import { propertyTypeIcon } from "../property-type-icons"
import { PropertyOptionsEditor } from "./property-options-editor"

const CUSTOM_PROPERTY_TYPES = [
  "text",
  "number",
  "checkbox",
  "date",
  "select",
  "list",
  "url",
] as const

/** A select and a multi-select list their values in `settings` (docs/sync-plan.md, З62). */
const hasOptions = (type: string) => type === "select" || type === "list"

export interface PropertyEditorProps {
  property: CustomProperty | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onSave: (property: CustomProperty, options?: { addToDatabase?: boolean }) => Promise<void>
  onDelete: (propertyId: string) => Promise<void>
  databaseContext?: { databaseId: string; name?: string } | null
  /** The keys of the header of the note: a new property may not take the name of one of them. */
  takenNames?: readonly string[]
}

const NO_NAMES: readonly string[] = []

export function PropertyEditor({
  property,
  open,
  onOpenChange,
  onSave,
  onDelete,
  databaseContext,
  takenNames = NO_NAMES,
}: PropertyEditorProps) {
  const { t } = useTranslation()
  const [draft, setDraft] = React.useState<CustomProperty>({
    id: "",
    name: "",
    icon: "",
    propertyType: "text",
    value: "",
    settings: "",
  })
  const [emojiOpen, setEmojiOpen] = React.useState(false)
  const emojiRef = React.useRef<HTMLButtonElement>(null)
  const nameRef = React.useRef<HTMLInputElement>(null)
  const saveAttempt = React.useRef(0)
  const [saving, setSaving] = React.useState(false)
  const [error, setError] = React.useState("")
  const [addToDatabase, setAddToDatabase] = React.useState(true)
  // The name the backend refused as taken, when `takenNames` did not have it yet.
  const [refusedName, setRefusedName] = React.useState<string | null>(null)
  const nameHintId = React.useId()

  React.useEffect(() => {
    saveAttempt.current++
    setSaving(false)
    if (!open) return
    setDraft(
      property ?? {
        id: "",
        name: "",
        icon: "",
        propertyType: "text",
        value: "",
        settings: "",
      },
    )
    setEmojiOpen(false)
    setError("")
    setRefusedName(null)
    setOptionsInvalid(false)
    setAddToDatabase(true)
  }, [open, property])

  const [optionsInvalid, setOptionsInvalid] = React.useState(false)
  const options = parseOptions(draft.settings).options
  const PropertyTypeIcon = propertyTypeIcon(draft.propertyType)

  const nameKey = propertyNameKey(draft.name.trim())
  const nameTaken =
    !draft.id &&
    nameKey !== "" &&
    (nameKey === refusedName || takenNames.some((name) => propertyNameKey(name) === nameKey))
  // While the property is being created, and while the form closes, the taken name is its own.
  const showNameTaken = nameTaken && open && !saving

  async function save() {
    if (!draft.name.trim() || saving || nameTaken) return
    if (hasOptions(draft.propertyType) && !validateOptions(options)) {
      setOptionsInvalid(true)
      return
    }
    // A new select starts with its default option, a new multi-select with a list of it (З62).
    const parsed = parseOptions(draft.settings)
    const toSave =
      hasOptions(draft.propertyType) && !draft.id && !draft.value && parsed.default
        ? {
            ...draft,
            value:
              draft.propertyType === "list" ? JSON.stringify([parsed.default]) : parsed.default,
            settings: serializeOptions(
              parsed.options,
              parsed.default,
              parseOptionColors(draft.settings),
            ),
          }
        : draft
    const attempt = saveAttempt.current
    setSaving(true)
    setError("")
    try {
      await onSave(toSave, {
        addToDatabase: Boolean(databaseContext && !draft.id && addToDatabase),
      })
      if (attempt === saveAttempt.current) onOpenChange(false)
    } catch (error) {
      if (attempt !== saveAttempt.current) return
      if (!draft.id && operationErrorCode(error) === "propertyExists") setRefusedName(nameKey)
      // The card of the note already says it: the dialog stays open for a retry without a second line.
      else if (!isSaidByNoteCard(error)) setError(t("infoPanel.saveFailed"))
    } finally {
      if (attempt === saveAttempt.current) setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-w-sm gap-3 border-line bg-surface-overlay p-4 text-fg"
        onOpenAutoFocus={(event) => {
          // A new property starts in its name: the button stays off until there is one.
          if (!draft.id) {
            event.preventDefault()
            nameRef.current?.focus()
          }
        }}
      >
        <DialogHeader>
          <DialogTitle className="text-sm">{t("infoPanel.propertyEditor")}</DialogTitle>
        </DialogHeader>
        {error && <NoticeLine text={error} />}
        <div className="flex items-center gap-2">
          <Popover open={emojiOpen} onOpenChange={setEmojiOpen}>
            <PopoverTrigger asChild>
              <IconButton
                variant={null}
                size="icon"
                ref={emojiRef}
                label={t("infoPanel.propertyIcon")}
                className="border border-line text-base hover:bg-surface-hover"
              >
                <IconValue
                  value={draft.icon && draft.icon !== "◆" ? draft.icon : undefined}
                  fallback={<PropertyTypeIcon className="size-5" />}
                  className="size-5"
                />
              </IconButton>
            </PopoverTrigger>
            <PopoverContent
              align="start"
              side="bottom"
              sideOffset={4}
              collisionPadding={16}
              className="z-popover w-auto p-2 border-line bg-surface-overlay text-fg shadow-3 rounded-xl"
              onCloseAutoFocus={(event) => event.preventDefault()}
            >
              <EmojiPickerPanel
                triggerRef={emojiRef}
                onSelect={(emoji) => {
                  setDraft((value) => ({ ...value, icon: emoji.native }))
                  setEmojiOpen(false)
                }}
                onClear={() => {
                  setDraft((value) => ({ ...value, icon: "" }))
                  setEmojiOpen(false)
                }}
                clearLabel={t("tree.resetIcon")}
                onClose={() => setEmojiOpen(false)}
              />
            </PopoverContent>
          </Popover>
          <Input
            ref={nameRef}
            value={draft.name}
            onChange={(event) => setDraft((value) => ({ ...value, name: event.target.value }))}
            placeholder={t("infoPanel.propertyName")}
            aria-invalid={showNameTaken ? true : undefined}
            aria-describedby={showNameTaken ? nameHintId : undefined}
            className="h-9 text-xs"
          />
        </div>
        {showNameTaken && (
          <NoticeLine
            id={nameHintId}
            role="status"
            text={t("operationErrors.propertyExists")}
            className="-mt-1"
          />
        )}
        {!draft.name.trim() && (
          <p className="-mt-1 text-xs text-fg-muted">{t("infoPanel.nameRequired")}</p>
        )}
        <label className="grid gap-1 text-3xs text-fg-muted">
          {t("infoPanel.propertyType")}
          <AmbySelect
            value={draft.propertyType}
            aria-label={t("infoPanel.propertyType")}
            options={CUSTOM_PROPERTY_TYPES.map((type) => ({
              value: type,
              label: t(`infoPanel.propertyTypes.${type}`),
            }))}
            onValueChange={(next) =>
              setDraft((value) => ({ ...value, propertyType: next, value: "" }))
            }
          />
        </label>
        {hasOptions(draft.propertyType) && (
          <PropertyOptionsEditor
            settings={draft.settings}
            invalid={optionsInvalid}
            autoDefault={!draft.id}
            onChange={(settings) => {
              setOptionsInvalid(false)
              setDraft((value) => ({ ...value, settings }))
            }}
          />
        )}
        {!hasOptions(draft.propertyType) && (
          <label className="grid gap-1 text-3xs text-fg-muted">
            {t("infoPanel.propertyValue")}
            {draft.propertyType === "checkbox" ? (
              <Button
                variant={null}
                size={null}
                type="button"
                role="checkbox"
                aria-checked={draft.value === "true"}
                className="h-9 justify-between border border-line px-3 text-xs font-normal text-fg"
                onClick={() =>
                  setDraft((value) => ({
                    ...value,
                    value: value.value === "true" ? "false" : "true",
                  }))
                }
              >
                {draft.value === "true" ? t("common.yes") : t("common.no")}
                <span>{draft.value === "true" ? "✓" : "○"}</span>
              </Button>
            ) : (
              <Input
                type={
                  draft.propertyType === "number"
                    ? "number"
                    : draft.propertyType === "date"
                      ? "date"
                      : draft.propertyType === "url"
                        ? "url"
                        : "text"
                }
                value={draft.value}
                onChange={(event) => setDraft((value) => ({ ...value, value: event.target.value }))}
                className={
                  draft.propertyType === "number"
                    ? "amby-property-number h-9 text-xs"
                    : "h-9 text-xs"
                }
              />
            )}
          </label>
        )}
        {databaseContext && !draft.id && (
          <Card className="space-y-2 bg-surface-hover/30 p-2.5 shadow-none">
            <div className="text-xs font-medium text-fg">
              {t("infoPanel.addToDatabaseQuestion")}
            </div>
            <div className="flex flex-col gap-2 text-xs">
              <label className="flex items-start gap-2 cursor-pointer text-fg">
                <input
                  type="radio"
                  name="addToDatabase"
                  checked={addToDatabase}
                  onChange={() => setAddToDatabase(true)}
                  className="mt-0.5 size-3.5 text-accent"
                />
                <span className="leading-tight">
                  <span className="font-medium">{t("infoPanel.forEntireDatabase")}</span>
                  <span className="block text-3xs text-fg-muted mt-0.5">
                    {t("infoPanel.forEntireDatabaseDesc", {
                      database: databaseContext.name || databaseContext.databaseId,
                    })}
                  </span>
                </span>
              </label>
              <label className="flex items-start gap-2 cursor-pointer text-fg">
                <input
                  type="radio"
                  name="addToDatabase"
                  checked={!addToDatabase}
                  onChange={() => setAddToDatabase(false)}
                  className="mt-0.5 size-3.5 text-accent"
                />
                <span className="leading-tight">
                  <span className="font-medium">{t("infoPanel.onlyForThisNote")}</span>
                  <span className="block text-3xs text-fg-muted mt-0.5">
                    {t("infoPanel.onlyForThisNoteDesc")}
                  </span>
                </span>
              </label>
            </div>
          </Card>
        )}
        <div className="flex items-center justify-between border-t border-line pt-3">
          {draft.id ? (
            <Button
              variant="danger"
              size={null}
              type="button"
              className="h-auto min-w-0 shrink gap-1.5 text-left text-xs font-normal whitespace-normal hover:bg-transparent active:bg-transparent"
              disabled={saving}
              onClick={async () => {
                const attempt = saveAttempt.current
                setSaving(true)
                setError("")
                try {
                  await onDelete(draft.id)
                  if (attempt === saveAttempt.current) onOpenChange(false)
                } catch (error) {
                  if (attempt === saveAttempt.current && !isSaidByNoteCard(error))
                    setError(t("infoPanel.saveFailed"))
                } finally {
                  if (attempt === saveAttempt.current) setSaving(false)
                }
              }}
            >
              <Trash2 className="size-3.5" />
              {t("infoPanel.deleteProperty")}
            </Button>
          ) : (
            <span />
          )}
          <Button
            size="sm"
            className="h-8 text-xs"
            disabled={!draft.name.trim() || saving || nameTaken}
            onClick={save}
          >
            {t("common.save")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
