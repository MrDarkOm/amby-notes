import { Separator } from "@/components/ui/primitives"
import { Button } from "@/components/ui/button"
import * as React from "react"
import { Check, Star, Trash2 } from "lucide-react"
import { NoticeLine } from "../notices/notice-line"
import { useTranslation } from "react-i18next"
import { cn } from "@/lib/utils"
import { userColorStyle } from "@/themes/user-color-style"
import { PickerShell } from "./picker-shell"
import { OPTION_COLORS, STATUS_GROUPS, type OptionDraft, type StatusGroup } from "./option-model"
import { reportOperationError } from "@/lib/operation-errors"
import { isEnterKey } from "@/lib/keyboard"

const ITEM =
  "h-auto min-h-8 min-w-0 shrink justify-start gap-2.5 px-2 py-1 text-left text-ui font-normal whitespace-normal focus-visible:bg-surface-hover"

interface OptionEditMenuProps {
  draft: OptionDraft
  status: boolean
  /** Saves a change of the option; rejects with the reason, shown under the name. */
  onChange: (patch: Partial<OptionDraft>) => Promise<void>
  onRemove: () => Promise<void> | void
  onDone: () => void
}

/**
 * What can be done to one option, in one small menu: its name (typed on the spot), Delete, and the
 * colors by name with a tick on the current one (for a Status also the group it belongs to).
 */
export function OptionEditMenu({ draft, status, onChange, onRemove, onDone }: OptionEditMenuProps) {
  const { t } = useTranslation()
  const [name, setName] = React.useState(draft.name)
  const [error, setError] = React.useState<string | null>(null)
  React.useEffect(() => setName(draft.name), [draft.name])

  const run = async (action: () => Promise<void> | void) => {
    setError(null)
    try {
      await action()
    } catch (failure) {
      setError(reportOperationError(failure))
      throw failure
    }
  }
  const commitName = () => {
    const next = name.trim()
    if (next === draft.name) return Promise.resolve()
    return run(() => onChange({ name: next })).catch(() => setName(draft.name))
  }

  return (
    <div className="flex w-full flex-col gap-0.5">
      <input
        autoFocus
        value={name}
        maxLength={80}
        aria-label={t("databaseOptions.name")}
        placeholder={t("databaseOptions.namePlaceholder")}
        className="mb-1 h-9 w-full rounded-md border border-line bg-surface-sunken/40 px-2.5 text-ui font-medium outline-hidden focus:border-focus focus:bg-surface"
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => setName(event.target.value)}
        onBlur={() => void commitName()}
        onKeyDown={(event) => {
          event.stopPropagation()
          if (isEnterKey(event)) {
            event.preventDefault()
            void commitName().then(onDone)
          }
          if (event.key === "Escape") setName(draft.name)
        }}
      />
      {error && <NoticeLine text={error} className="px-1 pb-1" />}
      <Button
        variant="row"
        size={null}
        type="button"
        className={ITEM}
        // The failure is already shown under the element by `run`; this only stops the rejection.
        onClick={() => void run(() => onChange({ isDefault: !draft.isDefault })).catch(() => {})}
      >
        <Star className={cn("size-3.5", draft.isDefault ? "fill-current" : "text-fg-muted")} />
        <span className="flex-1">{t("databaseOptions.makeDefault")}</span>
        {draft.isDefault && <Check className="size-3.5" />}
      </Button>
      <Button
        variant="danger"
        size={null}
        type="button"
        className={cn(ITEM, "w-full focus-visible:bg-danger/10")}
        onClick={() => {
          onDone()
          void Promise.resolve(onRemove())
        }}
      >
        <Trash2 className="size-3.5" />
        {t("databaseOptions.delete")}
      </Button>
      {status && (
        <>
          <Separator decorative={false} className="-mx-1 my-1 w-auto" />
          <p className="px-2 pb-0.5 text-2xs font-medium text-fg-muted">
            {t("databaseOptions.group")}
          </p>
          {STATUS_GROUPS.map((group) => (
            <Button
              variant="row"
              size={null}
              key={group}
              type="button"
              className={ITEM}
              onClick={() =>
                // The failure is already shown under the element by `run`; this only stops the
                // rejection.
                void run(() => onChange({ group: group as StatusGroup })).catch(() => {})
              }
            >
              <span className="flex-1">{t(`databaseOptions.group_${group}`)}</span>
              {draft.group === group && <Check className="size-3.5" />}
            </Button>
          ))}
        </>
      )}
      <Separator decorative={false} className="-mx-1 my-1 w-auto" />
      <p className="px-2 pb-0.5 text-2xs font-medium text-fg-muted">
        {t("databaseOptions.colors")}
      </p>
      {OPTION_COLORS.map((color) => (
        <Button
          variant="row"
          size={null}
          key={color.id}
          type="button"
          className={ITEM}
          // The failure is already shown under the element by `run`; this only stops the rejection.
          onClick={() => void run(() => onChange({ color: color.hex })).catch(() => {})}
        >
          <span
            aria-hidden="true"
            className="size-5 shrink-0 rounded-[5px] border border-line/60"
            style={userColorStyle({
              backgroundColor: `color-mix(in srgb, ${color.hex} 35%, white)`,
            })}
          />
          <span className="flex-1">{t(`databaseOptions.colorNames.${color.id}`)}</span>
          {draft.color.toLowerCase() === color.hex && <Check className="size-3.5" />}
        </Button>
      ))}
    </div>
  )
}

/**
 * Opens the menu of one option beside its row (inside a menu it unfolds under the row instead, so
 * a menu never covers another). `children` is the control that opens it.
 */
export function OptionMenuTrigger({
  draft,
  status,
  onChange,
  onRemove,
  trigger,
}: Omit<OptionEditMenuProps, "onDone"> & { trigger: React.ReactNode }) {
  const [open, setOpen] = React.useState(false)
  return (
    <PickerShell
      open={open}
      onOpenChange={setOpen}
      trigger={trigger}
      side="right"
      popoverClassName="w-60 p-2"
      inlineClassName="p-2"
    >
      <OptionEditMenu
        draft={draft}
        status={status}
        onChange={onChange}
        onRemove={onRemove}
        onDone={() => setOpen(false)}
      />
    </PickerShell>
  )
}
