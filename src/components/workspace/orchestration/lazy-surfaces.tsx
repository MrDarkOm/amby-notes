import * as React from "react"
import { SurfaceErrorBoundary } from "../surface-error-boundary"
import { MotionSpinner } from "@/lib/motion"
import {
  useCreativeSurfacesStore,
  type CreativeProjectPageProps,
} from "@/lib/modules/host/creative-surfaces"
import { DEV_CREATIVE_SURFACES } from "@/lib/modules/host/dev-creative-source"

// Lazy-loaded so @xyflow/react and d3-force are excluded from the initial bundle.
// They are fetched from their own chunks the first time the user opens a Canvas
// or Graph tab, then cached by the browser.
export const GraphTabView = React.lazy(() =>
  import("../graph-tab-view").then((m) => ({ default: m.GraphTabView })),
)
export function ProjectPage(props: CreativeProjectPageProps) {
  const Impl =
    useCreativeSurfacesStore((state) => state.ProjectPage) ??
    DEV_CREATIVE_SURFACES?.ProjectPage ??
    null
  return Impl ? <Impl {...props} /> : null
}
// The rich-text/source editor pulls in Tiptap, CodeMirror, and emoji-mart.

export const DatabaseWorkspace = React.lazy(() =>
  import("../database/database-workspace").then((m) => ({ default: m.DatabaseWorkspace })),
)

/** Lazy surface whose crash stays inside its own tab instead of replacing the window. */
export function SurfaceSuspense({
  scope,
  resetKey,
  children,
}: {
  scope: string
  resetKey?: string | number
  children: React.ReactNode
}) {
  return (
    <SurfaceErrorBoundary scope={scope} resetKey={resetKey}>
      <React.Suspense fallback={<LazyEditorFallback />}>{children}</React.Suspense>
    </SurfaceErrorBoundary>
  )
}

/** How long a surface may take before its card shows a spinner (a quick load shows none). */
const SPINNER_DELAY_MS = 300

/**
 * What a tab shows while its surface's code is fetched: the page's card itself, so the pane is
 * never bare beside a tab that is already there, and a spinner in it only if the wait is long.
 */
export function LazyEditorFallback({
  bare = false,
}: {
  /** Inside a page that already draws its card: the spinner alone. */
  bare?: boolean
}) {
  const [slow, setSlow] = React.useState(false)
  React.useEffect(() => {
    const timer = window.setTimeout(() => setSlow(true), SPINNER_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [])
  const spinner = slow && (
    <MotionSpinner>
      <span className="size-5 rounded-full border-2 border-muted-foreground border-t-transparent" />
    </MotionSpinner>
  )
  if (bare) {
    return <div className="flex h-full flex-1 items-center justify-center">{spinner}</div>
  }
  return (
    <div
      className="amby-workspace-surface relative mb-2 mt-0 flex min-h-0 min-w-0 flex-1 items-center justify-center overflow-hidden rounded-xl border border-border/80 bg-[var(--note-surface)]"
      style={{ boxShadow: "var(--note-surface-shadow)" }}
    >
      {spinner}
    </div>
  )
}
