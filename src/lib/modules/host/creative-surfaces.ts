import type * as React from "react"
import { create } from "zustand"
import type { EditorFrameProps } from "@/components/workspace/editor/document-body"
import type { NoteTrailProps } from "@/components/workspace/editor/document-header"
import type { PageFocusTabs } from "@/components/workspace/page-chrome/page-chrome-types"
import type { PanelRenderProps } from "@/components/workspace/panel-registry"

/** What the shell hands every workshop page for the shared header and the floating bar. */
export interface CreativePageHost {
  onBack?: () => void
  onForward?: () => void
  canGoBack?: boolean
  canGoForward?: boolean
  isFocusMode?: boolean
  onToggleFocusMode?: () => void
  /** The tab menu that names the page in focus mode. */
  focusTabs?: Omit<PageFocusTabs, "title">
  onOpenInNewTab?: () => void
  onSplitRight?: () => void
  onSplitDown?: () => void
  /** Stars or unstars a note (the shared favorites of Amby). */
  onToggleFavorite?: (noteId: string) => void
  /** Shows a folder of the vault (vault-relative; empty is the vault itself) in the file manager. */
  onShowInExplorer?: (vaultPath: string) => void
  onShowInTree?: (vaultPath: string) => void
}

export interface CreativeProjectPageProps {
  projectId: string
  onOpenDatabase: (databaseId: string, title: string) => void
  onOpenProject: (projectId: string, sectionId?: string) => void
  onOpenNote?: (noteId: string) => void
  vaultPath?: string | null
  onChanged?: () => Promise<void>
  onTitle?: (title: string) => void
  section?: string | null
  onShowSection?: (sectionId: string) => void
  host?: CreativePageHost
}

export interface CreativeNoteProviderProps {
  noteId: string | null
  children: React.ReactNode
}

export interface CreativeSurfaces {
  CreativePanel: React.ComponentType<PanelRenderProps> | null
  CreativeSettings: React.ComponentType | null
  ProjectPage: React.ComponentType<CreativeProjectPageProps> | null
  DossierFrame: React.ComponentType<EditorFrameProps> | null
  CreativeNoteTrail: React.ComponentType<NoteTrailProps> | null
  CreativeNoteProvider: React.ComponentType<CreativeNoteProviderProps> | null
}

const EMPTY_SURFACES: CreativeSurfaces = {
  CreativePanel: null,
  CreativeSettings: null,
  ProjectPage: null,
  DossierFrame: null,
  CreativeNoteTrail: null,
  CreativeNoteProvider: null,
}

export const useCreativeSurfacesStore = create<CreativeSurfaces>(() => ({ ...EMPTY_SURFACES }))

export function registerCreativeSurfaces(surfaces: Partial<CreativeSurfaces>): void {
  useCreativeSurfacesStore.setState((current) => ({ ...current, ...surfaces }))
}

export function clearCreativeSurfaces(): void {
  useCreativeSurfacesStore.setState({ ...EMPTY_SURFACES })
}
