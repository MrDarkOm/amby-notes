import * as React from "react"
import { SurfaceErrorBoundary } from "../surface-error-boundary"
import { Spinner } from "@/components/ui/primitives"

// Lazy-loaded so @xyflow/react and d3-force are excluded from the initial bundle.
// They are fetched from their own chunks the first time the user opens a Canvas
// or Graph tab, then cached by the browser.
export const GraphTabView = React.lazy(() =>
  import("../graph-tab-view").then((m) => ({ default: m.GraphTabView })),
)
// The rich-text/source editor pulls in Tiptap, CodeMirror, and emoji-mart.

const loadDatabaseWorkspace = () => import("../database/database-workspace")

export const DatabaseWorkspace = React.lazy(() =>
  loadDatabaseWorkspace().then((m) => ({ default: m.DatabaseWorkspace })),
)

// eslint-disable-next-line react-refresh/only-export-components -- shares the loader of the lazy surface
export const preloadDatabaseWorkspace = async (): Promise<void> => {
  await loadDatabaseWorkspace()
}

export const WorkspaceMobileLayout = React.lazy(() =>
  import("../mobile/mobile-layout").then((m) => ({ default: m.WorkspaceMobileLayout })),
)

export const WhatsNewPage = React.lazy(() =>
  import("../whats-new/whats-new-page").then((m) => ({ default: m.WhatsNewPage })),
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
  const spinner = slow && <Spinner className="[&_svg]:size-5" />
  if (bare) {
    return <div className="flex h-full flex-1 items-center justify-center">{spinner}</div>
  }
  return (
    <div
      className="amby-workspace-surface relative mb-2 mt-0 flex min-h-0 min-w-0 flex-1 items-center justify-center overflow-hidden rounded-xl border border-line/80 bg-editor-bg"
      style={{ boxShadow: "var(--shadow-editor-surface)" }}
    >
      {spinner}
    </div>
  )
}
