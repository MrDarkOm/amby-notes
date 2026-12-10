import { clsx, type ClassValue } from "clsx"
import { extendTailwindMerge } from "tailwind-merge"

const mergeClasses = extendTailwindMerge({
  extend: {
    theme: { text: ["3xs", "2xs", "ui", "md"], shadow: ["1", "2", "3", "4"] },
    classGroups: {
      z: [{ z: ["base", "sticky", "dialog", "popover", "dropdown", "toast", "tooltip", "drag"] }],
    },
  },
})

export function cn(...inputs: ClassValue[]) {
  return mergeClasses(clsx(inputs))
}
