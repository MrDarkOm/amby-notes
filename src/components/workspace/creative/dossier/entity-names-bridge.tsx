import * as React from "react"
import type { Editor } from "@tiptap/core"
import { entityNamesKey, entityNamesPlugin } from "./entity-names"
import { EntityNamesContext } from "./entity-names-context"

/**
 * Contributed editor bridge: attaches the world-entity mention decoration plugin to a mounted
 * Tiptap editor whenever `DossierFrame` provides `EntityNamesContext` for a story's text page.
 */
export function EntityNamesBridge({ editor }: { editor: Editor }) {
  const entityNames = React.useContext(EntityNamesContext)
  React.useEffect(() => {
    if (!editor || editor.isDestroyed || !entityNames) return
    editor.registerPlugin(entityNamesPlugin(entityNames))
    return () => {
      if (!editor.isDestroyed) editor.unregisterPlugin(entityNamesKey)
      entityNames.onHover(null, null)
    }
  }, [editor, entityNames])
  return null
}
