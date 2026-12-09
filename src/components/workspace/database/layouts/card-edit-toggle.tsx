import { motion } from "motion/react"
import { Check, Pencil } from "lucide-react"
import { useTranslation } from "react-i18next"
import { motionTransitions } from "@/lib/motion-config"
import { cn } from "@/lib/utils"
import { pencilVariants } from "../database-motion"

interface CardEditToggleProps {
  editing: boolean
  /** The card is hovered or holds focus: the pencil shows. */
  active: boolean
  onToggle: () => void
}

/**
 * The pencil in the corner of a card. Properties of a card are only editable
 * after pressing it, so a click or a drag on the card never changes a value
 * by accident. It fades in when the card is hovered or focused, and stays
 * while editing.
 */
export function CardEditToggle({ editing, active, onToggle }: CardEditToggleProps) {
  const { t } = useTranslation()
  const label = editing ? t("databaseCard.done") : t("databaseCard.edit")
  return (
    <motion.button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={editing}
      data-no-drag=""
      variants={pencilVariants}
      initial={false}
      animate={editing || active ? "hover" : "rest"}
      whileFocus="hover"
      whileTap={{ scale: 0.88 }}
      transition={motionTransitions.fast}
      className={cn(
        "absolute right-1.5 top-1.5 z-10 flex size-6 items-center justify-center rounded-md border border-line/60 bg-surface-raised/95 text-fg-muted shadow-xs outline-hidden hover:bg-surface-hover hover:text-fg focus-visible:ring-1 focus-visible:ring-focus",
        editing && "border-accent/40 text-accent",
      )}
      onClick={(event) => {
        event.stopPropagation()
        onToggle()
      }}
      onKeyDown={(event) => event.stopPropagation()}
    >
      {editing ? <Check className="size-3.5" /> : <Pencil className="size-3.5" />}
    </motion.button>
  )
}
