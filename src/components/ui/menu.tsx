import type { MenuSurfaceProps, MenuItemProps, MenuLabelProps } from "@amby/plugin-api"
import * as React from "react"
import { isEnterKey } from "@/lib/keyboard"
import { cn } from "@/lib/utils"
import {
  menuItemClassName,
  menuLabelClassName,
  menuSeparatorClassName,
  menuSurfaceClassName,
} from "./menu-styles"

const itemSelector = "[data-amby-menu-item]:not(:disabled):not([aria-disabled=true])"

function menuItems(menu: HTMLDivElement) {
  return Array.from(menu.querySelectorAll<HTMLButtonElement>(itemSelector)).filter(
    (item) => item.closest('[role="menu"]') === menu && !item.closest("[hidden]"),
  )
}

function setTabStop(menu: HTMLDivElement, target: HTMLElement) {
  for (const item of menuItems(menu)) item.tabIndex = item === target ? 0 : -1
  menu.tabIndex = target === menu ? 0 : -1
}

export function MenuSurface({
  className,
  hidden,
  ref,
  onEscape,
  onKeyDown,
  onFocus,
  restoreFocus = true,
  ...props
}: MenuSurfaceProps) {
  const localRef = React.useRef<HTMLDivElement>(null)
  const openerRef = React.useRef<HTMLElement | null>(null)
  React.useImperativeHandle(ref, () => localRef.current!, [])

  React.useLayoutEffect(() => {
    const menu = localRef.current
    if (!menu) return
    const active = document.activeElement
    if (active instanceof HTMLElement && !menu.contains(active)) openerRef.current = active
    const opener = openerRef.current
    return () => {
      if (!restoreFocus || !opener) return
      queueMicrotask(() => {
        if (!menu.isConnected && opener.isConnected && document.activeElement === document.body) {
          opener.focus({ preventScroll: true })
        }
      })
    }
  }, [restoreFocus])

  React.useLayoutEffect(() => {
    const menu = localRef.current
    if (!menu || hidden) return
    const target = menuItems(menu)[0] ?? menu
    setTabStop(menu, target)
    target.focus({ preventScroll: true })
  }, [hidden])

  return (
    <div
      {...props}
      ref={localRef}
      hidden={hidden}
      role="menu"
      tabIndex={-1}
      data-slot="menu-surface"
      className={cn(menuSurfaceClassName, "outline-hidden", className)}
      onFocus={(event) => {
        onFocus?.(event)
        const menu = event.currentTarget
        const target = event.target as HTMLElement
        if (target === menu || menuItems(menu).some((item) => item === target)) {
          setTabStop(menu, target)
        }
      }}
      onKeyDown={(event) => {
        onKeyDown?.(event)
        if (
          event.defaultPrevented ||
          (event.target instanceof Element &&
            event.target.closest('[role="menu"]') !== event.currentTarget)
        )
          return
        const items = menuItems(event.currentTarget)
        const index = items.findIndex((item) => item === event.target)
        if (isEnterKey(event) || event.key === " ") {
          if (index < 0) return
          event.preventDefault()
          items[index].click()
          return
        }
        let next: HTMLButtonElement | undefined
        switch (event.key) {
          case "ArrowDown":
            next = items[(index + 1) % items.length]
            break
          case "ArrowUp":
            next = items[index <= 0 ? items.length - 1 : index - 1]
            break
          case "Home":
            next = items[0]
            break
          case "End":
            next = items[items.length - 1]
            break
          case "Escape":
            if (!onEscape) return
            event.preventDefault()
            event.stopPropagation()
            onEscape()
            return
          default:
            return
        }
        event.preventDefault()
        next?.focus()
      }}
    />
  )
}

export function MenuItem({
  className,
  role = "menuitem",
  variant = "default",
  inset,
  disabled,
  "aria-disabled": ariaDisabled,
  ...props
}: MenuItemProps) {
  const inactive = disabled || ariaDisabled === true || ariaDisabled === "true"
  return (
    <button
      {...props}
      type="button"
      role={role}
      aria-disabled={ariaDisabled}
      tabIndex={-1}
      disabled={inactive}
      data-slot="menu-item"
      data-amby-menu-item=""
      data-inset={inset || undefined}
      data-variant={variant}
      data-disabled={inactive ? "" : undefined}
      className={cn(
        menuItemClassName,
        "w-full text-left",
        variant === "destructive"
          ? "hover:bg-danger/10 dark:hover:bg-danger/20"
          : "hover:bg-surface-hover",
        className,
      )}
    />
  )
}

export function MenuLabel({ className, inset, ...props }: MenuLabelProps) {
  return (
    <div
      {...props}
      data-slot="menu-label"
      data-inset={inset || undefined}
      className={cn(menuLabelClassName, className)}
    />
  )
}

export function MenuSeparator({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      {...props}
      role="separator"
      aria-orientation="horizontal"
      data-slot="menu-separator"
      className={cn(menuSeparatorClassName, className)}
    />
  )
}
