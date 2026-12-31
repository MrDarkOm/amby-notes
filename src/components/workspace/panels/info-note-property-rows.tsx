import { Button } from "@/components/ui/button"
import { AmbySelect } from "@/components/ui/amby-select"
import * as React from "react"
import { parseOptions } from "../property-options"
import { Check, GripVertical } from "lucide-react"
import { useTranslation } from "react-i18next"
import { motion, Reorder, useDragControls } from "motion/react"
import { cn } from "@/lib/utils"
import { motionTransitions } from "@/lib/motion-config"
import type { CustomProperty } from "@/lib/storage"
import { IconValue } from "../icon-value"
import { isEnterKey } from "@/lib/keyboard"
import { withoutTrailingLineBreaks } from "@/lib/trailing-line-breaks"
import { databasePropertyIcon } from "./info-property-icons"

export function PropertyDragIcon({
  icon,
  disabled,
  label,
  onKeyDown,
  onPointerDown,
}: {
  icon: React.ReactNode
  disabled: boolean
  label: string
  onKeyDown: (event: React.KeyboardEvent<HTMLButtonElement>) => void
  onPointerDown: (event: React.PointerEvent<HTMLButtonElement>) => void
}) {
  return (
    <motion.span
      className="relative flex size-5 shrink-0 items-center justify-center"
      initial="rest"
      whileHover="active"
    >
      <motion.span
        className="flex items-center justify-center text-fg-muted"
        variants={{ rest: { opacity: 1 }, active: { opacity: 0 } }}
        transition={motionTransitions.fast}
      >
        {icon}
      </motion.span>
      <motion.button
        type="button"
        disabled={disabled}
        title={label}
        aria-label={label}
        className={
          /* The pointer and keyboard drag handle reorders the property row. */ "absolute inset-0 flex touch-none cursor-grab items-center justify-center rounded text-fg-muted hover:bg-surface-hover active:cursor-grabbing disabled:cursor-default"
        }
        variants={{ rest: { opacity: 0 }, active: { opacity: 1 } }}
        whileFocus={{ opacity: 1 }}
        transition={motionTransitions.fast}
        onClick={(event) => event.stopPropagation()}
        onKeyDown={onKeyDown}
        onPointerDown={onPointerDown}
      >
        <GripVertical className="size-3.5" />
      </motion.button>
    </motion.span>
  )
}

export function PropertyValueTextarea({
  value,
  initialValue,
  disabled,
  onChange,
  onSave,
  onReset,
}: {
  value: string
  initialValue: string
  disabled: boolean
  onChange: (value: string) => void
  onSave: (value: string) => Promise<void>
  onReset: () => void
}) {
  const textareaRef = React.useRef<HTMLTextAreaElement>(null)
  const resize = React.useCallback(() => {
    const textarea = textareaRef.current
    if (!textarea) return
    textarea.style.height = "0px"
    textarea.style.height = `${textarea.scrollHeight}px`
  }, [])

  React.useLayoutEffect(() => {
    resize()
  }, [resize, value])

  return (
    <textarea
      ref={textareaRef}
      value={value}
      disabled={disabled}
      rows={1}
      title={initialValue}
      className="min-h-7 w-full min-w-0 resize-none overflow-hidden rounded-md bg-transparent px-1 py-1.5 text-xs leading-4 whitespace-pre-wrap wrap-break-word text-fg outline-hidden focus:bg-surface-hover/40 disabled:opacity-60"
      placeholder="—"
      onChange={(event) => {
        onChange(event.target.value)
        resize()
      }}
      onBlur={() => {
        const kept = withoutTrailingLineBreaks(value, initialValue)
        if (kept !== value) onChange(kept)
        void onSave(kept)
      }}
      onKeyDown={(event) => {
        event.stopPropagation()
        if (event.key === "Escape") {
          onReset()
          event.currentTarget.blur()
        }
      }}
    />
  )
}

export function PropertyRow({
  property,
  onEdit,
  onValueSave,
  dragging,
  disabled,
  onDragStart,
  onDragEnd,
  onKeyDown,
}: {
  property: CustomProperty
  onEdit: () => void
  onValueSave: (property: CustomProperty) => Promise<void>
  dragging: boolean
  disabled: boolean
  onDragStart: () => void
  onDragEnd: () => void
  onKeyDown: (event: React.KeyboardEvent<HTMLButtonElement>) => void
}) {
  const { t } = useTranslation()
  const dragControls = useDragControls()
  const PropertyIcon = databasePropertyIcon(property)
  const [value, setValue] = React.useState(property.value)
  React.useEffect(() => setValue(property.value), [property.value])
  const options = parseOptions(property.settings).options

  async function saveValue(next = value) {
    if (next === property.value) return
    try {
      await onValueSave({ ...property, value: next })
    } catch {
      /* The panel displays the write failure. */
    }
  }

  const checked = value === "true"
  const multiline = property.propertyType === "text" || property.propertyType === "url"

  return (
    <Reorder.Item
      as="div"
      value={property.id}
      dragListener={false}
      dragControls={dragControls}
      dragElastic={0.06}
      dragMomentum={false}
      layout="position"
      transition={motionTransitions.reorder}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      role="listitem"
      data-sortable-property-id={property.id}
      className={cn(
        "relative grid min-h-8 grid-cols-[minmax(7rem,42%)_minmax(0,1fr)] items-start gap-1",
        dragging && "z-10 rounded-md bg-surface/95 shadow-1",
      )}
    >
      <div className="group/property flex min-h-8 min-w-0 items-center gap-1 rounded-md px-1 py-0.5 hover:bg-surface-hover/60 has-focus-visible:bg-surface-hover/60">
        <PropertyDragIcon
          icon={
            <IconValue
              value={property.icon && property.icon !== "◆" ? property.icon : undefined}
              fallback={<PropertyIcon className="size-3.5" aria-hidden="true" />}
              className="size-3.5"
            />
          }
          disabled={disabled}
          label={t("infoPanel.moveDatabaseProperty")}
          onKeyDown={onKeyDown}
          onPointerDown={(event) => {
            if (disabled || event.button !== 0) return
            event.preventDefault()
            dragControls.start(event)
          }}
        />
        <Button
          variant={null}
          size={null}
          type="button"
          disabled={disabled}
          className="h-auto min-h-7 min-w-0 flex-1 shrink justify-start rounded px-1 py-1 text-left text-xs leading-4 font-normal whitespace-normal wrap-break-word text-fg-muted hover:text-fg disabled:cursor-default disabled:pointer-events-auto disabled:opacity-100 focus-visible:ring-focus"
          title={property.name}
          onClick={onEdit}
        >
          {property.name}
        </Button>
      </div>
      <div className="flex min-h-8 min-w-0 items-start px-1 py-0.5">
        {property.propertyType === "checkbox" ? (
          <Button
            variant={null}
            size="icon-xs"
            type="button"
            role="checkbox"
            aria-checked={checked}
            aria-label={property.name}
            disabled={disabled}
            className={cn(
              "size-4 rounded border disabled:pointer-events-auto disabled:opacity-100",
              checked
                ? "border-accent bg-accent text-fg-on-accent"
                : "border-line bg-surface hover:border-accent/60",
            )}
            onClick={() => {
              const next = checked ? "false" : "true"
              setValue(next)
              void saveValue(next)
            }}
          >
            {checked && <Check className="size-3" />}
          </Button>
        ) : property.propertyType === "select" ? (
          <AmbySelect
            size="sm"
            variant="bare"
            value={value}
            disabled={disabled}
            aria-label={property.name}
            options={[
              { value: "", label: "—" },
              ...options.map((option) => ({ value: option, label: option })),
            ]}
            onValueChange={(next) => {
              setValue(next)
              void saveValue(next)
            }}
          />
        ) : multiline ? (
          <PropertyValueTextarea
            value={value}
            initialValue={property.value}
            disabled={disabled}
            onChange={setValue}
            onSave={saveValue}
            onReset={() => setValue(property.value)}
          />
        ) : (
          <input
            type={
              property.propertyType === "number"
                ? "number"
                : property.propertyType === "date"
                  ? "date"
                  : property.propertyType === "url"
                    ? "url"
                    : "text"
            }
            value={value}
            disabled={disabled}
            className={cn(
              "h-7 w-full min-w-0 rounded-md bg-transparent px-1 text-xs text-fg outline-hidden placeholder:text-fg-muted focus:bg-surface-hover/40",
              property.propertyType === "number" && "amby-property-number font-mono tabular-nums",
            )}
            placeholder="—"
            onChange={(event) => setValue(event.target.value)}
            onBlur={() => void saveValue()}
            onKeyDown={(event) => {
              if (isEnterKey(event)) {
                event.currentTarget.blur()
              }
            }}
          />
        )}
      </div>
    </Reorder.Item>
  )
}
