import type * as React from "react"
import type { TabTarget } from "./tab-types"
export type AppendHeadingsResult = "added" | "unchanged" | "blocked"
export interface EditorFrameProps {
  noteId: string
  vaultPath?: string
  locked?: boolean
  content: string
  /** Scrolls the page to its n-th heading. */
  scrollToHeading: (index: number) => void
  /** False where headings are not on screen to jump to (the source editor). */
  canJump: boolean
  /** Available on an editable text layer and applied to its current editor buffer. */
  appendMissingHeadings?: (titles: readonly string[]) => AppendHeadingsResult
  onOpenNote?: (noteId: string) => void
  children: React.ReactNode
}
export interface HeaderTab {
  key: string
  fileId: string
  title: string
  icon?: string
  /** A vector icon shown instead of `icon`; set when the tab has no emoji of its own. */
  Icon?: React.ComponentType<{ className?: string }>
  /** Shown first in the strip, as an icon only. */
  pinned?: boolean
}
/** One step of a page's breadcrumb. The last crumb is the page itself and is never a link. */
export interface PageCrumb {
  key: string
  label: string
  /** A small glyph in front of the label (already sized: `size-3`). */
  icon?: React.ReactNode
  /** Makes the crumb a link; the last crumb ignores it. */
  onOpen?: () => void
}
export interface PageFocusTabs {
  title: string
  tabs: HeaderTab[]
  activeTabKey?: string
  activeFileId?: string
  favorites?: Set<string>
  onTabChange?: (key: string) => void
  onToggleFavorite?: (id: string) => void
  onCloseAllTabs?: () => void
}
export interface NoteTrailProps {
  noteId: string | undefined
  /** The note's folders: what the header shows when there is no path of the module's own. */
  folderCrumbs: PageCrumb[]
  /** Opens a page of the module in place (a history step). */
  onOpenPage?: (pageId: string, sectionId?: string) => void
  /** Opens any tab target through the workspace tab strip. */
  onOpenTab?: (target: TabTarget, options?: { newTab?: boolean; inPlace?: boolean }) => void
  onOpenNote?: (noteId: string) => void
  render: (crumbs: PageCrumb[]) => React.ReactElement | null
}
