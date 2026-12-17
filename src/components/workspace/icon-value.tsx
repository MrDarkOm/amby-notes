"use client"

import * as React from "react"

import { cn } from "@/lib/utils"
import { userColorStyle } from "@/themes/user-color-style"
import { EmojiGlyph } from "@/components/ui/emoji-glyph"
import { getLoadedIcon, getLoadedIconCatalog, loadIconCatalog, parseIconValue } from "./icon-values"
import { KNOWN_ICONS } from "./tree/tree-types"

function LazyLucideIcon({
  name,
  color,
  className,
}: {
  name: string
  color: string
  className?: string
}) {
  const [, setReady] = React.useState(() => getLoadedIconCatalog() !== null)
  const Icon = getLoadedIcon(name)

  React.useEffect(() => {
    if (getLoadedIcon(name)) return
    let active = true
    void loadIconCatalog()
      .then(() => {
        if (active) setReady(true)
      })
      .catch(() => {
        // Keep the same-size placeholder if the catalog chunk cannot load.
      })
    return () => {
      active = false
    }
  }, [name])

  if (Icon) {
    return (
      <Icon
        aria-hidden="true"
        className={cn("size-5", className)}
        style={userColorStyle({ color })}
        data-amby-icon-color={color ? color.toLowerCase() : undefined}
      />
    )
  }

  // Same-size empty SVG placeholder until the single catalog chunk resolves.
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className={cn("size-5", className)}
      style={userColorStyle({ color })}
      data-amby-icon-color={color ? color.toLowerCase() : undefined}
      data-amby-icon-pending={name}
    />
  )
}

export function IconValue({
  value,
  fallback,
  className,
}: {
  value?: string
  fallback?: React.ReactNode
  className?: string
}) {
  if (value && /^data:image\/(?:png|jpeg|webp|gif);base64,/u.test(value)) {
    return (
      <img
        src={value}
        alt=""
        className={cn("size-5 rounded object-cover", className)}
        draggable={false}
      />
    )
  }
  const parsed = parseIconValue(value)
  if (parsed) {
    return <LazyLucideIcon name={parsed.name} color={parsed.color} className={className} />
  }
  if (value && KNOWN_ICONS.has(value)) {
    return <>{fallback}</>
  }
  if (value) {
    return (
      <span
        aria-hidden="true"
        className={cn(
          "inline-flex items-center justify-center leading-none select-none text-ui",
          className,
        )}
      >
        <EmojiGlyph value={value} />
      </span>
    )
  }
  return <>{fallback}</>
}
