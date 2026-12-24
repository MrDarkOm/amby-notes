/**
 * Host runtime implementation of `@amby/plugin-api`.
 *
 * Registered under the single specifier `"@amby/plugin-api"` in `shared-modules.ts`
 * for dynamically imported official plugins, and aliased directly in Vite/Vitest for
 * development and test execution.
 */

import * as React from "react"
import { emit as tauriEmit, listen as tauriListen } from "@tauri-apps/api/event"
import { Plugin as ProseMirrorPlugin, PluginKey as ProseMirrorPluginKey } from "@tiptap/pm/state"
import {
  Decoration as ProseMirrorDecoration,
  DecorationSet as ProseMirrorDecorationSet,
} from "@tiptap/pm/view"
import type { TFunction } from "i18next"
import { useTranslation } from "react-i18next"

import { AmbySelect } from "@/components/ui/amby-select"
import { IconButton } from "@/components/ui/icon-button"
import { MenuItem, MenuLabel, MenuSeparator, MenuSurface } from "@/components/ui/menu"
import {
  Badge,
  Card,
  Chip,
  EmptyState,
  Kbd,
  ListRow,
  Panel,
  Separator,
  Skeleton,
  Spinner,
} from "@/components/ui/primitives"
import { Checkbox, Textarea } from "@/components/ui/form-controls"
import { DialogLayer } from "@/components/ui/dialog-layer"
import { Button } from "@/components/ui/button"
import {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "@/components/ui/context-menu"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Fold } from "@/components/ui/fold"
import { Input } from "@/components/ui/input"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Switch } from "@/components/ui/switch"
import { useTheme } from "next-themes"

import { renderCardHtml, resolveVaultFilePath } from "@/components/workspace/common/card-markdown"
import { NotePickerModal } from "@/components/workspace/common/note-picker-modal"
import { ToolbarButton } from "@/components/workspace/common/toolbar-button"
import { formatShortcut } from "@/components/workspace/keyboard-shortcuts"
import { TreeIcon } from "@/components/workspace/tree/tree-icons"

import { loadWorkspaceConfig, saveWorkspaceConfigPatch } from "@/components/workspace/app-config"
import { DatabaseCell } from "@/components/workspace/database/database-cell"
import { useDatabaseStore } from "@/components/workspace/database/database-store"
import { IconPickerButton } from "@/components/workspace/database/icon-picker-button"
import { createCoverResolver } from "@/components/workspace/database/layouts/cover-resolver"
import { GalleryCover } from "@/components/workspace/database/layouts/gallery-cover"
import { resolveGalleryPreview } from "@/components/workspace/database/layouts/gallery-preview"
import { useCoverResolver } from "@/components/workspace/database/layouts/use-cover-resolver"
import { draftsFromProperty } from "@/components/workspace/database/option-model"
import { PropertyValue } from "@/components/workspace/database/property-value"
import { moveRowInOrder } from "@/components/workspace/database/row-order"
import { cardProperties } from "@/components/workspace/database/value-format"
import { applySettingsPatch, parseViewSettings } from "@/components/workspace/database/view-config"
import { HeadingHintsContext } from "@/components/workspace/editor/heading-hints-context"
import {
  NotePageAboveContext,
  NotePagesDossierContext,
} from "@/components/workspace/editor/note-pages-context"
import { IconValue } from "@/components/workspace/icon-value"
import { makeIconValue } from "@/components/workspace/icon-values"
import { NoticeLine } from "@/components/workspace/notices/notice-line"
import { PageFloatingBar } from "@/components/workspace/page-chrome/page-floating-bar"
import { PageHeaderBar } from "@/components/workspace/page-chrome/page-header-bar"
import {
  bottomBarMenuItem,
  contentWidthMenuItem,
} from "@/components/workspace/page-chrome/page-menu-items"
import { PanelHeader, PanelSearch } from "@/components/workspace/panels/panel-header"
import { PanelSectionHeading } from "@/components/workspace/panels/panel-section"
import { usePanelSectionsStore } from "@/components/workspace/panels/panel-sections-store"
import { Row as SettingsRow } from "@/components/workspace/settings/settings-common"
import { fileManagerPlace } from "@/components/workspace/show-in-file-manager"
import { assetUrlForAbsolutePath } from "@/components/workspace/tiptap/asset-resolver"
import { getMarkdownParser } from "@/components/workspace/tiptap/markdown-parser"
import { registerEditorSerialization } from "@/components/workspace/tiptap/editor-serialization-lifecycle"
import { missingHeadingNodes } from "@/components/workspace/tiptap/missing-headings"
import { useDocStore } from "@/components/workspace/use-doc-store"
import { useSettingsStore } from "@/components/workspace/use-settings-store"
import { useViewStateStore } from "@/components/workspace/use-view-state-store"
import { remapPath } from "@/components/workspace/workspace-mutations"
import { formatModified, toRelativeVaultPath } from "@/components/workspace/workspace-tree-utils"

import { adoptAsyncDisposer } from "@/lib/async-disposable"
import i18n from "@/lib/i18n"
import { isEnterKey } from "@/lib/keyboard"
import { logger as hostLogger } from "@/lib/logger"
import { MotionSpinner } from "@/lib/motion"
import { motionTransitions } from "@/lib/motion-config"
import {
  ShownError,
  operationErrorText,
  projectErrorText,
  reportOperationError,
} from "@/lib/operation-errors"
import {
  DatabaseOperationError,
  ProjectOperationError,
  addStoryLinks,
  addTextStatus,
  previewStoryRestore,
  restoreStoryFile,
  applyDatabaseValueBatch,
  completeWorkshop,
  createDatabaseProperty,
  createFolder,
  createStory,
  createTextPage,
  createWorkshopEntity,
  createWorkshopSection,
  deleteItem,
  ensurePlotLinks,
  exportTextFile,
  getDatabaseNoteContext,
  getDatabaseView,
  getDossierTemplate,
  getNoteProperties,
  importDatabaseAsset,
  initWorkshop,
  isTauri,
  listNoteReferences,
  listNotebooks,
  listProjects,
  listTextStats,
  moveTextPage,
  openVault,
  pickAssetFile,
  queryDatabase,
  readNote,
  refreshProjects,
  removeWorkshopSection,
  renameDatabase,
  reorderWorkshopSections,
  resolveDatabaseAssetPaths,
  resolveWorkshopFolder,
  searchNotes,
  updateDatabaseRelationValue,
  updateDatabaseViewConfig,
  updateDossierTemplate,
  updateTextLevels,
  updateWorkshop,
  workshopImport,
  writeNote,
} from "@/lib/storage"
import {
  displayBackground,
  parseSketch,
  serializeSketch,
  serializeSketchWithTemplate,
  sketchTemplateOf,
} from "@/lib/sketch-format"
import { EDITOR_CONTENT_WIDTH } from "@/lib/themes"
import { cn } from "@/lib/utils"
import { ARC_COLORS } from "@/themes/palettes"

import { PLUGIN_API_VERSION } from "@/lib/modules/package-manager/validator"
import type {
  HostEvent,
  PluginI18nTools,
  PluginLogger,
  PluginTranslationResult,
  UnlistenFn,
} from "../../../../packages/plugin-api/src/index"

export {
  PLUGIN_API_VERSION,
  // Errors & notices
  ShownError,
  ProjectOperationError,
  DatabaseOperationError,
  operationErrorText,
  projectErrorText,
  reportOperationError,
  // Storage facade
  isTauri,
  openVault,
  readNote,
  writeNote,
  createFolder,
  deleteItem,
  searchNotes,
  getNoteProperties,
  listNoteReferences,
  pickAssetFile,
  exportTextFile,
  getDatabaseNoteContext,
  getDatabaseView,
  queryDatabase,
  applyDatabaseValueBatch,
  updateDatabaseRelationValue,
  updateDatabaseViewConfig,
  createDatabaseProperty,
  renameDatabase,
  importDatabaseAsset,
  resolveDatabaseAssetPaths,
  listProjects,
  refreshProjects,
  initWorkshop,
  completeWorkshop,
  updateWorkshop,
  resolveWorkshopFolder,
  createStory,
  createWorkshopSection,
  removeWorkshopSection,
  reorderWorkshopSections,
  updateTextLevels,
  addTextStatus,
  previewStoryRestore,
  restoreStoryFile,
  addStoryLinks,
  ensurePlotLinks,
  createTextPage,
  moveTextPage,
  createWorkshopEntity,
  listTextStats,
  listNotebooks,
  getDossierTemplate,
  updateDossierTemplate,
  workshopImport,
  // Utilities, keyboard, motion, themes
  cn,
  isEnterKey,
  adoptAsyncDisposer,
  motionTransitions,
  EDITOR_CONTENT_WIDTH,
  ARC_COLORS,
  // ProseMirror runtime (shared host instances)
  ProseMirrorPlugin,
  ProseMirrorPluginKey,
  ProseMirrorDecoration,
  ProseMirrorDecorationSet,
  // UI kit
  IconButton,
  MenuSurface,
  MenuItem,
  MenuLabel,
  MenuSeparator,
  Badge,
  Chip,
  Kbd,
  Panel,
  Card,
  ListRow,
  EmptyState,
  Spinner,
  Skeleton,
  Separator,
  Textarea,
  Checkbox,
  DialogLayer,
  Button,
  Input,
  Switch,
  Fold,
  AmbySelect,
  Popover,
  PopoverTrigger,
  PopoverContent,
  ToolbarButton,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
  ContextMenu,
  ContextMenuTrigger,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuCheckboxItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubTrigger,
  ContextMenuSubContent,
  NoticeLine,
  MotionSpinner,
  // Workspace chrome, settings, icons, database UI
  PageHeaderBar,
  PageFloatingBar,
  PanelHeader,
  PanelSearch,
  PanelSectionHeading,
  SettingsRow,
  IconValue,
  IconPickerButton,
  DatabaseCell,
  PropertyValue,
  GalleryCover,
  contentWidthMenuItem,
  bottomBarMenuItem,
  makeIconValue,
  TreeIcon,
  NotePickerModal as NotePicker,
  renderCardHtml as renderNoteCardHtml,
  formatShortcut,
  toRelativeVaultPath,
  resolveVaultFilePath as resolveVaultPath,
  // The `.excalidraw` format; the app keeps the only implementation
  parseSketch,
  serializeSketch,
  serializeSketchWithTemplate,
  sketchTemplateOf,
  displayBackground as sketchDisplayBackground,
  fileManagerPlace,
  remapPath,
  formatModified,
  // Database helpers & covers
  createCoverResolver,
  useCoverResolver,
  resolveGalleryPreview,
  cardProperties,
  draftsFromProperty,
  moveRowInOrder,
  parseViewSettings,
  applySettingsPatch,
  // Editor contexts & helpers
  HeadingHintsContext,
  NotePageAboveContext,
  NotePagesDossierContext,
  assetUrlForAbsolutePath,
  getMarkdownParser,
  missingHeadingNodes,
  registerEditorSerialization,
  // Host workspace stores & config
  useDatabaseStore,
  useDocStore,
  useSettingsStore,
  useViewStateStore,
  usePanelSectionsStore,
  loadWorkspaceConfig,
  saveWorkspaceConfigPatch,
}

// ── i18n (plugin-scoped namespaces with host fallback) ─────────────────────────

export function useT(namespace: string): PluginTranslationResult {
  const { t: rawT, i18n: instance } = useTranslation([namespace, "translation"])
  const t = React.useMemo(() => {
    void rawT
    return instance.getFixedT(null, [namespace, "translation"])
  }, [rawT, instance, namespace])
  return {
    t,
    language: instance.language,
    i18n: { language: instance.language },
  }
}

export function getT(namespace: string): TFunction {
  return ((...args: Parameters<TFunction>) =>
    i18n.getFixedT(null, [namespace, "translation"])(...args)) as TFunction
}

export function createPluginI18n(namespace: string): PluginI18nTools {
  const t = getT(namespace)
  return {
    useT: () => useT(namespace),
    t,
    getLanguage: () => i18n.language,
  }
}

export function getLanguage(): string {
  return i18n.language
}

export function onLanguageChange(listener: (lang: string) => void): () => void {
  i18n.on("languageChanged", listener)
  return () => {
    i18n.off("languageChanged", listener)
  }
}

/** Whether the app is dark now; the component is drawn again when that changes. */
export function useIsDarkTheme(): boolean {
  const { resolvedTheme, theme } = useTheme()
  return resolvedTheme === "dark" || theme === "dark"
}

// ── Narrowed host logger & event bridge ────────────────────────────────────────

export const logger: PluginLogger = {
  debug: (event, data) => hostLogger.debug(event, data),
  info: (event, data) => hostLogger.info(event, data),
  warn: (event, data) => hostLogger.warn(event, data),
  error: (event, data) => hostLogger.error(event, data),
}

export function listenEvent<T = unknown>(
  event: string,
  handler: (event: HostEvent<T>) => void,
): Promise<UnlistenFn> {
  return tauriListen<T>(event, (ev) => handler({ event: ev.event, payload: ev.payload }))
}

export function emitEvent(event: string, payload?: unknown): Promise<void> {
  return tauriEmit(event, payload)
}

export { PluginAiError } from "@/lib/modules/host/plugin-ai"
export { PluginApiError } from "@/lib/modules/host/plugin-error"
export { PluginRoot } from "@/lib/modules/host/plugin-root"
export { usePluginPortalContainer } from "@/lib/modules/host/plugin-portals"
