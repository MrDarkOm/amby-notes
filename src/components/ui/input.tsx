import * as React from "react"
import { motion } from "motion/react"

import { motionTransitions } from "@/lib/motion-config"
import { cn } from "@/lib/utils"

function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <motion.input
      type={type}
      data-slot="input"
      className={cn(
        "file:text-fg placeholder:text-fg-muted selection:bg-accent selection:text-fg-on-accent dark:bg-line-strong/30 border-line-strong h-9 w-full min-w-0 rounded-md border bg-transparent px-3 py-1 text-base shadow-xs outline-hidden file:inline-flex file:h-7 file:border-0 file:bg-transparent file:text-sm file:font-medium disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 md:text-sm",
        "focus-visible:border-focus focus-visible:ring-focus/50 focus-visible:ring-1",
        "aria-invalid:ring-danger/20 dark:aria-invalid:ring-danger/40 aria-invalid:border-danger",
        className,
      )}
      transition={motionTransitions.fast}
      {...(props as React.ComponentProps<typeof motion.input>)}
    />
  )
}

export { Input }
