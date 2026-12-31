import type * as React from "react"
import type { PageCrumb, PageFocusTabs, PageMenuGroup } from "./extension"
import type { DatabasePropertySummary, TreeItem } from "./storage"

// ── UI kit contracts ───────────────────────────────────────────────────────────

export type ButtonVariant =
  | "default"
  | "destructive"
  | "outline"
  | "secondary"
  | "ghost"
  | "toolbar"
  | "danger"
  | "link"
  | "row"

export type IconButtonSize = "icon-xs" | "icon-compact" | "icon-sm" | "icon" | "icon-lg"

export type ButtonSize = "default" | "sm" | "lg" | IconButtonSize

export type ButtonProps = React.ComponentProps<"button"> & {
  variant?: ButtonVariant | null
  size?: ButtonSize | null
  asChild?: boolean
}

export type IconButtonProps = Omit<
  ButtonProps,
  "aria-label" | "aria-labelledby" | "asChild" | "size" | "title"
> & {
  label: string
  shortcut?: string
  size?: IconButtonSize
}

export type MenuSurfaceProps = React.ComponentProps<"div"> & {
  onEscape?: () => void
  restoreFocus?: boolean
}

export type MenuItemProps = Omit<React.ComponentProps<"button">, "role" | "type" | "tabIndex"> & {
  role?: "menuitem" | "menuitemradio" | "menuitemcheckbox"
  variant?: "default" | "destructive"
  inset?: boolean
}

export type MenuLabelProps = React.ComponentProps<"div"> & { inset?: boolean }

export type BadgeProps = React.ComponentProps<"span"> & {
  tone?: "neutral" | "accent" | "danger"
}

export type EmptyStateProps = Omit<React.ComponentProps<"div">, "title" | "children"> & {
  title: React.ReactNode
  hint?: React.ReactNode
  action?: React.ReactNode
}

export type SpinnerProps = Omit<React.ComponentProps<"span">, "children"> & { label?: string }

export type SeparatorProps = React.ComponentProps<"div"> & {
  orientation?: "horizontal" | "vertical"
  decorative?: boolean
}

export type CheckboxProps = Omit<React.ComponentProps<"input">, "type">

export type DialogLayerProps = {
  className?: string
  label: string
  closing?: boolean
  children: React.ReactElement
  onDismiss: () => void
}

export type InputProps = React.InputHTMLAttributes<HTMLInputElement>

export interface SwitchProps extends Omit<
  React.ButtonHTMLAttributes<HTMLButtonElement>,
  "onChange"
> {
  checked?: boolean
  defaultChecked?: boolean
  onCheckedChange?: (checked: boolean) => void
  required?: boolean
  name?: string
  value?: string
}

export interface FoldProps {
  open: boolean
  children: React.ReactNode
  className?: string
}

export interface AmbySelectOption {
  value: string
  label: string
  icon?: React.ReactNode
  hint?: string
  disabled?: boolean
  group?: string
}

export interface AmbySelectAction {
  label: string
  icon?: React.ReactNode
  onSelect: () => void
}

export interface AmbySelectProps {
  value: string
  onValueChange: (value: string) => void
  options: AmbySelectOption[]
  disabled?: boolean
  placeholder?: string
  "aria-label"?: string
  title?: string
  id?: string
  variant?: "field" | "bare"
  size?: "sm" | "md"
  className?: string
  listClassName?: string
  chevronClassName?: string
  onOpenChange?: (open: boolean) => void
  listWidth?: number
  renderValue?: (active: AmbySelectOption | undefined) => React.ReactNode
  action?: AmbySelectAction
}

export interface PopoverProps {
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: (open: boolean) => void
  modal?: boolean
  children?: React.ReactNode
}

export interface PopoverTriggerProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  asChild?: boolean
}

export interface PopoverContentProps extends Omit<React.HTMLAttributes<HTMLDivElement>, "color"> {
  side?: "top" | "right" | "bottom" | "left"
  sideOffset?: number
  align?: "start" | "center" | "end"
  alignOffset?: number
}

/** A small icon button for a bar over a page; `title` is its tooltip and its name. */
export interface ToolbarButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  title: string
  active?: boolean
  children: React.ReactNode
}

export interface TreeIconProps {
  /** The stored icon of a note, such as `useViewStateStore`'s `iconOverrides` holds. */
  icon?: string
  className?: string
}

export interface NotePickerProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The notes to choose from; editors and panels get them as `treeItems`. */
  treeItems?: TreeItem[]
  vault?: string | null
  /** Gets the path of the note from the root of the vault. */
  onSelectNote: (notePath: string) => void
}

export interface DialogProps {
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: (open: boolean) => void
  modal?: boolean
  children?: React.ReactNode
}

export interface DialogContentProps extends React.HTMLAttributes<HTMLDivElement> {
  showCloseButton?: boolean
  onOpenAutoFocus?: (event: Event) => void
  onCloseAutoFocus?: (event: Event) => void
  onEscapeKeyDown?: (event: KeyboardEvent) => void
  onPointerDownOutside?: (event: Event) => void
  onInteractOutside?: (event: Event) => void
}

export interface DropdownMenuProps {
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: (open: boolean) => void
  modal?: boolean
  dir?: "ltr" | "rtl"
  children?: React.ReactNode
}

export interface DropdownMenuTriggerProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  asChild?: boolean
}

export interface DropdownMenuContentProps extends React.HTMLAttributes<HTMLDivElement> {
  side?: "top" | "right" | "bottom" | "left"
  sideOffset?: number
  align?: "start" | "center" | "end"
  alignOffset?: number
  avoidCollisions?: boolean
  collisionPadding?: number | Partial<Record<"top" | "right" | "bottom" | "left", number>>
  onCloseAutoFocus?: (event: Event) => void
  onEscapeKeyDown?: (event: KeyboardEvent) => void
  onPointerDownOutside?: (event: Event) => void
  onInteractOutside?: (event: Event) => void
}

export interface DropdownMenuItemProps extends Omit<
  React.HTMLAttributes<HTMLDivElement>,
  "onSelect"
> {
  disabled?: boolean
  onSelect?: (event: Event) => void
  textValue?: string
  inset?: boolean
  variant?: "default" | "destructive"
}

export interface DropdownMenuLabelProps extends React.HTMLAttributes<HTMLDivElement> {
  inset?: boolean
}

export interface DropdownMenuSubProps {
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: (open: boolean) => void
  children?: React.ReactNode
}

export interface DropdownMenuSubTriggerProps extends React.HTMLAttributes<HTMLDivElement> {
  disabled?: boolean
  textValue?: string
  inset?: boolean
}

export interface ContextMenuProps {
  onOpenChange?: (open: boolean) => void
  modal?: boolean
  dir?: "ltr" | "rtl"
  children?: React.ReactNode
}

export interface ContextMenuTriggerProps extends React.HTMLAttributes<HTMLSpanElement> {
  asChild?: boolean
  disabled?: boolean
}

export interface ContextMenuCheckboxItemProps extends Omit<
  React.HTMLAttributes<HTMLDivElement>,
  "onSelect"
> {
  checked?: boolean | "indeterminate"
  onCheckedChange?: (checked: boolean) => void
  disabled?: boolean
  onSelect?: (event: Event) => void
  textValue?: string
  indicatorPosition?: "left" | "right"
}

// ── Workspace & page-chrome component contracts ────────────────────────────────

export type NoticeLevel = "info" | "warning" | "error" | "decision"

export interface NoticeLineProps {
  text: string
  level?: NoticeLevel
  role?: "alert" | "status"
  className?: string
  id?: string
}

export interface PageHeaderSize {
  isNarrow: boolean
  isUltraNarrow: boolean
  isTiny: boolean
}

export interface PageHeaderBarProps {
  variant?: "docked" | "floating"
  crumbs: PageCrumb[]
  fallbackTitle?: string
  showHistory?: boolean
  leftControls?: React.ReactNode
  compactFocusChrome?: boolean
  onBack?: () => void
  onForward?: () => void
  canGoBack?: boolean
  canGoForward?: boolean
  backLabel?: string
  forwardLabel?: string
  isFocusMode?: boolean
  onToggleFocusMode?: () => void
  hideFocusToggle?: boolean
  focus?: PageFocusTabs
  leadingActions?: React.ReactNode | ((size: PageHeaderSize) => React.ReactNode)
  trailingActions?: React.ReactNode
  menu?: { groups: PageMenuGroup[]; open?: boolean; onOpenChange?: (open: boolean) => void }
}

export interface PageBarLock {
  locked: boolean
  onToggle: () => void
  title: string
  disabled?: boolean
  asToggle?: boolean
}

export interface PageBarSettings {
  title: string
  content?: React.ReactNode
  onClick?: () => void
  active?: boolean
  toggle?: boolean
}

export interface PageFloatingBarProps {
  hidden?: boolean
  modified?: string
  wordCount?: React.ReactNode
  summary?: React.ReactNode
  onUndo?: () => void
  onRedo?: () => void
  undoLabel?: string
  redoLabel?: string
  historyDisabled?: boolean
  lock?: PageBarLock
  settings?: PageBarSettings
  above?: React.ReactNode
}

export interface PanelSectionHeadingProps {
  title: string
  open?: boolean
  onToggle?: () => void
  actions?: React.ReactNode
}

/** The title row of a side panel, the same chrome the files, history and databases panels use. */
export interface PanelHeaderProps {
  title: string
  actions?: React.ReactNode
}

/** The compact search field under a panel header. */
export interface PanelSearchProps {
  value: string
  onChange: (value: string) => void
  placeholder: string
  ariaLabel?: string
}

export interface SettingsRowProps {
  label: string
  hint?: React.ReactNode
  children: React.ReactNode
}

export interface IconValueProps {
  value?: string
  fallback?: React.ReactNode
  className?: string
}

export interface IconPickerButtonProps {
  value?: string
  fallback: React.ReactNode
  label: string
  onChange: (icon: string) => void
  disabled?: boolean
  className?: string
  iconClassName?: string
}

export interface MotionSpinnerProps {
  className?: string
  children?: React.ReactNode
}

// ── Database UI component contracts ────────────────────────────────────────────

export type DisplayChipState = "pending" | "missing"

export interface DisplayChip {
  key: string
  kind: "text" | "option" | "relation" | "file"
  label: string | null
  color: string | null
  state?: DisplayChipState
}

export interface DisplayProperty {
  propertyId: string
  name: string
  propertyType: string
  chips: DisplayChip[]
}

export interface FormatOptions {
  relationTitles?: Record<string, string>
  locale?: string
}

export interface DatabaseCellProps {
  property: DatabasePropertySummary
  valuesJson: string
  wrap?: boolean
  compact?: boolean
  placeholder?: string
  pending: boolean
  error?: string | null
  targetDatabaseTitle?: string
  computedError?: string
  onCommit: (valueJson?: string) => Promise<void>
  onOpenNote?: (noteId: string) => void
  onCreateRelationRow?: (title: string) => Promise<string | void>
}

export interface PropertyValueProps {
  property: DisplayProperty
}

export type CardSize = "small" | "medium" | "large"

export type GalleryPreview =
  | { kind: "asset"; relativePath: string }
  | { kind: "placeholder"; reason: "missing" | "invalid" | "unsupported" }

export interface CoverResolver {
  request: (key: string) => Promise<string | null>
  clear: () => void
}

export interface GalleryCoverProps {
  preview: GalleryPreview
  resolver: CoverResolver
  size?: CardSize
}
