import * as React from "react"
import { Palette } from "lucide-react"
import { Button } from "@/components/ui/button"
import { IconButton } from "@/components/ui/icon-button"
import { Input } from "@/components/ui/input"
import { Checkbox, Textarea } from "@/components/ui/form-controls"
import { MenuItem, MenuLabel, MenuSeparator, MenuSurface } from "@/components/ui/menu"
import {
  Badge,
  Card,
  Chip,
  EmptyState,
  Kbd,
  ListRow,
  Panel,
  Separator,
  Skeleton,
  Spinner,
} from "@/components/ui/primitives"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { NoticeLine } from "@/components/workspace/notices/notice-line"

const variants = [
  "default",
  "destructive",
  "outline",
  "secondary",
  "ghost",
  "toolbar",
  "danger",
  "link",
  "row",
] as const
const textSizes = ["3xs", "2xs", "xs", "ui", "sm", "md", "base", "lg", "xl", "2xl", "3xl"]
const textClass: Record<string, string> = {
  "3xs": "text-3xs",
  "2xs": "text-2xs",
  xs: "text-xs",
  ui: "text-ui",
  sm: "text-sm",
  md: "text-md",
  base: "text-base",
  lg: "text-lg",
  xl: "text-xl",
  "2xl": "text-2xl",
  "3xl": "text-3xl",
}

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-sm font-medium text-fg-muted">{title}</h3>
      <div className="flex flex-wrap items-start gap-3">{children}</div>
    </section>
  )
}

/** Every shared component of `src/components/ui/` in its variants and sizes. */
export function ComponentShowcase() {
  return (
    <div className="flex flex-col gap-6">
      <Block title="Button: variants x sizes">
        {(["sm", "default", "lg"] as const).map((size) => (
          <div key={size} className="flex flex-wrap items-center gap-2">
            {variants.map((variant) => (
              <Button key={variant} variant={variant} size={size}>
                {variant} {size}
              </Button>
            ))}
          </div>
        ))}
        <Button disabled>disabled</Button>
      </Block>
      <Block title="IconButton: sizes">
        {(["icon-xs", "icon-compact", "icon-sm", "icon", "icon-lg"] as const).map((size) => (
          <IconButton key={size} label={size} size={size}>
            <Palette />
          </IconButton>
        ))}
      </Block>
      <Block title="Badge, Chip, Kbd">
        <Badge>neutral</Badge>
        <Badge tone="accent">accent</Badge>
        <Badge tone="danger">danger</Badge>
        <Chip>chip</Chip>
        <Chip aria-pressed>pressed</Chip>
        <Kbd>Ctrl K</Kbd>
      </Block>
      <Block title="Panel, Card, ListRow">
        <Panel className="w-48 rounded-md border border-line p-3 text-sm">Panel</Panel>
        <Card className="w-48 p-3 text-sm">Card</Card>
        <div className="w-48">
          <ListRow>List row</ListRow>
          <ListRow className="bg-surface-selected">Selected row</ListRow>
        </div>
      </Block>
      <Block title="Inputs">
        <Input placeholder="Input" className="w-48" />
        <Input aria-invalid placeholder="Invalid input" className="w-48" />
        <Textarea placeholder="Textarea" className="w-48" />
        <Checkbox defaultChecked aria-label="Checkbox" />
        <Switch defaultChecked aria-label="Switch" />
        <Select defaultValue="one">
          <SelectTrigger className="w-36">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="one">One</SelectItem>
            <SelectItem value="two">Two</SelectItem>
          </SelectContent>
        </Select>
      </Block>
      <Block title="Menu surface">
        <MenuSurface restoreFocus={false} className="static w-56">
          <MenuLabel>Label</MenuLabel>
          <MenuItem>Item</MenuItem>
          <MenuItem disabled>Disabled item</MenuItem>
          <MenuSeparator />
          <MenuItem variant="destructive">Destructive item</MenuItem>
        </MenuSurface>
      </Block>
      <Block title="Tabs">
        <Tabs defaultValue="a" className="w-64">
          <TabsList>
            <TabsTrigger value="a">First</TabsTrigger>
            <TabsTrigger value="b">Second</TabsTrigger>
          </TabsList>
          <TabsContent value="a" className="text-sm">
            First tab
          </TabsContent>
          <TabsContent value="b" className="text-sm">
            Second tab
          </TabsContent>
        </Tabs>
      </Block>
      <Block title="EmptyState, Spinner, Skeleton, Separator, notices">
        <EmptyState title="Nothing here" hint="A hint line." className="w-56" />
        <Spinner label="Loading" />
        <Skeleton className="h-6 w-40" />
        <Separator className="w-40" />
        {(["info", "success", "warning", "danger", "decision"] as const).map((level) => (
          <NoticeLine key={level} level={level} text={`${level} notice`} className="w-56" />
        ))}
      </Block>
      <Block title="Dialog">
        <Dialog>
          <DialogTrigger asChild>
            <Button variant="outline">Open dialog</Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Dialog title</DialogTitle>
              <DialogDescription>Dialog description under the current theme.</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline">Cancel</Button>
              <Button>Confirm</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </Block>
      <Block title="Text sizes">
        <div className="flex flex-col gap-1">
          {textSizes.map((size) => (
            <span key={size} className={textClass[size]}>
              text-{size}: The quick brown fox
            </span>
          ))}
        </div>
      </Block>
    </div>
  )
}
