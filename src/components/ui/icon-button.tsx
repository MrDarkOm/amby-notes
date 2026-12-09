import { motion } from "motion/react"
import type { IconButtonProps } from "@amby/plugin-api"
import { cn } from "@/lib/utils"
import { buttonVariants } from "./button-styles"

export function IconButton({
  className,
  label,
  legacyTitle = false,
  shortcut,
  size = "icon-compact",
  variant = "toolbar",
  type = "button",
  ...props
}: IconButtonProps & { legacyTitle?: boolean }) {
  return (
    <button
      {...props}
      type={type}
      data-slot="icon-button"
      className={cn(buttonVariants({ variant, size, className }))}
      aria-label={label}
      title={legacyTitle ? label : undefined}
      data-amby-tooltip={label}
      data-amby-tooltip-shortcut={shortcut}
    />
  )
}

const AnimatedIconButton = motion.create(IconButton)

export function MotionIconButton(props: React.ComponentProps<typeof AnimatedIconButton>) {
  return <AnimatedIconButton {...props} />
}
