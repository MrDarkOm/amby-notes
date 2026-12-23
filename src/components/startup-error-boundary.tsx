import { Button } from "@/components/ui/button"
import { Component, type ErrorInfo, type ReactNode } from "react"
import { startupDiagnosticReport } from "@/lib/diagnostics"
import { errorType, logger } from "@/lib/logger"
import { exportTextFile } from "@/lib/storage"
import i18n from "@/lib/i18n"

interface StartupErrorBoundaryProps {
  children: ReactNode
}

interface StartupErrorBoundaryState {
  error: Error | null
  reportStatus: "idle" | "saved" | "failed"
}

export class StartupErrorBoundary extends Component<
  StartupErrorBoundaryProps,
  StartupErrorBoundaryState
> {
  state: StartupErrorBoundaryState = { error: null, reportStatus: "idle" }

  static getDerivedStateFromError(error: Error): StartupErrorBoundaryState {
    return { error, reportStatus: "idle" }
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    logger.error("startup_failure", {
      errorType: errorType(error),
      componentStackPresent: Boolean(errorInfo.componentStack),
    })
  }

  private restart = () => {
    window.location.reload()
  }

  private exportDiagnostic = async () => {
    const { error } = this.state
    if (!error) return

    try {
      const saved = await exportTextFile(
        startupDiagnosticReport(error),
        "amby-diagnostic-report.json",
      )
      this.setState({ reportStatus: saved ? "saved" : "idle" })
    } catch {
      this.setState({ reportStatus: "failed" })
    }
  }

  render() {
    const { children } = this.props
    const { error, reportStatus } = this.state
    if (!error) return children

    return (
      <main
        data-glass-frame
        className="flex min-h-screen items-center justify-center bg-surface p-6 text-fg"
      >
        <section className="w-full max-w-lg rounded-xl border border-line bg-surface-raised p-7 shadow-1">
          <p className="text-sm font-medium text-danger">{i18n.t("startup.recover")}</p>
          <h1 className="mt-2 text-2xl font-semibold">{i18n.t("startup.title")}</h1>
          <p className="mt-3 text-sm leading-6 text-fg-muted">{i18n.t("startup.description")}</p>
          <div className="mt-6 flex flex-wrap gap-3">
            <Button
              variant="default"
              size={null}
              className="px-4 py-2"
              onClick={this.restart}
              type="button"
            >
              {i18n.t("startup.restart")}
            </Button>
            <Button
              variant="outline"
              size={null}
              className="h-auto min-w-0 shrink border-line px-4 py-2 text-left whitespace-normal shadow-none dark:border-line dark:bg-surface dark:hover:bg-surface-hover"
              onClick={this.exportDiagnostic}
              type="button"
            >
              {i18n.t("startup.export")}
            </Button>
          </div>
          {reportStatus === "saved" && (
            <p className="mt-4 text-sm text-fg-muted">{i18n.t("startup.exported")}</p>
          )}
          {reportStatus === "failed" && (
            <p className="mt-4 text-sm text-danger">{i18n.t("startup.exportFailed")}</p>
          )}
        </section>
      </main>
    )
  }
}
