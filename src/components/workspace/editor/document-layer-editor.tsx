import * as React from "react"
import { Spinner } from "@/components/ui/primitives"
import { useDocumentEditor } from "@/lib/modules/host"
import type { DocumentEditorLayer, DocumentEditorProps } from "@/lib/modules/host/sdk"
import { SurfaceErrorBoundary } from "../surface-error-boundary"

type Props = DocumentEditorProps & { layer: DocumentEditorLayer }

function LayerSpinner() {
  return (
    <div className="flex h-full w-full items-center justify-center">
      <Spinner className="[&_svg]:size-6" />
    </div>
  )
}

/** Reads the component on each mount, so a retry after a failed load gets the fresh one. */
function ContributedEditor({ layer, ...props }: Props) {
  const Editor = useDocumentEditor(layer)
  // The module is on but not active yet: the vault is still opening.
  return Editor ? <Editor {...props} /> : <LayerSpinner />
}

/** The canvas or sketch editor supplied by its module, loaded when the layer is first shown. */
export function DocumentLayerEditor(props: Props) {
  return (
    <SurfaceErrorBoundary scope={`document-editor:${props.layer}`}>
      <React.Suspense fallback={<LayerSpinner />}>
        <ContributedEditor {...props} />
      </React.Suspense>
    </SurfaceErrorBoundary>
  )
}
