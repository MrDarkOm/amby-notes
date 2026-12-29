import { create } from "zustand"

interface NoteModulesState {
  /** Whether the Templates module is on in this window (set by the workspace). */
  templatesEnabled: boolean
  /** Whether the Daily notes module is on, with the action that opens today's note. */
  openDaily: (() => void) | null
  /** The dialog for a note from a template. */
  open: boolean
  /** Where the note goes: a folder or note path, or `null` for the vault root. */
  parentPath: string | null
  /** Optional template pre-selected when opening from the templates submenu. */
  initialTemplate: string | null
  setTemplatesEnabled: (enabled: boolean) => void
  setOpenDaily: (openDaily: (() => void) | null) => void
  /** The dialog opens to name a new template instead of a new note. */
  newTemplate: boolean
  show: (parentPath: string | null, initialTemplate?: string | null, newTemplate?: boolean) => void
  close: () => void
}

/**
 * The Templates and Daily notes actions offered by the file panel, the tree and the creation
 * dialog. The workspace sets what is on and mounts the one dialog that asks for the name and
 * the template.
 */
export const useNoteModulesStore = create<NoteModulesState>((set) => ({
  templatesEnabled: false,
  openDaily: null,
  open: false,
  parentPath: null,
  initialTemplate: null,
  newTemplate: false,
  setTemplatesEnabled: (templatesEnabled) =>
    set((state) => ({ templatesEnabled, open: templatesEnabled && state.open })),
  setOpenDaily: (openDaily) => set({ openDaily }),
  show: (parentPath, initialTemplate = null, newTemplate = false) =>
    set({ open: true, parentPath, initialTemplate, newTemplate }),
  close: () => set({ open: false, initialTemplate: null }),
}))
