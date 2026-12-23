import * as React from "react"

const SyncCompareDialog = React.lazy(() =>
  import("./sync-compare-dialog").then((m) => ({ default: m.SyncCompareDialog })),
)

export function LazySyncCompareDialog(props: React.ComponentProps<typeof SyncCompareDialog>) {
  return (
    <React.Suspense fallback={null}>
      <SyncCompareDialog {...props} />
    </React.Suspense>
  )
}
