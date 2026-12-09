"use client"

import { Button } from "@/components/ui/button"
import * as React from "react"
import { useTranslation } from "react-i18next"
import { AlertCircle, AlertTriangle, CheckCircle2, Workflow } from "lucide-react"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { cn } from "@/lib/utils"
import type { Edge } from "@xyflow/react"
import type { CanvasFlowNode } from "@/lib/canvas-format"
import {
  parseMermaidFlowchart,
  convertMermaidToCanvas,
  type MermaidParseResult,
} from "./canvas-mermaid"

export interface CanvasMermaidDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onInsert: (nodes: CanvasFlowNode[], edges: Edge[]) => void
  flowCenter: { x: number; y: number }
}

const DEFAULT_EXAMPLE = `flowchart TD
  A[Начало] --> B[Обработка]
  B -->|Успех| C[Готово]
  B -->|Ошибка| D[Повтор]
  D --> B`

export function CanvasMermaidDialog({
  open,
  onOpenChange,
  onInsert,
  flowCenter,
}: CanvasMermaidDialogProps) {
  const { t } = useTranslation()
  const [code, setCode] = React.useState(DEFAULT_EXAMPLE)
  const [directionOverride, setDirectionOverride] = React.useState<"auto" | "TD" | "LR">("auto")

  const parsed = React.useMemo<MermaidParseResult>(() => {
    const res = parseMermaidFlowchart(code)
    if (directionOverride !== "auto") {
      return { ...res, direction: directionOverride }
    }
    return res
  }, [code, directionOverride])

  const handleInsert = () => {
    if (!parsed.isValid) return
    const result = convertMermaidToCanvas(parsed, flowCenter)
    onInsert(result.nodes, result.edges)
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl border-line bg-surface p-6 text-fg shadow-2xl">
        <DialogHeader>
          <div className="flex items-center gap-2">
            <Workflow className="size-5 text-accent" />
            <DialogTitle className="text-base font-semibold">
              {t("canvas.mermaidTitle")}
            </DialogTitle>
          </div>
          <p className="text-xs text-fg-muted">{t("canvas.mermaidDesc")}</p>
        </DialogHeader>

        <div className="flex flex-col gap-3 pt-2">
          <div className="flex items-center justify-between text-xs text-fg-muted">
            <span>{t("canvas.mermaidDirection")}:</span>
            <div className="flex items-center gap-1">
              <Button
                variant={null}
                size={null}
                type="button"
                onClick={() => setDirectionOverride("auto")}
                className={cn(
                  cn(
                    "rounded px-2 py-0.5 text-xs",
                    directionOverride === "auto"
                      ? "bg-accent text-fg-on-accent font-medium"
                      : "bg-surface-sunken text-fg-muted hover:bg-surface-hover",
                  ),
                  "h-auto min-w-0 shrink text-left whitespace-normal font-normal",
                )}
              >
                {t("canvas.mermaidDirectionAuto")}
              </Button>
              <Button
                variant={null}
                size={null}
                type="button"
                onClick={() => setDirectionOverride("TD")}
                className={cn(
                  cn(
                    "rounded px-2 py-0.5 text-xs",
                    directionOverride === "TD"
                      ? "bg-accent text-fg-on-accent font-medium"
                      : "bg-surface-sunken text-fg-muted hover:bg-surface-hover",
                  ),
                  "h-auto min-w-0 shrink text-left whitespace-normal font-normal",
                )}
              >
                {t("canvas.mermaidDirectionTD")}
              </Button>
              <Button
                variant={null}
                size={null}
                type="button"
                onClick={() => setDirectionOverride("LR")}
                className={cn(
                  cn(
                    "rounded px-2 py-0.5 text-xs",
                    directionOverride === "LR"
                      ? "bg-accent text-fg-on-accent font-medium"
                      : "bg-surface-sunken text-fg-muted hover:bg-surface-hover",
                  ),
                  "h-auto min-w-0 shrink text-left whitespace-normal font-normal",
                )}
              >
                {t("canvas.mermaidDirectionLR")}
              </Button>
            </div>
          </div>

          <textarea
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder={t("canvas.mermaidCodePlaceholder")}
            rows={8}
            className="w-full resize-none rounded-md border border-line bg-surface-raised p-3 font-mono text-xs text-fg outline-hidden focus:ring-1 focus:ring-focus"
          />

          {/* Diagnostics and preview stats */}
          <div className="flex flex-col gap-1 rounded-md border border-line/60 bg-surface-sunken/30 p-2.5 text-xs">
            {parsed.isValid ? (
              <div className="flex items-center gap-2 text-success-fg">
                <CheckCircle2 className="size-3.5 shrink-0" />
                <span>
                  {t("canvas.mermaidSyntaxValid")} ·{" "}
                  {t("canvas.mermaidNodesDetected", { count: parsed.nodes.size })} ·{" "}
                  {t("canvas.mermaidEdgesDetected", { count: parsed.edges.length })}
                </span>
              </div>
            ) : code.trim() ? (
              <div className="flex items-center gap-2 text-danger">
                <AlertCircle className="size-3.5 shrink-0" />
                <span>
                  {parsed.diagnostics.find((d) => d.severity === "error")?.message ??
                    t("canvas.mermaidEmptyInput")}
                </span>
              </div>
            ) : (
              <span className="text-fg-muted">{t("canvas.mermaidEmptyInput")}</span>
            )}

            {parsed.diagnostics
              .filter((d) => d.severity === "warning")
              .map((w, idx) => (
                <div key={idx} className="flex items-center gap-2 text-warning-fg text-2xs">
                  <AlertTriangle className="size-3 shrink-0" />
                  <span>{w.message}</span>
                </div>
              ))}
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <Button
              variant="outline"
              size={null}
              type="button"
              onClick={() => onOpenChange(false)}
              className="rounded-md border-line bg-surface-raised px-3 py-1.5 text-xs font-medium text-fg hover:bg-surface-hover h-auto min-w-0 shrink text-left whitespace-normal shadow-none dark:border-line dark:bg-surface-raised dark:hover:bg-surface-hover"
            >
              {t("canvas.cancel")}
            </Button>
            <Button
              variant={null}
              size={null}
              type="button"
              disabled={!parsed.isValid}
              onClick={handleInsert}
              className={cn(
                cn(
                  "rounded-md px-3 py-1.5 text-xs font-medium",
                  parsed.isValid
                    ? "bg-accent text-fg-on-accent hover:bg-accent/90"
                    : "bg-surface-sunken text-fg-muted cursor-not-allowed opacity-50",
                ),
                "h-auto min-w-0 shrink text-left whitespace-normal ",
              )}
            >
              {t("canvas.mermaidInsert")}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
