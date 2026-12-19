export type AutosaveDocumentKind = "markdown" | "canvas" | "sketch"

/** A stable identity for a saveable buffer. */
export interface AutosaveKey {
  generation: number
  kind: AutosaveDocumentKind
  documentId: string
}

export interface AutosaveDiagnostic {
  key: AutosaveKey
  operationId: string
  phase: "started" | "succeeded" | "failed"
  queueWaitMs: number
  durationMs?: number
}
