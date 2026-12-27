import { type Document } from "../use-doc-store"
import { formatModified } from "../workspace-tree-utils"

/** Creates a placeholder document buffer without mutating store state during render. */
export function createFallbackDocument(
  fileId: string,
  title: string,
  path: string,
  created?: number | string,
  modified?: number | string,
): Document {
  return {
    id: fileId,
    title,
    content: "",
    created: typeof created === "number" ? formatModified(created) : (created ?? ""),
    modified: typeof modified === "number" ? formatModified(modified) : (modified ?? ""),
    wordCount: 0,
    path,
    revision: "",
    source: "",
  }
}
