import { cva } from "class-variance-authority"

export const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-4 shrink-0 [&_svg]:shrink-0 outline-hidden focus-visible:border-focus focus-visible:ring-focus/50 focus-visible:ring-1 aria-invalid:ring-danger/20 dark:aria-invalid:ring-danger/40 aria-invalid:border-danger",
  {
    variants: {
      variant: {
        default: "bg-accent text-fg-on-accent hover:bg-accent-hover active:bg-accent-hover/95",
        destructive:
          "bg-danger text-fg-on-danger hover:bg-danger-fg active:bg-danger-fg/95 focus-visible:ring-danger/20 dark:focus-visible:ring-danger/40",
        outline:
          "border bg-surface shadow-1 hover:bg-surface-hover hover:text-fg active:bg-fg/10 dark:bg-line-strong/30 dark:border-line-strong dark:hover:bg-line-strong/50",
        secondary:
          "bg-surface-sunken text-fg hover:bg-surface-sunken/80 active:bg-surface-sunken/60",
        ghost:
          "hover:bg-surface-hover hover:text-fg active:bg-fg/10 dark:hover:bg-surface-hover/50",
        toolbar: "text-fg-muted hover:bg-surface-hover hover:text-fg active:bg-fg/10",
        danger:
          "text-danger-fg hover:bg-danger/10 active:bg-danger/20 focus-visible:ring-danger/50",
        row: "w-full min-w-0 justify-start text-left font-normal hover:bg-surface-hover active:bg-fg/10",
        link: "text-accent-fg underline-offset-4 hover:underline",
      },
      size: {
        default: "h-9 px-4 py-2 has-[>svg]:px-3",
        sm: "h-8 rounded-md gap-1.5 px-3 has-[>svg]:px-2.5",
        lg: "h-10 rounded-md px-6 has-[>svg]:px-4",
        icon: "size-9",
        "icon-xs": "size-6",
        "icon-compact": "size-7",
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
