import { registerHostEditorContexts } from "@/lib/modules/host/plugin-contributions"
import { HeadingHintsContext } from "./heading-hints-context"
import { NotePageAboveContext, NotePagesDossierContext } from "./note-pages-context"

/**
 * Hands the editor's React contexts to the plugin `NoteProvider` host. Importing this module is
 * the registration. It only pulls in the small context modules, so the workspace imports it
 * eagerly (see `cached-document-editor.tsx`): the first note's provider host reads the contexts
 * once when it mounts, which can be before the lazily loaded editor chunk has been imported.
 */
registerHostEditorContexts({
  HeadingHintsContext,
  NotePageAboveContext,
  NotePagesDossierContext,
})
