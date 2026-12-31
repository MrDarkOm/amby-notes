import { CircleHelp } from "lucide-react"

/**
 * A quiet question mark beside a name, with the explanation in its tooltip. It shows at once, on a
 * tap too, and also when tooltips are switched off: nowhere else can the text be read.
 */
export function HelpHint({ text }: { text: string }) {
  return (
    <span
      role="img"
      tabIndex={0}
      aria-label={text}
      data-amby-tooltip={text}
      data-amby-help=""
      className="inline-flex shrink-0 cursor-help rounded-full text-fg-muted/70 outline-hidden hover:text-fg focus-visible:ring-1 focus-visible:ring-focus"
    >
      <CircleHelp className="size-3.5" />
    </span>
  )
}
