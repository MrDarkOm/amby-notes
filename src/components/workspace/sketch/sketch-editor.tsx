"use client"

import { IconButton } from "@/components/ui/icon-button"
import * as React from "react"
import { formatShortcut } from "../keyboard-shortcuts"
import {
  Excalidraw,
  MainMenu,
  convertToExcalidrawElements,
  restoreElements,
  viewportCoordsToSceneCoords,
} from "@excalidraw/excalidraw"
import "@excalidraw/excalidraw/index.css"
import { useTheme } from "next-themes"
import { useTranslation } from "react-i18next"
import { SUPPORTED_LANGUAGES } from "@/lib/i18n"
import {
  ArrowUpRight,
  ChevronUp,
  Circle,
  Diamond,
  Eraser,
  FileText,
  Frame,
  Globe,
  Hand,
  Image as ImageIcon,
  Library,
  Lock,
  Maximize2,
  Minus,
  MousePointer2,
  Pencil,
  Redo2,
  Search,
  Settings2,
  Sparkles,
  Square,
  StickyNote,
  Type,
  Undo2,
  Unlock,
  ZoomIn,
  ZoomOut,
} from "lucide-react"
import { cn } from "@/lib/utils"
import {
  displayBackground,
  parseSketch,
  serializeSketch,
  serializeSketchWithTemplate,
  sketchTemplateOf,
} from "@/lib/sketch-format"
import { registerEditorSerialization } from "../tiptap/editor-serialization-lifecycle"
import { ToolbarButton } from "../common/toolbar-button"
import { NotePickerModal } from "../common/note-picker-modal"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { toRelativeVaultPath } from "../workspace-tree-utils"
import { EXCALIDRAW_DEFAULT_BG, SKETCH_UI_CARD_COLORS } from "@/themes"
import type { TreeItem } from "../tree/tree-types"
import { SketchErrorBoundary } from "./sketch-error-boundary"
import { SketchNoteEmbeddable } from "./sketch-note-embeddable"
import { SketchToolbar, type SketchShapeType } from "./sketch-objects-toolbar"

function getToolIcon(toolType: string, activeShape: SketchShapeType) {
  switch (toolType) {
    case "selection":
      return MousePointer2
    case "hand":
      return Hand
    case "rectangle":
      return Square
    case "diamond":
      return Diamond
    case "ellipse":
      return Circle
    case "arrow":
      return ArrowUpRight
    case "line":
      return Minus
    case "freedraw":
      return Pencil
    case "text":
      return Type
    case "image":
      return ImageIcon
    case "embeddable":
      return Globe
    case "frame":
      return Frame
    case "laser":
      return Sparkles
    case "eraser":
      return Eraser
    default:
      if (activeShape === "diamond") return Diamond
      if (activeShape === "ellipse") return Circle
      return Square
  }
}

export interface SketchEditorProps {
  value: string
  onChange: (json: string) => void
  onLocalEdit?: () => void
  vault?: string | null
  notePath?: string
  isLocked?: boolean
  onToggleLock?: () => void
  treeItems?: TreeItem[]
  onOpenNote?: (file: string) => void
}

interface ExcalidrawImperativeAPI {
  updateScene: (sceneData: {
    elements?: readonly Record<string, unknown>[]
    appState?: Record<string, unknown>
    commitToHistory?: boolean
  }) => void
  addFiles: (files: readonly unknown[]) => void
  getSceneElements: () => readonly Record<string, unknown>[]
  getAppState: () => Record<string, unknown>
  getFiles: () => Record<string, unknown>
  scrollToContent: (
    target?: unknown,
    opts?: {
      fitToViewport?: boolean
      viewportZoomFactor?: number
      animate?: boolean
      duration?: number
    },
  ) => void
  toggleSidebar: (opts: { name: string; tab?: string; force?: boolean }) => boolean
  setActiveTool: (tool: { type: string; [key: string]: unknown }) => void
  refresh: () => void
}

function computeElementsSignature(elements: readonly Record<string, unknown>[]): string {
  // Fast FNV-1a-style hash over element identity and version metadata so pan/zoom/hover frames
  // skip JSON serialization entirely even with thousands of elements on screen.
  let h1 = 2166136261
  let h2 = 2166136261
  for (let i = 0; i < elements.length; i++) {
    const el = elements[i]
    const id = typeof el.id === "string" ? el.id : ""
    const version = typeof el.version === "number" ? el.version : -1
    const nonce = typeof el.versionNonce === "number" ? el.versionNonce : -1
    const deleted = el.isDeleted ? 1 : 0
    for (let j = 0; j < id.length; j++) {
      h1 = Math.imul(h1 ^ id.charCodeAt(j), 16777619)
    }
    h1 = Math.imul(h1 ^ version, 16777619)
    h2 = Math.imul(h2 ^ nonce, 16777619)
    h2 = Math.imul(h2 ^ deleted, 16777619)
  }
  return `${elements.length}:${h1 >>> 0}:${h2 >>> 0}`
}

function computeSceneSignature(
  elements: readonly Record<string, unknown>[],
  appState: Record<string, unknown>,
  files: Record<string, unknown>,
): string {
  const bg = String(appState.viewBackgroundColor ?? "")
  const gridSize = String(appState.gridSize ?? "")
  const gridStep = String(appState.gridStep ?? "")
  const fileKeys = files ? Object.keys(files).length : 0
  return `${computeElementsSignature(elements)}|${bg}|${gridSize}|${gridStep}|${fileKeys}`
}

export function SketchEditor({
  value,
  onChange,
  onLocalEdit,
  vault,
  isLocked: propIsLocked,
  onToggleLock,
  treeItems,
  onOpenNote,
}: SketchEditorProps) {
  const { resolvedTheme, theme } = useTheme()
  const { t, i18n } = useTranslation()
  const containerRef = React.useRef<HTMLDivElement>(null)
  const excalidrawAPIRef = React.useRef<ExcalidrawImperativeAPI | null>(null)
  const targetEmbeddableIdRef = React.useRef<string | null>(null)
  const [isApiReady, setIsApiReady] = React.useState(false)
  const [retryKey, setRetryKey] = React.useState(0)

  const [internalLocked, setInternalLocked] = React.useState(false)
  const isLocked = propIsLocked !== undefined ? propIsLocked : internalLocked
  const handleToggleLock = onToggleLock ?? (() => setInternalLocked((prev) => !prev))

  const [canUndo, setCanUndo] = React.useState(false)
  const [canRedo, setCanRedo] = React.useState(false)
  const [isLibraryOpen, setIsLibraryOpen] = React.useState(false)
  const [isMenuOpen, setIsMenuOpen] = React.useState(false)

  const [activeShape, setActiveShape] = React.useState<SketchShapeType>("rectangle")
  const [currentToolType, setCurrentToolType] = React.useState<string>("selection")
  const [isToolsOpen, setIsToolsOpen] = React.useState(false)

  const ActiveToolIcon = getToolIcon(currentToolType, activeShape)

  const syncHistoryRafRef = React.useRef<number | null>(null)
  const syncHistoryState = React.useCallback(() => {
    if (syncHistoryRafRef.current !== null) return
    syncHistoryRafRef.current = requestAnimationFrame(() => {
      syncHistoryRafRef.current = null
      if (!containerRef.current) return
      const undoBtn = containerRef.current.querySelector<HTMLButtonElement>(
        '[data-testid="button-undo"]',
      )
      const redoBtn = containerRef.current.querySelector<HTMLButtonElement>(
        '[data-testid="button-redo"]',
      )
      const nextCanUndo = Boolean(undoBtn && !undoBtn.disabled)
      const nextCanRedo = Boolean(redoBtn && !redoBtn.disabled)
      setCanUndo((prev) => (prev === nextCanUndo ? prev : nextCanUndo))
      setCanRedo((prev) => (prev === nextCanRedo ? prev : nextCanRedo))
    })
  }, [])

  // Align with canonical serialization initially so mount events don't mark as dirty
  const [initialSketch] = React.useState(() => parseSketch(value))
  // The file's own top-level fields and stored background, merged back on every save.
  const sketchTemplateRef = React.useRef(
    sketchTemplateOf(initialSketch, EXCALIDRAW_DEFAULT_BG, value),
  )
  const [initialCanonicalJson] = React.useState(() =>
    sketchTemplateRef.current.obsidianEnvelope ? value : serializeSketch(initialSketch),
  )
  const lastInternalJsonRef = React.useRef(initialCanonicalJson)
  const isInitialMountRef = React.useRef(true)
  const isExternalSyncRef = React.useRef(false)
  const userInteractedRef = React.useRef(false)
  const isUserDirtyRef = React.useRef(false)
  const lastSceneSigRef = React.useRef<string | null>(null)
  const lastElementsRef = React.useRef<readonly Record<string, unknown>[] | null>(null)
  const lastFilesRef = React.useRef<Record<string, unknown> | null>(null)
  const lastBgRef = React.useRef<unknown>(undefined)
  const lastGridSizeRef = React.useRef<unknown>(undefined)
  const lastGridStepRef = React.useRef<unknown>(undefined)
  const pendingSceneRef = React.useRef<{
    elements: readonly Record<string, unknown>[]
    appState: Record<string, unknown>
    files: Record<string, unknown>
  } | null>(null)
  const persistTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  const persistMaxTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  const onChangeRef = React.useRef(onChange)
  onChangeRef.current = onChange
  const onLocalEditRef = React.useRef(onLocalEdit)
  onLocalEditRef.current = onLocalEdit

  const initialData = React.useMemo(() => {
    const parsed = retryKey === 0 ? initialSketch : parseSketch(value)
    if (retryKey !== 0) {
      sketchTemplateRef.current = sketchTemplateOf(parsed, EXCALIDRAW_DEFAULT_BG, value)
    }
    const { collaborators: _c, followedBy: _f, ...safeAppState } = parsed.appState
    return {
      elements: parsed.elements,
      appState: {
        ...safeAppState,
        theme: resolvedTheme === "dark" || theme === "dark" ? "dark" : "light",
        viewModeEnabled: Boolean(isLocked),
        viewBackgroundColor: displayBackground(
          safeAppState.viewBackgroundColor,
          EXCALIDRAW_DEFAULT_BG,
        ),
      },
      files: parsed.files,
      scrollToContent: parsed.elements.length > 0,
    }
    // Initial data is computed once per mount or retry; later edits flow through the editor, not this memo.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [retryKey])

  // Sync external changes (e.g. recovery restoration or reload) into Excalidraw
  React.useEffect(() => {
    const api = excalidrawAPIRef.current
    if (!api) return
    if (value === lastInternalJsonRef.current) return
    const parsed = parseSketch(value)
    const nextTemplate = sketchTemplateOf(parsed, EXCALIDRAW_DEFAULT_BG, value)
    const canonicalValue = nextTemplate.obsidianEnvelope ? value : serializeSketch(parsed)
    if (canonicalValue === lastInternalJsonRef.current) return

    isExternalSyncRef.current = true
    userInteractedRef.current = false
    isUserDirtyRef.current = false
    lastSceneSigRef.current = null
    lastElementsRef.current = null
    lastFilesRef.current = null
    lastInternalJsonRef.current = canonicalValue
    sketchTemplateRef.current = nextTemplate
    const { collaborators: _c, followedBy: _f, ...safeAppState } = parsed.appState
    api.updateScene({
      elements: parsed.elements,
      appState: safeAppState,
      commitToHistory: false,
    })
    if (parsed.files && Object.keys(parsed.files).length > 0) {
      api.addFiles(Object.values(parsed.files))
    }
    requestAnimationFrame(() => {
      api.refresh()
      if (parsed.elements.length > 0) {
        api.scrollToContent(undefined, { fitToViewport: true, animate: false })
      }
    })
    queueMicrotask(() => {
      isExternalSyncRef.current = false
    })
  }, [value, isApiReady])

  React.useEffect(() => {
    const api = excalidrawAPIRef.current
    if (!api) return
    api.updateScene({
      appState: { viewModeEnabled: Boolean(isLocked) },
      commitToHistory: false,
    })
  }, [isLocked, isApiReady])

  const clearPersistTimers = React.useCallback(() => {
    if (persistTimerRef.current) {
      clearTimeout(persistTimerRef.current)
      persistTimerRef.current = null
    }
    if (persistMaxTimerRef.current) {
      clearTimeout(persistMaxTimerRef.current)
      persistMaxTimerRef.current = null
    }
  }, [])

  const flushSketch = React.useCallback(() => {
    clearPersistTimers()
    if (!isUserDirtyRef.current) return
    const api = excalidrawAPIRef.current
    const pending = pendingSceneRef.current
    const elements = api ? api.getSceneElements() : pending?.elements
    const appState = api ? api.getAppState() : pending?.appState
    const files = api ? api.getFiles() : pending?.files
    if (!elements || !appState || !files) return
    pendingSceneRef.current = null
    const serialized = serializeSketchWithTemplate(
      {
        elements: elements as readonly Record<string, unknown>[],
        appState: appState as unknown as Record<string, unknown>,
        files: files as unknown as Record<string, unknown>,
      },
      sketchTemplateRef.current,
    )
    isUserDirtyRef.current = false
    if (serialized !== lastInternalJsonRef.current) {
      lastInternalJsonRef.current = serialized
      onChangeRef.current(serialized)
    }
  }, [clearPersistTimers])

  const scheduleSketchPublish = React.useCallback(
    (delayMs = 400) => {
      if (persistTimerRef.current) clearTimeout(persistTimerRef.current)
      persistTimerRef.current = setTimeout(() => {
        persistTimerRef.current = null
        flushSketch()
      }, delayMs)
      if (!persistMaxTimerRef.current) {
        persistMaxTimerRef.current = setTimeout(() => {
          persistMaxTimerRef.current = null
          flushSketch()
        }, 1500)
      }
    },
    [flushSketch],
  )

  React.useEffect(() => registerEditorSerialization({ flush: flushSketch }), [flushSketch])
  React.useEffect(() => () => flushSketch(), [flushSketch])

  type ExcalidrawProps = React.ComponentProps<typeof Excalidraw>

  const handleChange: NonNullable<ExcalidrawProps["onChange"]> = React.useCallback(
    (elements, appState, files) => {
      const elementsArr = elements as readonly Record<string, unknown>[]
      const appStateObj = appState as unknown as Record<string, unknown>
      const filesObj = files as unknown as Record<string, unknown>

      // Always keep lightweight toolbar/sidebar UI state in sync (cheap O(1) checks)
      const newIsLibraryOpen = Boolean(appState.openSidebar?.name === "default")
      setIsLibraryOpen((prev) => (prev === newIsLibraryOpen ? prev : newIsLibraryOpen))

      const newIsMenuOpen = appState.openMenu === "canvas"
      setIsMenuOpen((prev) => (prev === newIsMenuOpen ? prev : newIsMenuOpen))

      const activeTool = (appState.activeTool as { type?: string })?.type
      if (activeTool) {
        setCurrentToolType((prev) => (prev === activeTool ? prev : activeTool))
        if (activeTool === "rectangle" || activeTool === "diamond" || activeTool === "ellipse") {
          setActiveShape((prev) => (prev === activeTool ? prev : (activeTool as SketchShapeType)))
        }
      }

      // O(1) fast-path: during pan, zoom, hover, or cursor movement, elements/files references
      // and persisted appState fields are identical — bail out immediately without hashing or JSON.stringify.
      if (
        !isInitialMountRef.current &&
        elementsArr === lastElementsRef.current &&
        filesObj === lastFilesRef.current &&
        appStateObj.viewBackgroundColor === lastBgRef.current &&
        appStateObj.gridSize === lastGridSizeRef.current &&
        appStateObj.gridStep === lastGridStepRef.current
      ) {
        return
      }

      lastElementsRef.current = elementsArr
      lastFilesRef.current = filesObj
      lastBgRef.current = appStateObj.viewBackgroundColor
      lastGridSizeRef.current = appStateObj.gridSize
      lastGridStepRef.current = appStateObj.gridStep

      const sig = computeSceneSignature(elementsArr, appStateObj, filesObj)

      if (isInitialMountRef.current) {
        isInitialMountRef.current = false
        lastSceneSigRef.current = sig
        return
      }

      if (isExternalSyncRef.current) {
        lastSceneSigRef.current = sig
        return
      }

      if (!userInteractedRef.current) {
        lastSceneSigRef.current = sig
        return
      }

      if (sig === lastSceneSigRef.current) {
        return
      }

      lastSceneSigRef.current = sig
      pendingSceneRef.current = {
        elements: elementsArr,
        appState: appStateObj,
        files: filesObj,
      }
      isUserDirtyRef.current = true
      onLocalEditRef.current?.()
      scheduleSketchPublish(400)
      syncHistoryState()
    },
    [scheduleSketchPublish, syncHistoryState],
  )

  const isDark = resolvedTheme === "dark" || theme === "dark"
  const langCode =
    SUPPORTED_LANGUAGES.find(({ code }) => code === i18n.language)?.sketchCode ?? "en"

  const uiOptions: ExcalidrawProps["UIOptions"] = React.useMemo(
    () => ({
      canvasActions: {
        loadScene: false,
        saveToActiveFile: false,
        export: { saveFileToDisk: true },
        saveAsImage: true,
        theme: false,
      },
    }),
    [],
  )

  const handleReset = React.useCallback(() => {
    setRetryKey((k) => k + 1)
  }, [])

  const handleUndo = React.useCallback(() => {
    const btn = containerRef.current?.querySelector<HTMLButtonElement>(
      '[data-testid="button-undo"]',
    )
    btn?.click()
    syncHistoryState()
  }, [syncHistoryState])

  const handleRedo = React.useCallback(() => {
    const btn = containerRef.current?.querySelector<HTMLButtonElement>(
      '[data-testid="button-redo"]',
    )
    btn?.click()
    syncHistoryState()
  }, [syncHistoryState])

  const handleZoomIn = React.useCallback(() => {
    const btn = containerRef.current?.querySelector<HTMLButtonElement>(".zoom-in-button")
    if (btn) {
      btn.click()
    } else if (excalidrawAPIRef.current) {
      const appState = excalidrawAPIRef.current.getAppState()
      const currentZoom = Number((appState.zoom as { value?: number })?.value ?? 1)
      const nextZoom = Math.min(currentZoom + 0.1, 5)
      excalidrawAPIRef.current.updateScene({ appState: { zoom: { value: nextZoom } } })
    }
  }, [])

  const handleZoomOut = React.useCallback(() => {
    const btn = containerRef.current?.querySelector<HTMLButtonElement>(".zoom-out-button")
    if (btn) {
      btn.click()
    } else if (excalidrawAPIRef.current) {
      const appState = excalidrawAPIRef.current.getAppState()
      const currentZoom = Number((appState.zoom as { value?: number })?.value ?? 1)
      const nextZoom = Math.max(currentZoom - 0.1, 0.1)
      excalidrawAPIRef.current.updateScene({ appState: { zoom: { value: nextZoom } } })
    }
  }, [])

  const handleFitView = React.useCallback(() => {
    excalidrawAPIRef.current?.scrollToContent(undefined, { fitToViewport: true, animate: true })
  }, [])

  const handleToggleLibrary = React.useCallback(() => {
    const api = excalidrawAPIRef.current
    if (!api) return
    if (isLibraryOpen) {
      api.toggleSidebar({ name: "default", force: false })
    } else {
      if (isMenuOpen) {
        api.updateScene({ appState: { openMenu: null } })
      }
      api.toggleSidebar({ name: "default", tab: "library" })
    }
  }, [isLibraryOpen, isMenuOpen])

  const handleToggleSettings = React.useCallback(() => {
    const api = excalidrawAPIRef.current
    if (isMenuOpen) {
      api?.updateScene({ appState: { openMenu: null } })
    } else {
      if (isLibraryOpen) {
        api?.toggleSidebar({ name: "default", force: false })
      }
      const trigger = containerRef.current?.querySelector<HTMLButtonElement>(".main-menu-trigger")
      trigger?.click()
    }
  }, [isLibraryOpen, isMenuOpen])

  const [notePickerOpen, setNotePickerOpen] = React.useState(false)

  const handleAddTextCard = React.useCallback(() => {
    const api = excalidrawAPIRef.current
    if (!api) return
    const appState = api.getAppState()
    const rect = containerRef.current?.getBoundingClientRect()
    const clientX = rect ? rect.left + rect.width / 2 : window.innerWidth / 2
    const clientY = rect ? rect.top + rect.height / 2 : window.innerHeight / 2

    const sceneCoords = viewportCoordsToSceneCoords(
      { clientX, clientY },
      {
        zoom: appState.zoom as never,
        offsetLeft: Number(appState.offsetLeft ?? 0),
        offsetTop: Number(appState.offsetTop ?? 0),
        scrollX: Number(appState.scrollX ?? 0),
        scrollY: Number(appState.scrollY ?? 0),
      },
    )

    const width = 240
    const height = 140
    const x = Math.round(sceneCoords.x - width / 2)
    const y = Math.round(sceneCoords.y - height / 2)
    const cardColors = isDark ? SKETCH_UI_CARD_COLORS.dark : SKETCH_UI_CARD_COLORS.light

    const newElements = convertToExcalidrawElements([
      {
        type: "rectangle",
        x,
        y,
        width,
        height,
        strokeColor: cardColors.textCardStroke,
        backgroundColor: cardColors.textCardBackground,
        fillStyle: "solid",
        strokeWidth: 1,
        roughness: 1,
        roundness: { type: 3 },
        label: {
          text: t("canvas.textPlaceholder") || "Текст...",
          fontSize: 16,
          textAlign: "center",
          verticalAlign: "middle",
        },
      },
    ])

    const currentElements = api.getSceneElements()
    const rectElement = newElements[0]
    api.updateScene({
      elements: [...currentElements, ...newElements],
      appState: {
        selectedElementIds: rectElement ? { [rectElement.id]: true } : {},
      },
      commitToHistory: true,
    })
    userInteractedRef.current = true
    isUserDirtyRef.current = true
    onLocalEditRef.current?.()
    flushSketch()
  }, [flushSketch, isDark, t])

  const handleSelectTool = React.useCallback((tool: string) => {
    setCurrentToolType(tool)
    excalidrawAPIRef.current?.setActiveTool({ type: tool as never })
  }, [])

  const handleSelectShape = React.useCallback((shape: SketchShapeType) => {
    setActiveShape(shape)
    setCurrentToolType(shape)
    excalidrawAPIRef.current?.setActiveTool({ type: shape })
  }, [])

  const handleAddNoteCard = React.useCallback(() => {
    setNotePickerOpen(true)
  }, [])

  const handleSelectNote = React.useCallback(
    (selectedPath: string) => {
      const api = excalidrawAPIRef.current
      if (!api) return
      const relPath = toRelativeVaultPath(selectedPath, vault ?? undefined)
      const newLink = `amby://note/${encodeURIComponent(relPath)}`

      // If updating an existing embeddable via "Browse" button
      if (targetEmbeddableIdRef.current) {
        const targetId = targetEmbeddableIdRef.current
        targetEmbeddableIdRef.current = null
        const currentElements = api.getSceneElements()
        const updatedElements = currentElements.map((el) => {
          if (String(el.id) === targetId && el.type === "embeddable") {
            return {
              ...el,
              link: newLink,
              version: Number(el.version ?? 0) + 1,
              versionNonce: Math.floor(Math.random() * 1000000),
            }
          }
          return el
        })
        api.updateScene({
          elements: updatedElements,
          commitToHistory: true,
        })
        userInteractedRef.current = true
        isUserDirtyRef.current = true
        onLocalEditRef.current?.()
        flushSketch()
        return
      }

      const appState = api.getAppState()
      const rect = containerRef.current?.getBoundingClientRect()
      const clientX = rect ? rect.left + rect.width / 2 : window.innerWidth / 2
      const clientY = rect ? rect.top + rect.height / 2 : window.innerHeight / 2

      const sceneCoords = viewportCoordsToSceneCoords(
        { clientX, clientY },
        {
          zoom: appState.zoom as never,
          offsetLeft: Number(appState.offsetLeft ?? 0),
          offsetTop: Number(appState.offsetTop ?? 0),
          scrollX: Number(appState.scrollX ?? 0),
          scrollY: Number(appState.scrollY ?? 0),
        },
      )

      const width = 320
      const height = 200
      const x = Math.round(sceneCoords.x - width / 2)
      const y = Math.round(sceneCoords.y - height / 2)
      const cardColors = isDark ? SKETCH_UI_CARD_COLORS.dark : SKETCH_UI_CARD_COLORS.light

      const [embedElement] = restoreElements(
        [
          {
            type: "embeddable",
            x,
            y,
            width,
            height,
            link: newLink,
            roundness: { type: 3 },
            strokeColor: cardColors.noteCardStroke,
            backgroundColor: cardColors.noteCardBackground,
            fillStyle: "solid",
            strokeWidth: 1,
            roughness: 0,
          } as unknown as NonNullable<Parameters<typeof restoreElements>[0]>[number],
        ],
        null,
      )

      const currentElements = api.getSceneElements()
      api.updateScene({
        elements: [...currentElements, embedElement],
        appState: {
          selectedElementIds: embedElement ? { [embedElement.id]: true } : {},
        },
        commitToHistory: true,
      })
      userInteractedRef.current = true
      isUserDirtyRef.current = true
      onLocalEditRef.current?.()
      flushSketch()
    },
    [flushSketch, isDark, vault],
  )

  const validateEmbeddable = React.useCallback(
    (link: string) =>
      Boolean(link && (link.startsWith("amby://note/") || link.startsWith("note:"))),
    [],
  )

  const renderEmbeddable: NonNullable<ExcalidrawProps["renderEmbeddable"]> = React.useCallback(
    (element) => {
      if (element.link?.startsWith("amby://note/")) {
        const rawPath = element.link.slice("amby://note/".length)
        const notePath = decodeURIComponent(rawPath)
        return <SketchNoteEmbeddable notePath={notePath} vault={vault} onOpenNote={onOpenNote} />
      }
      return null
    },
    [vault, onOpenNote],
  )

  const handleLinkOpen: NonNullable<ExcalidrawProps["onLinkOpen"]> = React.useCallback(
    (element, event) => {
      if (element.link?.startsWith("amby://note/")) {
        event.preventDefault()
        const rawPath = element.link.slice("amby://note/".length)
        const notePath = decodeURIComponent(rawPath)
        onOpenNote?.(notePath)
      }
    },
    [onOpenNote],
  )

  const handleNotePickerOpenChange = React.useCallback((open: boolean) => {
    setNotePickerOpen(open)
    if (!open) {
      targetEmbeddableIdRef.current = null
    }
  }, [])

  // Observe Excalidraw's hyperlink container to format note paths and add the "Browse" button
  React.useEffect(() => {
    const container = containerRef.current
    if (!container) return

    const enhanceHyperlinkContainer = () => {
      const popups = container.querySelectorAll<HTMLElement>(".excalidraw-hyperlinkContainer")
      for (const popup of popups) {
        const linkEl = popup.querySelector<HTMLAnchorElement>(".excalidraw-hyperlinkContainer-link")
        if (!linkEl) continue

        const href = linkEl.getAttribute("href") || linkEl.textContent || ""
        const isAmbyNote =
          href.includes("amby://note/") || (linkEl.textContent?.includes("amby://note/") ?? false)
        if (!isAmbyNote) continue

        popup.setAttribute("data-amby-note", "true")

        const match =
          href.match(/amby:\/\/note\/([^"'\s]+)/) ||
          (linkEl.textContent?.match(/amby:\/\/note\/([^"'\s]+)/) ?? null)
        if (match) {
          try {
            const decoded = decodeURIComponent(match[1])
            const readable = decoded.replace(/\//g, " / ")
            if (linkEl.textContent !== readable) {
              linkEl.textContent = readable
              linkEl.title = decoded
            }
          } catch {
            // ignore malformed URI
          }
        }

        const buttonsContainer = popup.querySelector<HTMLElement>(
          ".excalidraw-hyperlinkContainer__buttons",
        )
        if (buttonsContainer) {
          let browseBtn =
            buttonsContainer.querySelector<HTMLButtonElement>(".amby-sketch-browse-btn")
          if (!browseBtn) {
            browseBtn = document.createElement("button")
            browseBtn.className = "amby-sketch-browse-btn"
            browseBtn.type = "button"
            browseBtn.textContent = t("sketch.browse")
            browseBtn.title = t("sketch.browse")
            browseBtn.onclick = (e) => {
              e.preventDefault()
              e.stopPropagation()
              const api = excalidrawAPIRef.current
              if (api) {
                const appState = api.getAppState()
                const selectedElementIds = (appState.selectedElementIds ?? {}) as Record<
                  string,
                  boolean
                >
                const selectedIds = Object.keys(selectedElementIds).filter(
                  (id) => selectedElementIds[id],
                )
                const elements = api.getSceneElements()
                const targetEl =
                  elements.find(
                    (el) => selectedIds.includes(String(el.id)) && el.type === "embeddable",
                  ) ??
                  elements.find(
                    (el) =>
                      el.type === "embeddable" &&
                      typeof el.link === "string" &&
                      match &&
                      el.link.includes(match[1]),
                  )
                if (targetEl) {
                  targetEmbeddableIdRef.current = String(targetEl.id)
                }
              }
              setNotePickerOpen(true)
            }
            buttonsContainer.appendChild(browseBtn)
          } else if (browseBtn.textContent !== t("sketch.browse")) {
            browseBtn.textContent = t("sketch.browse")
            browseBtn.title = t("sketch.browse")
          }
        }
      }
    }

    let hyperlinkRaf: number | null = null
    const scheduleEnhance = () => {
      if (hyperlinkRaf !== null) return
      hyperlinkRaf = requestAnimationFrame(() => {
        hyperlinkRaf = null
        enhanceHyperlinkContainer()
      })
    }

    const observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.target instanceof HTMLElement && m.target.closest(".excalidraw-hyperlinkContainer")) {
          scheduleEnhance()
          return
        }
        for (const node of m.addedNodes) {
          if (
            node instanceof HTMLElement &&
            (node.classList.contains("excalidraw-hyperlinkContainer") ||
              node.querySelector(".excalidraw-hyperlinkContainer"))
          ) {
            scheduleEnhance()
            return
          }
        }
      }
    })

    observer.observe(container, { childList: true, subtree: true })
    enhanceHyperlinkContainer()

    return () => {
      observer.disconnect()
      if (hyperlinkRaf !== null) cancelAnimationFrame(hyperlinkRaf)
    }
  }, [t])

  const [containerWidth, setContainerWidth] = React.useState<number>(1000)

  React.useEffect(() => {
    if (!containerRef.current) return
    let refreshFrame: number | null = null
    let lastWidth = 0
    let lastHeight = 0
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const width = Math.round(entry.contentRect.width)
        const height = Math.round(entry.contentRect.height)
        if (width === lastWidth && height === lastHeight) continue
        lastWidth = width
        lastHeight = height
        if (width > 0 && height > 0) {
          setContainerWidth((prev) => (Math.abs(prev - width) > 2 ? width : prev))
          if (refreshFrame === null) {
            refreshFrame = requestAnimationFrame(() => {
              refreshFrame = null
              if (lastWidth > 0 && lastHeight > 0) excalidrawAPIRef.current?.refresh()
            })
          }
        }
      }
    })
    ro.observe(containerRef.current)
    return () => {
      ro.disconnect()
      if (refreshFrame !== null) cancelAnimationFrame(refreshFrame)
    }
  }, [])

  // macOS WKWebView trackpad pinch-zoom optimization:
  // Excalidraw's built-in `onGestureChange` (Safari/WebKit) omits `shouldCacheIgnoreZoom: true`,
  // causing it to invalidate and re-rasterize every Rough.js element on every 60-120Hz pinch frame.
  // Intercepting `gesture*` on the container lets us keep element bitmaps cached during the pinch
  // and re-rasterize crisply once the gesture settles.
  React.useEffect(() => {
    const container = containerRef.current
    if (!container) return

    interface WebKitGestureEvent extends UIEvent {
      scale: number
      clientX: number
      clientY: number
    }

    let initialZoom: number | null = null
    let pendingScale = 1
    let pendingX = 0
    let pendingY = 0
    let gestureRaf: number | null = null
    let settleTimer: ReturnType<typeof setTimeout> | null = null

    const clearSettle = () => {
      if (settleTimer) {
        clearTimeout(settleTimer)
        settleTimer = null
      }
    }

    const scheduleSettle = () => {
      clearSettle()
      settleTimer = setTimeout(() => {
        settleTimer = null
        excalidrawAPIRef.current?.updateScene({
          appState: { shouldCacheIgnoreZoom: false },
          commitToHistory: false,
        })
      }, 150)
    }

    const applyGestureZoom = () => {
      gestureRaf = null
      const api = excalidrawAPIRef.current
      if (!api || initialZoom === null) return
      const appState = api.getAppState()
      const currentZoom = Number((appState.zoom as { value?: number })?.value ?? 1)
      const nextZoom = Math.min(30, Math.max(0.1, initialZoom * pendingScale))
      const offsetLeft = Number(appState.offsetLeft ?? 0)
      const offsetTop = Number(appState.offsetTop ?? 0)
      const scrollX = Number(appState.scrollX ?? 0)
      const scrollY = Number(appState.scrollY ?? 0)
      const appLayerX = pendingX - offsetLeft
      const appLayerY = pendingY - offsetTop
      const baseScrollX = scrollX + (appLayerX - appLayerX / currentZoom)
      const baseScrollY = scrollY + (appLayerY - appLayerY / currentZoom)
      const nextScrollX = baseScrollX - (appLayerX - appLayerX / nextZoom)
      const nextScrollY = baseScrollY - (appLayerY - appLayerY / nextZoom)

      api.updateScene({
        appState: {
          zoom: { value: nextZoom },
          scrollX: nextScrollX,
          scrollY: nextScrollY,
          shouldCacheIgnoreZoom: true,
        },
        commitToHistory: false,
      })
      scheduleSettle()
    }

    const onGestureStart = (rawEvent: Event) => {
      const api = excalidrawAPIRef.current
      if (!api) return
      const e = rawEvent as WebKitGestureEvent
      e.preventDefault()
      e.stopPropagation()
      clearSettle()
      const appState = api.getAppState()
      initialZoom = Number((appState.zoom as { value?: number })?.value ?? 1)
      pendingScale = e.scale || 1
      pendingX = e.clientX
      pendingY = e.clientY
    }

    const onGestureChange = (rawEvent: Event) => {
      if (initialZoom === null) return
      const e = rawEvent as WebKitGestureEvent
      e.preventDefault()
      e.stopPropagation()
      pendingScale = e.scale || 1
      pendingX = e.clientX
      pendingY = e.clientY
      if (gestureRaf === null) {
        gestureRaf = requestAnimationFrame(applyGestureZoom)
      }
    }

    const onGestureEnd = (rawEvent: Event) => {
      if (initialZoom === null) return
      const e = rawEvent as WebKitGestureEvent
      e.preventDefault()
      e.stopPropagation()
      initialZoom = null
      scheduleSettle()
    }

    container.addEventListener("gesturestart", onGestureStart, { passive: false })
    container.addEventListener("gesturechange", onGestureChange, { passive: false })
    container.addEventListener("gestureend", onGestureEnd, { passive: false })

    return () => {
      container.removeEventListener("gesturestart", onGestureStart)
      container.removeEventListener("gesturechange", onGestureChange)
      container.removeEventListener("gestureend", onGestureEnd)
      if (gestureRaf !== null) cancelAnimationFrame(gestureRaf)
      clearSettle()
    }
  }, [])

  const isNarrow = containerWidth < 720

  const handleExcalidrawAPI = React.useCallback(
    (api: unknown) => {
      const imperativeApi = api as ExcalidrawImperativeAPI
      if (excalidrawAPIRef.current === imperativeApi) return
      excalidrawAPIRef.current = imperativeApi
      setIsApiReady(true)
      syncHistoryState()
      requestAnimationFrame(() => {
        imperativeApi.refresh()
        const elements = imperativeApi.getSceneElements()
        if (elements && elements.length > 0) {
          imperativeApi.scrollToContent(undefined, { fitToViewport: true, animate: false })
        }
      })
    },
    [syncHistoryState],
  )

  const isMac = typeof navigator !== "undefined" && /Mac/i.test(navigator.platform)

  return (
    <div
      ref={containerRef}
      className="amby-sketch-editor relative h-full w-full overflow-hidden bg-editor-bg"
      style={{ width: "100%", height: "100%", position: "relative" }}
      onPointerDown={() => {
        userInteractedRef.current = true
      }}
      onKeyDown={() => {
        userInteractedRef.current = true
      }}
    >
      <SketchErrorBoundary key={retryKey} onReset={handleReset}>
        <Excalidraw
          excalidrawAPI={handleExcalidrawAPI}
          initialData={initialData as ExcalidrawProps["initialData"]}
          onChange={handleChange}
          theme={isDark ? "dark" : "light"}
          langCode={langCode}
          UIOptions={uiOptions}
          autoFocus={false}
          viewModeEnabled={Boolean(isLocked)}
          validateEmbeddable={validateEmbeddable}
          renderEmbeddable={renderEmbeddable}
          onLinkOpen={handleLinkOpen}
        >
          <MainMenu>
            <MainMenu.Item
              icon={<StickyNote className="size-4" />}
              data-testid="add-text-card-button"
              aria-label={t("sketch.textCard")}
              onSelect={handleAddTextCard}
            >
              {t("sketch.textCard")}
            </MainMenu.Item>
            <MainMenu.Item
              icon={<FileText className="size-4" />}
              data-testid="add-note-card-button"
              aria-label={t("sketch.noteCard")}
              onSelect={handleAddNoteCard}
            >
              {t("sketch.noteCard")}
            </MainMenu.Item>
            <MainMenu.Separator />
            <MainMenu.DefaultItems.SaveAsImage />
            <MainMenu.DefaultItems.Export />
            <MainMenu.Item
              icon={<Search className="size-4" />}
              shortcut={isMac ? "Cmd+F" : "Ctrl+F"}
              data-testid="search-menu-button"
              aria-label={t("sketch.findOnCanvas")}
              onSelect={() => {
                excalidrawAPIRef.current?.toggleSidebar({ name: "default", tab: "search" })
              }}
            >
              {t("sketch.findOnCanvas")}
            </MainMenu.Item>
            <MainMenu.DefaultItems.ClearCanvas />
            <MainMenu.Separator />
            <MainMenu.DefaultItems.ChangeCanvasBackground />
            <MainMenu.Separator />
            <MainMenu.Group title={t("sketch.excalidrawLinks")}>
              <MainMenu.DefaultItems.Socials />
            </MainMenu.Group>
          </MainMenu>
        </Excalidraw>
      </SketchErrorBoundary>

      {/* Unified Toolbar Controls (Selection, Hand, Объект flyout, Стикер, Прикрепить заметку, Drawing tools, More tools) */}
      {!isLocked && (
        <div className="absolute bottom-2 left-4 z-10 select-none">
          {isNarrow ? (
            <Popover open={isToolsOpen} onOpenChange={setIsToolsOpen}>
              <PopoverTrigger asChild>
                <IconButton
                  size="icon"
                  type="button"
                  label={t("sketch.tools")}
                  data-testid="sketch-collapsed-tools-trigger"
                  className={cn(
                    "gap-1.5 rounded-xl border border-line/80 bg-surface-raised/95 px-2.5 text-fg shadow-2 select-none",
                    isToolsOpen && "bg-surface-hover text-fg font-medium",
                    "w-auto",
                  )}
                >
                  <ActiveToolIcon className="size-3.5" />
                  <ChevronUp className="size-3 text-fg-muted" />
                </IconButton>
              </PopoverTrigger>
              <PopoverContent
                side="top"
                align="start"
                sideOffset={8}
                className="w-auto border-0 bg-transparent p-0 shadow-none"
              >
                <SketchToolbar
                  activeTool={currentToolType}
                  activeShape={activeShape}
                  onSelectTool={(tool) => {
                    handleSelectTool(tool)
                    setIsToolsOpen(false)
                  }}
                  onSelectShape={handleSelectShape}
                  onAddTextCard={() => {
                    handleAddTextCard()
                    setIsToolsOpen(false)
                  }}
                  onAddNoteCard={() => {
                    handleAddNoteCard()
                    setIsToolsOpen(false)
                  }}
                  className="rounded-xl border border-line/80 bg-surface-raised/95 p-1 shadow-3 backdrop-blur-md"
                />
              </PopoverContent>
            </Popover>
          ) : (
            <SketchToolbar
              activeTool={currentToolType}
              activeShape={activeShape}
              onSelectTool={handleSelectTool}
              onSelectShape={handleSelectShape}
              onAddTextCard={handleAddTextCard}
              onAddNoteCard={handleAddNoteCard}
              className="rounded-xl border border-line/80 bg-surface-raised/95 p-1 shadow-2"
            />
          )}
        </div>
      )}

      {/* Floating Library Button (Size & position matching Canvas Minimap) */}
      {!isLibraryOpen && !isMenuOpen && (
        <div className="absolute bottom-14 right-4 z-10 select-none">
          <IconButton
            size="icon-sm"
            type="button"
            label={t("sketch.showLibrary")}
            onClick={handleToggleLibrary}
            className="rounded-xl border border-line/80 bg-surface-raised/95 text-fg shadow-2"
          >
            <Library className="size-4" />
          </IconButton>
        </div>
      )}

      {/* Area Controls (Identical to Canvas Toolbar) */}
      <div className="absolute bottom-3 right-3 z-10 flex items-center select-none">
        <div className="flex items-center gap-0.5 rounded-xl border border-line/80 bg-surface-raised/95 p-1 shadow-2">
          <ToolbarButton title={t("canvas.zoomOut")} onClick={handleZoomOut}>
            <ZoomOut className="size-3.5" />
          </ToolbarButton>
          <ToolbarButton title={t("canvas.zoomIn")} onClick={handleZoomIn}>
            <ZoomIn className="size-3.5" />
          </ToolbarButton>

          <div className="mx-0.5 h-3.5 w-px bg-line/80" />

          <ToolbarButton title={t("canvas.fitView")} onClick={handleFitView}>
            <Maximize2 className="size-3.5" />
          </ToolbarButton>

          {!isLocked && (
            <>
              <div className="mx-0.5 h-3.5 w-px bg-line/80" />
              <ToolbarButton
                title={`${t("canvas.undo")} (${formatShortcut("Mod+Z")})`}
                disabled={!canUndo}
                onClick={handleUndo}
              >
                <Undo2 className="size-3.5" />
              </ToolbarButton>
              <ToolbarButton
                title={`${t("canvas.redo")} (${formatShortcut("Mod+Shift+Z")})`}
                disabled={!canRedo}
                onClick={handleRedo}
              >
                <Redo2 className="size-3.5" />
              </ToolbarButton>
            </>
          )}

          <div className="mx-0.5 h-3.5 w-px bg-line/80" />

          <ToolbarButton
            title={isLocked ? t("docEditor.editMode") : t("docEditor.viewMode")}
            active={isLocked}
            onClick={handleToggleLock}
          >
            {isLocked ? <Lock className="size-3.5" /> : <Unlock className="size-3.5" />}
          </ToolbarButton>

          <ToolbarButton
            title={t("canvas.settings")}
            active={isMenuOpen}
            data-prevent-outside-click={true}
            onClick={handleToggleSettings}
          >
            <Settings2 className="size-3.5" />
          </ToolbarButton>
        </div>
      </div>

      {/* Vault Note Picker Modal */}
      <NotePickerModal
        open={notePickerOpen}
        onOpenChange={handleNotePickerOpenChange}
        treeItems={treeItems ?? []}
        vault={vault}
        onSelectNote={handleSelectNote}
      />
    </div>
  )
}
