import * as React from "react"
import { AlertTriangle } from "lucide-react"
import { Button, logger, useT } from "@amby/plugin-api"
import { SKETCH_PLUGIN_ID } from "./sketch-constants"

interface SketchErrorBoundaryProps {
  children: React.ReactNode
  onReset?: () => void
}

interface SketchErrorBoundaryState {
  hasError: boolean
  error: Error | null
}

function SketchErrorFallback({ onReset }: { onReset: () => void }) {
  const { t } = useT(SKETCH_PLUGIN_ID)

  return (
    <div className="flex h-full w-full flex-col items-center justify-center p-6 text-center bg-surface text-fg">
      <div className="flex size-12 items-center justify-center rounded-full bg-danger/10 text-danger mb-4">
        <AlertTriangle className="size-6" />
      </div>
      <h3 className="text-base font-medium mb-1">{t("newItem.sketchErrorTitle")}</h3>
      <p className="text-sm text-fg-muted max-w-sm mb-4">{t("newItem.sketchErrorDesc")}</p>
      <Button variant="outline" size="sm" onClick={onReset}>
        {t("newItem.sketchRetry")}
      </Button>
    </div>
  )
}

export class SketchErrorBoundary extends React.Component<
  SketchErrorBoundaryProps,
  SketchErrorBoundaryState
> {
  override state: SketchErrorBoundaryState = {
    hasError: false,
    error: null,
  }

  static getDerivedStateFromError(error: Error): SketchErrorBoundaryState {
    return { hasError: true, error }
  }

  override componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    logger.error("sketch_render_error", {
      errorType: error instanceof Error ? error.name : typeof error,
      componentStackPresent: Boolean(errorInfo.componentStack),
    })
  }

  private handleRetry = () => {
    this.setState({ hasError: false, error: null })
    this.props.onReset?.()
  }

  override render() {
    if (this.state.hasError) {
      return <SketchErrorFallback onReset={this.handleRetry} />
    }

    return this.props.children
  }
}
