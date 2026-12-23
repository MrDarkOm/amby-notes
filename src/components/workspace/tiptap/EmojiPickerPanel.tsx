"use client"

import { Button } from "@/components/ui/button"
import { IconButton } from "@/components/ui/icon-button"
import * as React from "react"
import { useVirtualizer } from "@tanstack/react-virtual"
import { ImagePlus, Search, Trash2, Upload } from "lucide-react"
import { useTheme } from "next-themes"
import { userColorStyle } from "@/themes/user-color-style"
import { useTranslation } from "react-i18next"

import { cn } from "@/lib/utils"
import { loadEmojiPicker } from "@/lib/emoji/load-picker"
import { errorType, logger } from "@/lib/logger"
import { emojiPickerI18n } from "@/lib/emoji/picker-i18n"
import { ICON_PICKER_COLORS } from "@/themes/palettes"
import { IconValue } from "@/components/workspace/icon-value"
import {
  getLoadedIconCatalog,
  loadIconCatalog,
  makeIconValue,
  PICKER_ICON_NAMES,
  type IconCatalog,
} from "@/components/workspace/icon-values"
import { CLOSE_BLOCK_MENUS_EVENT, CLOSE_EDITOR_MENUS_EVENT } from "./floating-menu-events"

interface EmojiData {
  native: string
}

interface Props {
  onSelect: (emoji: EmojiData) => void
  onClose: () => void
  triggerRef?: React.RefObject<HTMLElement | null>
  onClear?: () => void
  clearLabel?: string
  /** Text insertion and Markdown callouts only accept native emoji. */
  emojiOnly?: boolean
}

type PickerTab = "emoji" | "icons" | "upload"
interface CustomEmoji {
  id: string
  name: string
  value: string
}

interface CropDraft {
  image: HTMLImageElement
  url: string
  name: string
}

interface StableEmojiMartPickerProps {
  language: string
  i18n: Record<string, unknown>
  onEmojiSelect: (emoji: EmojiData) => void
  onClose: () => void
  theme: "dark" | "light"
}

const CUSTOM_EMOJI_KEY = "amby.customEmoji.v2"
const LEGACY_CUSTOM_EMOJI_KEY = "amby.customEmoji.v1"
const CROP_SIZE = 160
const ICON_GRID_COLUMNS = 8

interface IconGridProps {
  iconNames: readonly string[]
  iconCatalog: IconCatalog | null
  iconColor: string
  onSelect: (name: string) => void
}

function IconGrid({ iconNames, iconCatalog, iconColor, onSelect }: IconGridProps) {
  const scrollRef = React.useRef<HTMLDivElement>(null)
  const rowCount = Math.ceil(iconNames.length / ICON_GRID_COLUMNS)
  const virtualizer = useVirtualizer({
    count: rowCount,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 42,
    overscan: 4,
  })

  return (
    <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto p-3">
      <div className="relative" style={{ height: virtualizer.getTotalSize() }}>
        {virtualizer.getVirtualItems().map((virtualRow) => {
          const start = virtualRow.index * ICON_GRID_COLUMNS
          const rowIcons = iconNames.slice(start, start + ICON_GRID_COLUMNS)
          return (
            <div
              key={virtualRow.key}
              ref={virtualizer.measureElement}
              data-index={virtualRow.index}
              className="absolute inset-x-0 top-0 grid grid-cols-8 gap-1"
              style={{ transform: `translateY(${Math.round(virtualRow.start)}px)` }}
            >
              {rowIcons.map((name) => {
                const Icon = iconCatalog?.get(name)
                return (
                  <IconButton
                    size="icon-xs"
                    key={name}
                    type="button"
                    label={name}
                    className="aspect-square size-auto w-full rounded-md"
                    onClick={() => onSelect(name)}
                  >
                    {Icon ? (
                      <Icon
                        className="size-5"
                        data-amby-icon-color={iconColor ? iconColor.toLowerCase() : undefined}
                        style={userColorStyle({ color: iconColor })}
                      />
                    ) : (
                      <svg
                        aria-hidden="true"
                        viewBox="0 0 24 24"
                        className="size-5"
                        data-amby-icon-color={iconColor ? iconColor.toLowerCase() : undefined}
                        style={userColorStyle({ color: iconColor })}
                      />
                    )}
                  </IconButton>
                )
              })}
            </div>
          )
        })}
      </div>
    </div>
  )
}

function StableEmojiMartPicker({
  language,
  i18n,
  onEmojiSelect,
  onClose,
  theme,
}: StableEmojiMartPickerProps) {
  const mountRef = React.useRef<HTMLDivElement>(null)
  const selectRef = React.useRef(onEmojiSelect)
  const closeRef = React.useRef(onClose)
  const setupRef = React.useRef({ language, i18n, theme })
  setupRef.current = { language, i18n, theme }
  selectRef.current = onEmojiSelect
  closeRef.current = onClose
  React.useLayoutEffect(() => {
    const mount = mountRef.current
    if (!mount) return
    let cancelled = false
    let release: (() => void) | undefined
    void loadEmojiPicker(language)
      .then(([{ mountEmojiPicker }, searchLocales]) => {
        if (cancelled) return
        release = mountEmojiPicker(
          mount,
          { language, searchLocales, i18n, theme },
          (emoji) => selectRef.current(emoji),
          () => closeRef.current(),
          // A context change will dispose this grid. Do not queue its old locale's
          // category initialization after the replacement picker has been activated.
          () =>
            setupRef.current.language === language &&
            setupRef.current.i18n === i18n &&
            setupRef.current.theme === theme,
        )
      })
      .catch((error: unknown) => {
        if (!cancelled) logger.warn("emoji.picker_load_failed", { errorType: errorType(error) })
      })
    return () => {
      cancelled = true
      release?.()
    }
  }, [language, i18n, theme])
  return <div ref={mountRef} />
}

function readCustomEmoji() {
  if (typeof localStorage === "undefined") return []
  try {
    const stored = localStorage.getItem(CUSTOM_EMOJI_KEY)
    const value = JSON.parse(stored ?? localStorage.getItem(LEGACY_CUSTOM_EMOJI_KEY) ?? "[]")
    if (!Array.isArray(value)) return []
    return value
      .map((item, index): CustomEmoji | null => {
        if (typeof item === "string") {
          return { id: `legacy-${index}`, name: `Emoji ${index + 1}`, value: item }
        }
        if (
          item &&
          typeof item === "object" &&
          typeof item.id === "string" &&
          typeof item.name === "string" &&
          typeof item.value === "string"
        ) {
          return item as CustomEmoji
        }
        return null
      })
      .filter((item): item is CustomEmoji => item !== null)
      .slice(0, 24)
  } catch {
    return []
  }
}

export function EmojiPickerPanel({
  onSelect,
  onClose,
  triggerRef,
  onClear,
  emojiOnly = false,
}: Props) {
  const ref = React.useRef<HTMLDivElement>(null)
  const inputRef = React.useRef<HTMLInputElement>(null)
  const { resolvedTheme } = useTheme()
  const { t, i18n } = useTranslation()
  const [tab, setTab] = React.useState<PickerTab>("emoji")
  const [visitedTabs, setVisitedTabs] = React.useState<Set<PickerTab>>(
    () => new Set<PickerTab>(["emoji"]),
  )
  const [iconColor, setIconColor] = React.useState<string>(ICON_PICKER_COLORS[0])
  const [iconFilter, setIconFilter] = React.useState("")
  const [colorOpen, setColorOpen] = React.useState(false)
  const [customEmoji, setCustomEmoji] = React.useState<CustomEmoji[]>(readCustomEmoji)
  const [dragging, setDragging] = React.useState(false)
  const [cropDraft, setCropDraft] = React.useState<CropDraft | null>(null)
  const [cropZoom, setCropZoom] = React.useState(1)
  const [cropOffset, setCropOffset] = React.useState({ x: 0, y: 0 })
  const cropUrlRef = React.useRef<string | null>(null)
  const cropDragRef = React.useRef<{
    x: number
    y: number
    offsetX: number
    offsetY: number
  } | null>(null)
  const emojiI18n = React.useMemo(() => emojiPickerI18n(t), [t])

  React.useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      const target = e.target as Node
      if (triggerRef?.current?.contains(target)) return
      if (ref.current && !ref.current.contains(target)) onClose()
    }
    document.addEventListener("mousedown", handleClickOutside, true)
    return () => document.removeEventListener("mousedown", handleClickOutside, true)
  }, [onClose, triggerRef])

  React.useEffect(() => {
    window.addEventListener(CLOSE_BLOCK_MENUS_EVENT, onClose)
    window.addEventListener(CLOSE_EDITOR_MENUS_EVENT, onClose)
    return () => {
      window.removeEventListener(CLOSE_BLOCK_MENUS_EVENT, onClose)
      window.removeEventListener(CLOSE_EDITOR_MENUS_EVENT, onClose)
    }
  }, [onClose])

  // Wherever the focus is (often still on the grid or card that opened the picker), Escape
  // closes the picker and nothing behind it.
  React.useEffect(() => {
    function handleEscape(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.isComposing) return
      event.preventDefault()
      event.stopPropagation()
      const trigger = triggerRef?.current
      if (trigger && ref.current?.contains(document.activeElement)) {
        // Some callers anchor the picker to the slot around the button.
        const button = trigger.matches("button") ? trigger : trigger.querySelector("button")
        ;(button ?? trigger).focus()
      }
      onClose()
    }
    window.addEventListener("keydown", handleEscape, true)
    return () => window.removeEventListener("keydown", handleEscape, true)
  }, [onClose, triggerRef])

  React.useEffect(
    () => () => {
      if (cropUrlRef.current) URL.revokeObjectURL(cropUrlRef.current)
    },
    [],
  )

  function cropBounds(zoom = cropZoom) {
    if (!cropDraft) return { x: 0, y: 0 }
    const base = Math.max(
      CROP_SIZE / cropDraft.image.naturalWidth,
      CROP_SIZE / cropDraft.image.naturalHeight,
    )
    return {
      x: Math.max(0, (cropDraft.image.naturalWidth * base * zoom - CROP_SIZE) / 2),
      y: Math.max(0, (cropDraft.image.naturalHeight * base * zoom - CROP_SIZE) / 2),
    }
  }

  function clampOffset(x: number, y: number, zoom = cropZoom) {
    const bounds = cropBounds(zoom)
    return {
      x: Math.max(-bounds.x, Math.min(bounds.x, x)),
      y: Math.max(-bounds.y, Math.min(bounds.y, y)),
    }
  }

  function selectImage(file?: File) {
    if (!file?.type.startsWith("image/")) return
    const url = URL.createObjectURL(file)
    const image = new Image()
    image.onload = () => {
      if (cropUrlRef.current) URL.revokeObjectURL(cropUrlRef.current)
      cropUrlRef.current = url
      setCropDraft({ image, url, name: file.name.replace(/\.[^.]+$/u, "") })
      setTab("upload")
      setCropZoom(1)
      setCropOffset({ x: 0, y: 0 })
    }
    image.onerror = () => URL.revokeObjectURL(url)
    image.src = url
  }

  function closeCrop() {
    if (cropUrlRef.current) URL.revokeObjectURL(cropUrlRef.current)
    cropUrlRef.current = null
    setCropDraft(null)
  }

  function saveCrop() {
    if (!cropDraft || !cropDraft.name.trim()) return
    const canvas = document.createElement("canvas")
    canvas.width = 512
    canvas.height = 512
    const context = canvas.getContext("2d")
    if (!context) return
    const previewScale = Math.max(
      CROP_SIZE / cropDraft.image.naturalWidth,
      CROP_SIZE / cropDraft.image.naturalHeight,
    )
    const outputRatio = 512 / CROP_SIZE
    context.imageSmoothingEnabled = true
    context.imageSmoothingQuality = "high"
    context.translate(256 + cropOffset.x * outputRatio, 256 + cropOffset.y * outputRatio)
    context.scale(previewScale * cropZoom * outputRatio, previewScale * cropZoom * outputRatio)
    context.drawImage(
      cropDraft.image,
      -cropDraft.image.naturalWidth / 2,
      -cropDraft.image.naturalHeight / 2,
    )
    const value = canvas.toDataURL("image/webp", 0.92)
    const item: CustomEmoji = {
      id: crypto.randomUUID?.() ?? `${Date.now()}`,
      name: cropDraft.name.trim(),
      value,
    }
    const next = [item, ...customEmoji].slice(0, 24)
    setCustomEmoji(next)
    try {
      localStorage.setItem(CUSTOM_EMOJI_KEY, JSON.stringify(next))
    } catch {
      // The saved emoji remains available during the current session.
    }
    closeCrop()
    onSelect({ native: value })
  }

  const [iconCatalog, setIconCatalog] = React.useState<IconCatalog | null>(() =>
    getLoadedIconCatalog(),
  )
  React.useEffect(() => {
    if (!visitedTabs.has("icons") || iconCatalog) return
    let active = true
    void loadIconCatalog()
      .then((catalog) => {
        if (active) setIconCatalog(catalog)
      })
      .catch(() => {
        // Keep the placeholder tiles if the catalog chunk cannot load.
      })
    return () => {
      active = false
    }
  }, [visitedTabs, iconCatalog])

  const visibleIcons = React.useMemo(
    () => PICKER_ICON_NAMES.filter((name) => name.includes(iconFilter.trim().toLowerCase())),
    [iconFilter],
  )
  const selectIcon = React.useCallback(
    (name: string) => onSelect({ native: makeIconValue(name, iconColor) }),
    [iconColor, onSelect],
  )
  const tabs: Array<[PickerTab, string]> = emojiOnly
    ? [["emoji", t("emojiPicker.emoji")]]
    : [
        ["emoji", t("emojiPicker.emoji")],
        ["icons", t("emojiPicker.icons")],
        ["upload", t("emojiPicker.upload")],
      ]

  function selectTab(nextTab: PickerTab) {
    setTab(nextTab)
    setVisitedTabs((visited) => {
      if (visited.has(nextTab)) return visited
      const next = new Set(visited)
      next.add(nextTab)
      return next
    })
  }

  return (
    <div
      ref={ref}
      className="amby-emoji-picker-panel flex min-h-[424px] w-[352px] flex-col"
      onPaste={(event) => {
        const file = Array.from(event.clipboardData.files).find((item) =>
          item.type.startsWith("image/"),
        )
        if (file) {
          event.preventDefault()
          selectImage(file)
        }
      }}
    >
      <div className="flex h-11 items-stretch px-2">
        {tabs.map(([value, label]) => (
          <Button
            variant={null}
            size={null}
            key={value}
            type="button"
            className={cn(
              cn(
                "relative px-3 text-xs text-fg-muted hover:text-fg",
                tab === value &&
                  "text-fg after:absolute after:inset-x-2 after:bottom-0 after:h-0.5 after:bg-accent",
              ),
              "h-auto min-w-0 shrink text-left whitespace-normal font-normal",
            )}
            onClick={() => selectTab(value)}
          >
            {label}
          </Button>
        ))}
        {onClear && (
          <IconButton
            variant="danger"
            size="icon-sm"
            type="button"
            label={t("emojiPicker.removeIcon")}
            className="ml-auto self-center"
            onClick={onClear}
          >
            <Trash2 className="size-4" />
          </IconButton>
        )}
      </div>

      {visitedTabs.has("emoji") && (
        <div className={cn("min-h-0 flex-1", tab !== "emoji" && "hidden")}>
          <StableEmojiMartPicker
            language={i18n.resolvedLanguage ?? i18n.language}
            i18n={emojiI18n}
            onEmojiSelect={onSelect}
            onClose={onClose}
            theme={resolvedTheme === "dark" ? "dark" : "light"}
          />
        </div>
      )}

      {visitedTabs.has("icons") && (
        <div className={cn("flex h-[380px] flex-col", tab !== "icons" && "hidden")}>
          <div className="relative flex gap-2 border-b border-line p-3">
            <label className="flex h-10 min-w-0 flex-1 items-center gap-2 rounded-[10px] border border-line-strong px-3 focus-within:border-accent dark:bg-line-strong/30">
              <Search className="size-5 text-fg-muted" />
              <input
                value={iconFilter}
                onChange={(event) => setIconFilter(event.target.value)}
                placeholder={t("emojiPicker.filter")}
                className="min-w-0 flex-1 bg-transparent text-sm text-fg outline-hidden placeholder:text-fg-muted"
              />
            </label>
            <IconButton
              size="icon-lg"
              type="button"
              label={t("emojiPicker.iconColor")}
              className="rounded-[10px] border border-line-strong hover:bg-surface-hover dark:bg-line-strong/30"
              onClick={() => setColorOpen((open) => !open)}
            >
              <span
                className="size-4 rounded-full"
                data-amby-icon-color={iconColor ? iconColor.toLowerCase() : undefined}
                style={userColorStyle({ backgroundColor: iconColor })}
              />
            </IconButton>
            {colorOpen && (
              <div className="absolute right-3 top-[58px] z-10 grid grid-cols-3 gap-2 rounded-lg border border-line bg-surface-overlay p-2 shadow-3">
                {ICON_PICKER_COLORS.map((color) => (
                  <IconButton
                    variant={null}
                    size="icon-compact"
                    key={color}
                    type="button"
                    label={color}
                    data-amby-icon-color={color.toLowerCase()}
                    className={cn(
                      "rounded-full border-2",
                      iconColor === color ? "border-fg" : "border-transparent",
                    )}
                    style={userColorStyle({ backgroundColor: color })}
                    onClick={() => {
                      setIconColor(color)
                      setColorOpen(false)
                    }}
                  />
                ))}
              </div>
            )}
          </div>
          <IconGrid
            iconNames={visibleIcons}
            iconCatalog={iconCatalog}
            iconColor={iconColor}
            onSelect={selectIcon}
          />
        </div>
      )}

      {visitedTabs.has("upload") && (
        <div
          className={cn(
            "flex h-[380px] flex-col gap-3 overflow-y-auto p-4",
            tab !== "upload" && "hidden",
          )}
        >
          <input
            ref={inputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(event) => {
              selectImage(event.target.files?.[0])
              event.target.value = ""
            }}
          />
          {cropDraft ? (
            <div className="flex flex-col items-center gap-3">
              <input
                value={cropDraft.name}
                onChange={(event) =>
                  setCropDraft((draft) => (draft ? { ...draft, name: event.target.value } : null))
                }
                placeholder={t("emojiPicker.customName")}
                className="h-9 w-full rounded-lg border border-line bg-transparent px-3 text-sm text-fg outline-hidden placeholder:text-fg-muted focus:border-accent"
              />
              <div
                className="relative size-40 touch-none cursor-move overflow-hidden rounded-xl border border-line bg-surface-hover/30"
                onPointerDown={(event) => {
                  event.currentTarget.setPointerCapture(event.pointerId)
                  cropDragRef.current = {
                    x: event.clientX,
                    y: event.clientY,
                    offsetX: cropOffset.x,
                    offsetY: cropOffset.y,
                  }
                }}
                onPointerMove={(event) => {
                  const drag = cropDragRef.current
                  if (!drag) return
                  setCropOffset(
                    clampOffset(
                      drag.offsetX + event.clientX - drag.x,
                      drag.offsetY + event.clientY - drag.y,
                    ),
                  )
                }}
                onPointerUp={() => {
                  cropDragRef.current = null
                }}
                onPointerCancel={() => {
                  cropDragRef.current = null
                }}
              >
                <img
                  src={cropDraft.url}
                  alt=""
                  draggable={false}
                  className="pointer-events-none absolute left-1/2 top-1/2 max-w-none select-none"
                  style={{
                    width:
                      cropDraft.image.naturalWidth *
                      Math.max(
                        CROP_SIZE / cropDraft.image.naturalWidth,
                        CROP_SIZE / cropDraft.image.naturalHeight,
                      ),
                    height:
                      cropDraft.image.naturalHeight *
                      Math.max(
                        CROP_SIZE / cropDraft.image.naturalWidth,
                        CROP_SIZE / cropDraft.image.naturalHeight,
                      ),
                    transform: `translate(calc(-50% + ${cropOffset.x}px), calc(-50% + ${cropOffset.y}px)) scale(${cropZoom})`,
                  }}
                />
                <div className="pointer-events-none absolute inset-0 rounded-xl ring-1 ring-inset ring-fg/15" />
              </div>
              <label className="flex w-full items-center gap-3 text-xs text-fg-muted">
                {t("emojiPicker.zoom")}
                <input
                  type="range"
                  min="1"
                  max="3"
                  step="0.05"
                  value={cropZoom}
                  className="min-w-0 flex-1 accent-accent"
                  onChange={(event) => {
                    const zoom = Number(event.target.value)
                    setCropZoom(zoom)
                    setCropOffset((offset) => clampOffset(offset.x, offset.y, zoom))
                  }}
                />
              </label>
              <div className="flex w-full justify-end gap-2">
                <Button
                  variant="toolbar"
                  size={null}
                  type="button"
                  className="rounded-md px-3 text-xs h-auto min-w-0 shrink text-left whitespace-normal min-h-8 py-1 font-normal"
                  onClick={closeCrop}
                >
                  {t("emojiPicker.cancel")}
                </Button>
                <Button
                  variant="default"
                  size={null}
                  type="button"
                  disabled={!cropDraft.name.trim()}
                  className="rounded-md px-3 text-xs font-medium h-auto min-w-0 shrink text-left whitespace-normal min-h-8 py-1"
                  onClick={saveCrop}
                >
                  {t("emojiPicker.saveCustom")}
                </Button>
              </div>
            </div>
          ) : (
            <Button
              variant={null}
              size={null}
              type="button"
              className={cn(
                "w-full flex-col gap-2 rounded-lg border border-dashed border-line bg-surface-hover/20 text-fg-muted hover:border-accent/50 hover:bg-surface-hover/40",
                dragging && "border-accent bg-surface-hover/60",
                "h-auto min-w-0 shrink text-left whitespace-normal min-h-32 py-2 font-normal",
              )}
              onClick={() => inputRef.current?.click()}
              onDragEnter={(event) => {
                event.preventDefault()
                setDragging(true)
              }}
              onDragOver={(event) => event.preventDefault()}
              onDragLeave={() => setDragging(false)}
              onDrop={(event) => {
                event.preventDefault()
                setDragging(false)
                selectImage(
                  Array.from(event.dataTransfer.files).find((file) =>
                    file.type.startsWith("image/"),
                  ),
                )
              }}
            >
              <span className="flex size-9 items-center justify-center rounded-full bg-surface shadow-1">
                {dragging ? <Upload className="size-4" /> : <ImagePlus className="size-4" />}
              </span>
              <span className="text-sm font-medium text-fg">{t("emojiPicker.uploadImage")}</span>
              <span className="text-xs">{t("emojiPicker.dropImage")}</span>
            </Button>
          )}
          {!cropDraft && customEmoji.length > 0 && (
            <div className="border-t border-line pt-3">
              <p className="mb-2 text-3xs font-medium uppercase tracking-wider text-fg-muted">
                {t("emojiPicker.custom")}
              </p>
              <div className="grid grid-cols-4 gap-2">
                {customEmoji.map((item) => (
                  <Button
                    variant="ghost"
                    size={null}
                    key={item.id}
                    type="button"
                    title={item.name}
                    className="min-w-0 flex-col gap-1 rounded-md p-1 justify-start font-normal"
                    onClick={() => onSelect({ native: item.value })}
                  >
                    <IconValue value={item.value} className="size-10" />
                    <span className="w-full truncate text-3xs text-fg-muted">{item.name}</span>
                  </Button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
