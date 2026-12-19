import * as React from "react"
import { Slot } from "@radix-ui/react-slot"
import type { VariantProps } from "class-variance-authority"
import { motion } from "motion/react"

import { cn } from "@/lib/utils"
import { buttonVariants } from "./button-styles"

const MotionSlot = motion.create(Slot)

function Button({
  className,
  variant,
  size,
  asChild = false,
  ...props
}: React.ComponentProps<typeof motion.button> &
  (VariantProps<typeof buttonVariants> | { variant: "custom"; size?: never }) & {
    asChild?: boolean
  }) {
  const sharedProps = {
    "data-slot": "button",
    className:
      variant === "custom"
        ? cn(
            "focus-visible:ring-1 focus-visible:ring-focus disabled:pointer-events-none disabled:opacity-50",
            className,
          )
        : cn(buttonVariants({ variant, size, className })),
    ...props,
  }
  // No press scale: a scaled button is drawn as a layer of its own, where Windows renders its
  // label without ClearType, so the text thinned on every click. A press darkens it instead.
  const interaction = {}

  if (asChild) {
    return (
      <MotionSlot {...interaction} {...(sharedProps as React.ComponentProps<typeof MotionSlot>)} />
    )
  }
  return (
    <motion.button
      {...interaction}
      {...(sharedProps as React.ComponentProps<typeof motion.button>)}
    />
  )
}

export { Button }
