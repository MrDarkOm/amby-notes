import { Palette } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import { IconButton } from "@/components/ui/icon-button"
import { Input } from "@/components/ui/input"
import { MenuItem, MenuSeparator, MenuSurface } from "@/components/ui/menu"
import { Badge, Card, Separator } from "@/components/ui/primitives"
import { NoticeLine } from "../../notices/notice-line"

/**
 * Real shared components, drawn with the live tokens. It is purely visual: `inert` keeps it out of
 * the tab order and the accessibility tree, and keeps the menu from taking focus.
 */
export function ThemeEditorPreview() {
  const { t } = useTranslation()
  const label = (key: string) => t(`settings.appearance.themeEditor.${key}`)
  return (
    <section
      inert
      aria-hidden="true"
      data-testid="theme-editor-preview"
      className="flex min-w-0 flex-col gap-3 overflow-y-auto rounded-lg border border-line bg-surface p-3"
    >
      <h4 className="text-xs font-medium text-fg-muted">{label("preview")}</h4>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm">{label("previewPrimary")}</Button>
        <Button size="sm" variant="secondary">
          {label("previewSecondary")}
        </Button>
        <Button size="sm" variant="outline">
          {label("previewOutline")}
        </Button>
        <Button size="sm" variant="ghost">
          {label("previewGhost")}
        </Button>
        <Button size="sm" variant="destructive">
          {label("previewDestructive")}
        </Button>
        <IconButton label={label("previewIcon")}>
          <Palette />
        </IconButton>
      </div>
      <Card className="flex flex-col gap-2 p-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm font-medium">{label("previewCardTitle")}</span>
          <Badge tone="accent">{label("previewBadge")}</Badge>
        </div>
        <p className="text-xs text-fg-muted">{label("previewCardText")}</p>
        <Input readOnly tabIndex={-1} placeholder={label("previewInput")} className="h-8" />
      </Card>
      <MenuSurface restoreFocus={false} className="static w-full">
        <MenuItem>{label("previewMenuItem")}</MenuItem>
        <MenuSeparator />
        <MenuItem variant="destructive">{label("previewMenuItemSecond")}</MenuItem>
      </MenuSurface>
      <NoticeLine text={label("previewNotice")} level="warning" />
      <Separator decorative />
      <div className="flex flex-col gap-1">
        <span className="text-xs">{label("previewSmall")}</span>
        <span className="text-sm">{label("previewBody")}</span>
        <span className="text-lg font-semibold">{label("previewHeading")}</span>
      </div>
    </section>
  )
}
