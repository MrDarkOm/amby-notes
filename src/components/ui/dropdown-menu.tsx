"use client"

import { useScopedPortalTarget } from "@/lib/modules/host/plugin-portals"

import * as React from "react"
import * as DropdownMenuPrimitive from "@radix-ui/react-dropdown-menu"
import { CheckIcon, ChevronRightIcon } from "lucide-react"
import { motion } from "motion/react"

import { cn } from "@/lib/utils"
import {
  menuSurfaceClassName,
  menuSubSurfaceClassName,
  menuItemClassName,
  menuIndicatorItemClassName,
  menuLabelClassName,
  menuSeparatorClassName,
  menuSubTriggerClassName,
} from "./menu-styles"
import { useSubmenuRest } from "./use-submenu-rest"
import {
  floatingSurfaceAnimate,
  floatingSurfaceInitial,
  menuItemPress,
  motionTransitions,
} from "@/lib/motion-config"

// Items are drawn by Motion so that a press gives way a little (`menuItemPress`).
const MotionItem = motion.create(DropdownMenuPrimitive.Item)
const MotionCheckboxItem = motion.create(DropdownMenuPrimitive.CheckboxItem)
function DropdownMenu({ ...props }: React.ComponentProps<typeof DropdownMenuPrimitive.Root>) {
  return <DropdownMenuPrimitive.Root data-slot="dropdown-menu" {...props} />
}

function DropdownMenuPortal({
  container,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Portal>) {
  const target = useScopedPortalTarget(container)
  if (target === null) return null
  return (
    <DropdownMenuPrimitive.Portal data-slot="dropdown-menu-portal" container={target} {...props} />
  )
}

function DropdownMenuTrigger({
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Trigger>) {
  return <DropdownMenuPrimitive.Trigger data-slot="dropdown-menu-trigger" {...props} />
}

function DropdownMenuContent({
  className,
  sideOffset = 4,
  children,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Content>) {
  const rest = useSubmenuRest<HTMLDivElement>(props)
  return (
    <DropdownMenuPortal>
      <DropdownMenuPrimitive.Content
        data-slot="dropdown-menu-content"
        sideOffset={sideOffset}
        className={cn(
          menuSurfaceClassName,
          "max-h-(--radix-dropdown-menu-content-available-height) origin-(--radix-dropdown-menu-content-transform-origin)",
          className,
        )}
        {...props}
        {...rest}
      >
        <motion.div
          initial={floatingSurfaceInitial}
          animate={floatingSurfaceAnimate}
          transition={motionTransitions.enter}
        >
          {children}
        </motion.div>
      </DropdownMenuPrimitive.Content>
    </DropdownMenuPortal>
  )
}

function DropdownMenuItem({
  className,
  inset,
  variant = "default",
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Item> & {
  inset?: boolean
  variant?: "default" | "destructive"
}) {
  return (
    <MotionItem
      {...menuItemPress}
      data-slot="dropdown-menu-item"
      data-inset={inset}
      data-variant={variant}
      className={cn(menuItemClassName, className)}
      {...(props as React.ComponentProps<typeof MotionItem>)}
    />
  )
}

function DropdownMenuCheckboxItem({
  className,
  children,
  checked,
  indicatorPosition = "left",
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.CheckboxItem> & {
  indicatorPosition?: "left" | "right"
}) {
  return (
    <MotionCheckboxItem
      {...menuItemPress}
      data-slot="dropdown-menu-checkbox-item"
      className={cn(
        menuIndicatorItemClassName,
        indicatorPosition === "left" ? "pr-2 pl-8" : "pr-8 pl-2",
        className,
      )}
      checked={checked}
      {...(props as React.ComponentProps<typeof MotionCheckboxItem>)}
    >
      <span
        className={cn(
          "pointer-events-none absolute flex size-3.5 items-center justify-center",
          indicatorPosition === "left" ? "left-2" : "right-2",
        )}
      >
        <DropdownMenuPrimitive.ItemIndicator>
          <CheckIcon className="size-4" />
        </DropdownMenuPrimitive.ItemIndicator>
      </span>
      {children}
    </MotionCheckboxItem>
  )
}

function DropdownMenuLabel({
  className,
  inset,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Label> & {
  inset?: boolean
}) {
  return (
    <DropdownMenuPrimitive.Label
      data-slot="dropdown-menu-label"
      data-inset={inset}
      className={cn(menuLabelClassName, className)}
      {...props}
    />
  )
}

function DropdownMenuSeparator({
  className,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Separator>) {
  return (
    <DropdownMenuPrimitive.Separator
      data-slot="dropdown-menu-separator"
      className={cn(menuSeparatorClassName, className)}
      {...props}
    />
  )
}

function DropdownMenuSub({ ...props }: React.ComponentProps<typeof DropdownMenuPrimitive.Sub>) {
  return <DropdownMenuPrimitive.Sub data-slot="dropdown-menu-sub" {...props} />
}

function DropdownMenuSubTrigger({
  className,
  inset,
  children,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.SubTrigger> & {
  inset?: boolean
}) {
  return (
    <DropdownMenuPrimitive.SubTrigger
      data-slot="dropdown-menu-sub-trigger"
      data-inset={inset}
      className={cn(menuSubTriggerClassName, className)}
      {...props}
    >
      {children}
      <ChevronRightIcon className="ml-auto size-4" />
    </DropdownMenuPrimitive.SubTrigger>
  )
}

function DropdownMenuSubContent({
  className,
  children,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.SubContent>) {
  const rest = useSubmenuRest<HTMLDivElement>(props)
  // Portalled like the root menu: inside it, a glass menu (backdrop-filter) becomes the
  // containing block of the fixed submenu and its overflow clipping hides the submenu.
  return (
    <DropdownMenuPortal>
      <DropdownMenuPrimitive.SubContent
        data-slot="dropdown-menu-sub-content"
        className={cn(
          menuSubSurfaceClassName,
          "origin-(--radix-dropdown-menu-content-transform-origin)",
          className,
        )}
        {...props}
        {...rest}
      >
        <motion.div
          initial={floatingSurfaceInitial}
          animate={floatingSurfaceAnimate}
          transition={motionTransitions.enter}
        >
          {children}
        </motion.div>
      </DropdownMenuPrimitive.SubContent>
    </DropdownMenuPortal>
  )
}

export {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuItem,
  DropdownMenuCheckboxItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
}
