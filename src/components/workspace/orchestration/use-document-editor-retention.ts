import * as React from "react"
import { useNoteNoticesStore } from "../note-notices/use-note-notices-store"
import { useDocStore } from "../use-doc-store"
import { useVaultStore } from "../use-vault-store"
import { clearRecentInspections } from "../editor/note-editing-policy"
import { clearParsedDocCache } from "../tiptap/parsed-doc-cache"
import { DocumentEditorRetention } from "./document-editor-retention"

export function useDocumentEditorRetention() {
  const generation = useVaultStore((state) => state.generation)
  // A vault switch starts a new LRU: evictors of the old vault must never run again.
  const holder = React.useRef<{ generation: number; retention: DocumentEditorRetention } | null>(
    null,
  )
  if (holder.current?.generation !== generation) {
    clearParsedDocCache()
    clearRecentInspections()
    holder.current = { generation, retention: new DocumentEditorRetention() }
  }
  const { retention } = holder.current

  React.useEffect(() => {
    const unbindDocs = useDocStore.subscribe((state, previous) => {
      if (
        state.unsavedFileIds !== previous.unsavedFileIds ||
        state.externalConflicts !== previous.externalConflicts
      ) {
        retention.schedulePrune()
      }
    })
    const unbindNotices = useNoteNoticesStore.subscribe((state, previous) => {
      if (state.saveFailed !== previous.saveFailed || state.draftOffers !== previous.draftOffers) {
        retention.schedulePrune()
      }
    })
    return () => {
      unbindDocs()
      unbindNotices()
    }
  }, [retention])

  return { retention, generation }
}
