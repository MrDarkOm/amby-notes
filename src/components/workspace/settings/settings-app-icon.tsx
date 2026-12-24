"use client"

import * as React from "react"
import { useTheme } from "next-themes"
import { useTranslation } from "react-i18next"
import { Check, ImagePlus, Trash2 } from "lucide-react"

import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import {
  resolveAppIconPort,
  type AppIconAppearance,
  type AppIconId,
  type AppIconPort,
  type AppIconState,
  type ResolvedThemeTone,
} from "@/lib/storage/app-icon-port"

type BuiltInIconId = Exclude<AppIconId, "custom">

const BUILTIN_ICONS: readonly {
  id: BuiltInIconId
  labelKey: string
  lightSrc: string
  darkSrc: string
}[] = [
  {
    id: "default",
    labelKey: "mobile.settings.iconDefault",
    lightSrc: "/app-icons/default-light.png",
    darkSrc: "/app-icons/default.png",
  },
  {
    id: "writer",
    labelKey: "mobile.settings.iconWriter",
    lightSrc: "/app-icons/writer.png",
    darkSrc: "/app-icons/writer-dark.png",
  },
  {
    id: "minimal",
    labelKey: "mobile.settings.iconMinimal",
    lightSrc: "/app-icons/minimal.png",
    darkSrc: "/app-icons/minimal-dark.png",
  },
]

const APPEARANCE_OPTIONS: readonly { id: AppIconAppearance; labelKey: string }[] = [
  { id: "auto", labelKey: "settings.appearance.appIconToneAuto" },
  { id: "light", labelKey: "settings.appearance.themeLight" },
  { id: "dark", labelKey: "settings.appearance.themeDark" },
]

const ICON_SIZE = 512
const MACOS_TILE_SIZE = 420

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  radius: number,
) {
  ctx.beginPath()
  ctx.moveTo(x + radius, y)
  ctx.lineTo(x + size - radius, y)
  ctx.quadraticCurveTo(x + size, y, x + size, y + radius)
  ctx.lineTo(x + size, y + size - radius)
  ctx.quadraticCurveTo(x + size, y + size, x + size - radius, y + size)
  ctx.lineTo(x + radius, y + size)
  ctx.quadraticCurveTo(x, y + size, x, y + size - radius)
  ctx.lineTo(x, y + radius)
  ctx.quadraticCurveTo(x, y, x + radius, y)
  ctx.closePath()
}

function renderIconCanvas(image: HTMLImageElement, tileSize: number): Promise<number[]> {
  return new Promise((resolve, reject) => {
    const canvas = document.createElement("canvas")
    canvas.width = ICON_SIZE
    canvas.height = ICON_SIZE
    const ctx = canvas.getContext("2d")
    if (!ctx) {
      reject(new Error("canvasUnavailable"))
      return
    }
    const offset = Math.round((ICON_SIZE - tileSize) / 2)
    const radius = (220 / 1024) * tileSize
    ctx.clearRect(0, 0, ICON_SIZE, ICON_SIZE)
    ctx.save()
    drawRoundedRectPath(ctx, offset, offset, tileSize, radius)
    ctx.clip()

    const srcW = image.naturalWidth || image.width
    const srcH = image.naturalHeight || image.height
    const side = Math.min(srcW, srcH)
    const sx = (srcW - side) / 2
    const sy = (srcH - side) / 2
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = "high"
    ctx.drawImage(image, sx, sy, side, side, offset, offset, tileSize, tileSize)
    ctx.restore()

    canvas.toBlob(async (blob) => {
      if (!blob) {
        reject(new Error("pngEncodeFailed"))
        return
      }
      const buffer = await blob.arrayBuffer()
      resolve(Array.from(new Uint8Array(buffer)))
    }, "image/png")
  })
}

async function rasterizeCustomAppIcon(
  file: File,
): Promise<{ desktopPngBytes: number[]; macosPngBytes: number[] }> {
  const url = URL.createObjectURL(file)
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image()
      img.onload = () => resolve(img)
      img.onerror = () => reject(new Error("imageDecodeFailed"))
      img.src = url
    })
    const [desktopPngBytes, macosPngBytes] = await Promise.all([
      renderIconCanvas(image, ICON_SIZE),
      renderIconCanvas(image, MACOS_TILE_SIZE),
    ])
    return { desktopPngBytes, macosPngBytes }
  } finally {
    URL.revokeObjectURL(url)
  }
}

export interface AppIconSettingsProps {
  port?: AppIconPort
  rasterize?: typeof rasterizeCustomAppIcon
}

export function AppIconSettings({
  port: injectedPort,
  rasterize = rasterizeCustomAppIcon,
}: AppIconSettingsProps) {
  const { t } = useTranslation()
  const { resolvedTheme } = useTheme()
  const port = React.useMemo(() => injectedPort ?? resolveAppIconPort(), [injectedPort])
  const fileInputRef = React.useRef<HTMLInputElement>(null)
  const [state, setState] = React.useState<AppIconState>({
    active: "default",
    appearance: "auto",
    effectiveTone: resolvedTheme === "light" ? "light" : "dark",
    hasCustom: false,
    customPreviewDataUrl: null,
    persistence: "runtimeOnly",
  })
  const [busy, setBusy] = React.useState(false)
  const [errorKey, setErrorKey] = React.useState<string | null>(null)

  React.useEffect(() => {
    let active = true
    void port
      .getState()
      .then((next) => {
        if (active) setState(next)
      })
      .catch(() => {
        // Keep defaults if native state cannot be read.
      })
    return () => {
      active = false
    }
  }, [port])

  const previewTone: ResolvedThemeTone =
    state.appearance === "auto"
      ? resolvedTheme === "light"
        ? "light"
        : resolvedTheme === "dark"
          ? "dark"
          : state.effectiveTone
      : state.appearance

  const handleSelectIcon = async (iconId: AppIconId) => {
    if (busy) return
    if (iconId === "custom" && !state.hasCustom) {
      fileInputRef.current?.click()
      return
    }
    setBusy(true)
    setErrorKey(null)
    try {
      const next = await port.setIcon(iconId, state.appearance)
      setState(next)
    } catch {
      setErrorKey("settings.appearance.appIconApplyFailed")
    } finally {
      setBusy(false)
    }
  }

  const handleSelectAppearance = async (appearance: AppIconAppearance) => {
    if (busy || appearance === state.appearance) return
    setBusy(true)
    setErrorKey(null)
    try {
      const next = await port.setIcon(state.active, appearance)
      setState(next)
    } catch {
      setErrorKey("settings.appearance.appIconApplyFailed")
    } finally {
      setBusy(false)
    }
  }

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ""
    if (!file || busy) return
    setBusy(true)
    setErrorKey(null)
    try {
      const { desktopPngBytes, macosPngBytes } = await rasterize(file)
      const next = await port.setCustomIcon(desktopPngBytes, macosPngBytes)
      setState(next)
    } catch {
      setErrorKey("settings.appearance.appIconInvalidImage")
    } finally {
      setBusy(false)
    }
  }

  const handleClearCustom = async () => {
    if (busy || !state.hasCustom) return
    setBusy(true)
    setErrorKey(null)
    try {
      const next = await port.clearCustomIcon()
      setState(next)
    } catch {
      setErrorKey("settings.appearance.appIconApplyFailed")
    } finally {
      setBusy(false)
    }
  }

  const persistenceHintKey =
    state.persistence === "permissionDenied"
      ? "settings.appearance.appIconPermissionHint"
      : state.persistence === "applied"
        ? "settings.appearance.appIconAppliedHint"
        : "settings.appearance.appIconHint"

  return (
    <div className="space-y-3 py-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[12px] font-medium text-[var(--color-fg-muted)]">
          {t("settings.appearance.appIconToneLabel")}
        </span>
        <div
          role="group"
          aria-label={t("settings.appearance.appIconToneLabel")}
          className="inline-flex rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] p-0.5"
        >
          {APPEARANCE_OPTIONS.map((option) => {
            const active = state.appearance === option.id
            return (
              <Button
                key={option.id}
                type="button"
                variant="custom"
                disabled={busy}
                aria-pressed={active}
                data-app-icon-tone={option.id}
                onClick={() => void handleSelectAppearance(option.id)}
                className={cn(
                  "rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors",
                  active
                    ? "bg-[var(--color-accent-soft)] text-[var(--color-fg)]"
                    : "text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]",
                )}
              >
                {t(option.labelKey)}
              </Button>
            )
          })}
        </div>
      </div>

      <div
        className="grid grid-cols-4 gap-2"
        role="group"
        aria-label={t("settings.appearance.appIcon")}
      >
        {BUILTIN_ICONS.map((option) => {
          const active = state.active === option.id
          const src = previewTone === "light" ? option.lightSrc : option.darkSrc
          return (
            <Button
              key={option.id}
              type="button"
              variant="custom"
              disabled={busy}
              aria-pressed={active}
              data-app-icon={option.id}
              onClick={() => void handleSelectIcon(option.id)}
              className={cn(
                "flex flex-col items-center gap-1.5 rounded-xl border p-2 text-center transition-colors",
                active
                  ? "border-[var(--color-accent)] bg-[var(--color-accent-soft)] text-[var(--color-fg)]"
                  : "border-[var(--color-line)] bg-[var(--color-surface-raised)] text-[var(--color-fg-muted)] hover:border-[var(--color-fg-subtle)]",
              )}
            >
              <span className="relative block size-12 shrink-0 overflow-hidden rounded-xl shadow-sm">
                <img src={src} alt="" className="block size-full object-cover" />
                {active ? (
                  <span
                    aria-hidden="true"
                    className="absolute right-0.5 bottom-0.5 inline-flex size-4 items-center justify-center rounded-full bg-[var(--color-accent)] text-[var(--color-fg-on-accent)]"
                  >
                    <Check className="size-2.5" />
                  </span>
                ) : null}
              </span>
              <span className="text-[11px] font-medium leading-tight">{t(option.labelKey)}</span>
            </Button>
          )
        })}

        <Button
          type="button"
          variant="custom"
          disabled={busy}
          aria-pressed={state.active === "custom"}
          data-app-icon="custom"
          onClick={() => void handleSelectIcon("custom")}
          className={cn(
            "flex flex-col items-center gap-1.5 rounded-xl border p-2 text-center transition-colors",
            state.active === "custom"
              ? "border-[var(--color-accent)] bg-[var(--color-accent-soft)] text-[var(--color-fg)]"
              : "border-[var(--color-line)] bg-[var(--color-surface-raised)] text-[var(--color-fg-muted)] hover:border-[var(--color-fg-subtle)]",
          )}
        >
          <span className="relative flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-dashed border-[var(--color-line)] bg-[var(--color-surface)] shadow-sm">
            {state.customPreviewDataUrl ? (
              <img
                src={state.customPreviewDataUrl}
                alt=""
                className="block size-full object-cover"
              />
            ) : (
              <ImagePlus className="size-5 text-[var(--color-fg-subtle)]" aria-hidden="true" />
            )}
            {state.active === "custom" ? (
              <span
                aria-hidden="true"
                className="absolute right-0.5 bottom-0.5 inline-flex size-4 items-center justify-center rounded-full bg-[var(--color-accent)] text-[var(--color-fg-on-accent)]"
              >
                <Check className="size-2.5" />
              </span>
            ) : null}
          </span>
          <span className="text-[11px] font-medium leading-tight">
            {t("settings.appearance.appIconCustom")}
          </span>
        </Button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[12px] text-[var(--color-fg-subtle)]">{t(persistenceHintKey)}</p>
        <div className="flex items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/svg+xml"
            className="hidden"
            aria-label={t("settings.appearance.appIconChooseCustom")}
            onChange={(e) => void handleFileChange(e)}
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => fileInputRef.current?.click()}
          >
            <ImagePlus className="size-3.5" aria-hidden="true" />
            {t("settings.appearance.appIconChooseCustom")}
          </Button>
          {state.hasCustom ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => void handleClearCustom()}
            >
              <Trash2 className="size-3.5" aria-hidden="true" />
              {t("settings.appearance.appIconRemoveCustom")}
            </Button>
          ) : null}
        </div>
      </div>

      {errorKey ? (
        <p role="alert" className="text-[12px] text-[var(--color-danger)]">
          {t(errorKey)}
        </p>
      ) : null}
    </div>
  )
}
