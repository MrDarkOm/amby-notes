import { lazy, Suspense, useEffect, useState, type ComponentProps } from "react"

const LogViewerDialog = lazy(() =>
  import("./log-viewer-dialog").then((module) => ({ default: module.LogViewerDialog })),
)

export function LazyLogViewerDialog(props: ComponentProps<typeof LogViewerDialog>) {
  const [opened, setOpened] = useState(false)
  useEffect(() => {
    if (props.open) setOpened(true)
  }, [props.open])
  if (!props.open && !opened) return null

  return (
    <Suspense fallback={null}>
      <LogViewerDialog {...props} />
    </Suspense>
  )
}
