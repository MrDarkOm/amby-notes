import * as React from "react"
import { Slot } from "@radix-ui/react-slot"
import { cva, type VariantProps } from "class-variance-authority"
import { motion } from "motion/react"

import { cn } from "@/lib/utils"

const MotionSlot = motion.create(Slot)

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-4 shrink-0 [&_svg]:shrink-0 outline-hidden focus-visible:border-focus focus-visible:ring-focus/50 focus-visible:ring-1 aria-invalid:ring-danger/20 dark:aria-invalid:ring-danger/40 aria-invalid:border-danger",
  {
    variants: {
      variant: {
        default: "bg-accent text-fg-on-accent hover:bg-accent/90 active:bg-accent/80",
        destructive:
          "bg-danger text-fg-on-danger hover:bg-danger/90 active:bg-danger/80 focus-visible:ring-danger/20 dark:focus-visible:ring-danger/40 dark:bg-danger/60",
        outline:
          "border bg-surface shadow-xs hover:bg-surface-hover hover:text-fg active:bg-fg/10 dark:bg-line-strong/30 dark:border-line-strong dark:hover:bg-line-strong/50",
        secondary:
          "bg-surface-sunken text-fg hover:bg-surface-sunken/80 active:bg-surface-sunken/60",
        ghost:
          "hover:bg-surface-hover hover:text-fg active:bg-fg/10 dark:hover:bg-surface-hover/50",
        link: "text-accent underline-offset-4 hover:underline",
      },
      size: {
        default: "h-9 px-4 py-2 has-[>svg]:px-3",
        sm: "h-8 rounded-md gap-1.5 px-3 has-[>svg]:px-2.5",
        lg: "h-10 rounded-md px-6 has-[>svg]:px-4",
        icon: "size-9",
        "icon-sm": "size-8",
        "icon-lg": "size-10",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
)

function Button({
  className,
  variant,
  size,
  asChild = false,
  ...props
}: React.ComponentProps<typeof motion.button> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean
  }) {
  const sharedProps = {
    "data-slot": "button",
    className: cn(buttonVariants({ variant, size, className })),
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
