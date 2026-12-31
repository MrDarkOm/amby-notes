"use client"

import * as React from "react"
import { Compartment, EditorState, Text } from "@codemirror/state"
import {
  Decoration,
  type DecorationSet,
  EditorView,
  MatchDecorator,
  ViewPlugin,
  type ViewUpdate,
  drawSelection,
  keymap,
  placeholder as cmPlaceholder,
} from "@codemirror/view"
import {
  defaultKeymap,
  history,
  historyField,
  historyKeymap,
  indentLess,
  insertTab,
  isolateHistory,
  redo,
  undo,
} from "@codemirror/commands"
import { search, searchKeymap } from "@codemirror/search"
import { endCompositionOnBlur } from "@/lib/composition"
import i18n from "@/lib/i18n"
import { CODE_EDITOR_THEME } from "@/lib/themes"
import { HighlightStyle, indentUnit, syntaxHighlighting } from "@codemirror/language"
import { tags } from "@lezer/highlight"

import { INLINE_TOKEN_RE, getWikiLinkParts, type EditorHandle } from "./tiptap/constants"
import { normalizeMarkdownSelection, type MarkdownSelection } from "./tiptap/markdown-selection"
import { registerEditorSerialization } from "./tiptap/editor-serialization-lifecycle"
import { docToNormalizedMarkdown } from "./tiptap/markdown-serializer"
import { getMarkdownParser } from "./tiptap/markdown-parser"
import { missingHeadingNodes } from "./tiptap/missing-headings"
import { useEditorExtensions } from "@/lib/modules/host"
import { editorTargets } from "@/lib/modules/host/editor-targets"
import { captureSourceTarget, sourceTargetTracking } from "./source-insert-target"
import { notifyOutlineChanged, registerOutlineSource } from "./outline/outline-registry"
import { markdownHeadings } from "./outline/markdown-headings"
import { revealSourceLine, sourceFolding } from "./source-folding"
import type { EditorViewSession } from "./editor/editor-view-session"

interface SourceEditorProps {
  value: string
  onChange: (value: string) => void
  onTagClick?: (tag: string) => void
  onWikiLinkClick?: (target: string, options?: { newTab?: boolean }) => void
  editorRef?: React.RefObject<EditorHandle>
  placeholder?: string
  selection?: MarkdownSelection | null
  onSelectionChange?: (selection: MarkdownSelection) => void
  editable?: boolean
  onLocalEdit?: () => void
  viewSession?: EditorViewSession
  noteId?: string
}

// Theme-aware source editor. The values intentionally come from the shared
// CSS palette so Source mode follows the same light/dark theme and accent as
// the rest of the application.
const theme = EditorView.theme(
  {
    "&": {
      color: "var(--color-editor-fg)",
      backgroundColor: "transparent",
      fontSize: "0.875rem",
    },
    ".cm-content": {
      fontFamily: "var(--font-mono)",
      lineHeight: "1.7",
      padding: "0.5rem 0 5rem",
      caretColor: "var(--color-editor-caret)",
    },
    "&.cm-focused": { outline: "none" },
    ".cm-cursor, .cm-dropCursor": {
      borderLeftColor: "var(--color-editor-caret)",
      borderLeftWidth: "2px",
    },
    "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection": {
      backgroundColor: CODE_EDITOR_THEME.selectionBackground,
    },
    ".cm-line": { padding: "0" },
    // The fold arrows stand in the margin, so the text stays where it was without them.
    ".cm-gutters": { backgroundColor: "transparent", border: "none", width: "1.25rem" },
    ".cm-foldGutter": { width: "1.25rem" },
    ".cm-foldGutter .cm-gutterElement": { padding: "0", textAlign: "center" },
    ".cm-foldGutter span": {
      padding: "0",
      color: "var(--color-fg-muted)",
      cursor: "pointer",
    },
    ".cm-foldPlaceholder": {
      margin: "0 0.25rem",
      padding: "0 0.375rem",
      border: "1px solid var(--color-line)",
      borderRadius: "0.375rem",
      backgroundColor: "transparent",
      color: "var(--color-fg-muted)",
    },
    // Find in note (Mod-F): the panel and the matches follow the application theme.
    ".cm-panels": {
      backgroundColor: "var(--color-surface-overlay)",
      color: "var(--color-fg)",
      borderColor: "var(--color-line)",
      borderRadius: "0.5rem",
      zIndex: "20",
    },
    ".cm-panels.cm-panels-top": { borderBottom: "1px solid var(--color-line)" },
    ".cm-panel.cm-search": {
      display: "flex",
      flexWrap: "wrap",
      alignItems: "center",
      gap: "0.25rem",
      padding: "0.375rem 2rem 0.375rem 0.5rem",
      fontFamily: "inherit",
      fontSize: "0.75rem",
    },
    ".cm-panel.cm-search br": { flexBasis: "100%", height: "0" },
    ".cm-panel.cm-search label": {
      display: "inline-flex",
      alignItems: "center",
      gap: "0.25rem",
      fontSize: "0.6875rem",
      color: "var(--color-fg-muted)",
    },
    ".cm-panel.cm-search .cm-textfield": {
      margin: "0",
      padding: "0.125rem 0.375rem",
      border: "1px solid var(--color-line)",
      borderRadius: "0.375rem",
      backgroundColor: "transparent",
      color: "var(--color-fg)",
      fontSize: "0.8125rem",
    },
    ".cm-panel.cm-search .cm-button": {
      margin: "0",
      padding: "0.125rem 0.5rem",
      border: "1px solid var(--color-line)",
      borderRadius: "0.375rem",
      backgroundImage: "none",
      backgroundColor: "transparent",
      color: "var(--color-fg)",
      fontSize: "0.75rem",
    },
    ".cm-panel.cm-search .cm-button:hover": { backgroundColor: "var(--color-surface-hover)" },
    ".cm-panel.cm-search [name=close]": {
      top: "0.25rem",
      right: "0.5rem",
      color: "var(--color-fg-muted)",
      fontSize: "1rem",
    },
    ".cm-searchMatch": {
      backgroundColor: "color-mix(in srgb, var(--color-highlight-yellow) 55%, transparent)",
      outline: "none",
    },
    ".cm-searchMatch.cm-searchMatch-selected": { backgroundColor: "var(--color-highlight-orange)" },
    ".cm-amby-tag": {
      borderRadius: "999px",
      backgroundColor: "var(--color-tag-bg)",
      color: "var(--color-tag-fg)",
      cursor: "pointer",
    },
    ".cm-amby-wikilink": {
      borderRadius: "3px",
      backgroundColor: "var(--color-wikilink-bg)",
      color: "var(--color-wikilink-fg)",
      borderBottom: "1px solid var(--color-wikilink-line)",
      cursor: "pointer",
    },
  },
  { dark: true },
)

const markdownHighlight = HighlightStyle.define([
  { tag: tags.heading, color: "var(--color-editor-heading)", fontWeight: "700" },
  { tag: tags.strong, color: "var(--color-editor-strong)", fontWeight: "700" },
  { tag: tags.emphasis, color: "var(--color-editor-em)", fontStyle: "italic" },
  { tag: tags.strikethrough, color: "var(--color-editor-del)", textDecoration: "line-through" },
  { tag: tags.monospace, color: "var(--color-code-fg)" },
  { tag: tags.link, color: "var(--color-editor-link)" },
  { tag: tags.url, color: "var(--color-editor-link-hover)" },
  { tag: tags.quote, color: "var(--color-editor-blockquote-fg)" },
  { tag: tags.list, color: "var(--color-accent)" },
  { tag: tags.contentSeparator, color: "var(--color-panel-muted)" },
  { tag: tags.processingInstruction, color: "var(--color-panel-muted)" },
  { tag: tags.meta, color: "var(--color-panel-subtle)" },
])

// Decorates #tags and [[wikilinks]] in the raw markdown source. MatchDecorator
// rematches only changed/visible lines instead of scanning the entire document
// after every keystroke, which keeps long source notes responsive.
const tokenDecorator = new MatchDecorator({
  regexp: INLINE_TOKEN_RE,
  decoration: (match) => Decoration.mark({ class: match[1] ? "cm-amby-tag" : "cm-amby-wikilink" }),
  maxLength: 4000,
})

const tokenDecorations = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet
    constructor(view: EditorView) {
      this.decorations = tokenDecorator.createDeco(view)
    }
    update(update: ViewUpdate) {
      this.decorations = tokenDecorator.updateDeco(update, this.decorations)
    }
  },
  { decorations: (plugin) => plugin.decorations },
)

// The labels of the CodeMirror search panel in the language of the interface.
const searchPhrases = () => ({
  Find: i18n.t("editor.find.placeholder"),
  Replace: i18n.t("editor.find.replace"),
  next: i18n.t("editor.find.next"),
  previous: i18n.t("editor.find.previous"),
  all: i18n.t("editor.find.all"),
  "match case": i18n.t("editor.find.matchCase"),
  regexp: i18n.t("editor.find.regexp"),
  "by word": i18n.t("editor.find.wholeWord"),
  replace: i18n.t("editor.find.replace"),
  "replace all": i18n.t("editor.find.replaceAll"),
  close: i18n.t("editor.find.close"),
  // Folding.
  "Fold line": i18n.t("editor.fold.collapse"),
  "Unfold line": i18n.t("editor.fold.expand"),
  unfold: i18n.t("editor.fold.expand"),
  "folded code": i18n.t("editor.fold.expand"),
})

const editableCompartment = new Compartment()
const pluginExtensionsCompartment = new Compartment()
const editableExtension = (editable: boolean) => [
  EditorState.readOnly.of(!editable),
  EditorView.editable.of(editable),
]

// Raw-markdown editor for "Source" mode. Shows the file byte-exact with
// markdown syntax highlighting; #tags and [[wikilinks]] stay clickable.
export function SourceEditor({
  value,
  onChange,
  onTagClick,
  onWikiLinkClick,
  editorRef,
  placeholder,
  selection,
  onSelectionChange,
  editable = true,
  onLocalEdit,
  viewSession,
  noteId,
}: SourceEditorProps) {
  const [savedView] = React.useState(() => viewSession?.saved)
  const editorExtensionContributions = useEditorExtensions()
  const pluginCodeMirrorExtensions = React.useMemo(
    () =>
      editorExtensionContributions.flatMap(
        (contribution) => contribution.codeMirrorExtensions ?? [],
      ),
    [editorExtensionContributions],
  )
  const containerRef = React.useRef<HTMLDivElement>(null)
  const viewRef = React.useRef<EditorView | null>(null)
  const valueRef = React.useRef(value)
  const applyingExternalValueRef = React.useRef(false)
  const onChangeRef = React.useRef(onChange)
  const onSelectionChangeRef = React.useRef(onSelectionChange)
  const onLocalEditRef = React.useRef(onLocalEdit)
  const callbacksRef = React.useRef({ onTagClick, onWikiLinkClick })
  const selectionRef = React.useRef<MarkdownSelection | null>(null)
  const pendingChangeRef = React.useRef<Text | null>(null)
  const publishTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  const publishMaxTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  const pendingSinceRef = React.useRef<number | null>(null)

  React.useEffect(() => {
    onChangeRef.current = onChange
  }, [onChange])

  React.useEffect(() => {
    onSelectionChangeRef.current = onSelectionChange
  }, [onSelectionChange])

  React.useEffect(() => {
    onLocalEditRef.current = onLocalEdit
  }, [onLocalEdit])

  React.useEffect(() => {
    callbacksRef.current = { onTagClick, onWikiLinkClick }
  }, [onTagClick, onWikiLinkClick])

  const flushChange = React.useCallback(() => {
    if (publishTimerRef.current) clearTimeout(publishTimerRef.current)
    if (publishMaxTimerRef.current) clearTimeout(publishMaxTimerRef.current)
    publishTimerRef.current = null
    publishMaxTimerRef.current = null
    pendingSinceRef.current = null
    const pending = pendingChangeRef.current
    pendingChangeRef.current = null
    if (pending === null) return
    const next = pending.toString()
    if (next !== valueRef.current) {
      valueRef.current = next
      onChangeRef.current(next)
    }
  }, [])

  const scheduleChange = React.useCallback(
    (next: Text) => {
      pendingChangeRef.current = next
      pendingSinceRef.current ??= Date.now()
      if (!publishTimerRef.current) {
        publishTimerRef.current = setTimeout(() => {
          publishTimerRef.current = null
          flushChange()
        }, 150)
      }
      if (!publishMaxTimerRef.current) {
        publishMaxTimerRef.current = setTimeout(
          () => {
            publishMaxTimerRef.current = null
            flushChange()
          },
          Math.max(0, 500 - (Date.now() - (pendingSinceRef.current ?? Date.now()))),
        )
      }
    },
    [flushChange],
  )

  React.useEffect(() => {
    const parent = containerRef.current
    if (!parent) return
    selectionRef.current = normalizeMarkdownSelection(selection, value)

    // Navigate on click into a #tag / [[wikilink]] token.
    const clickHandler = EditorView.domEventHandlers({
      mousedown(event, view) {
        if (event.button !== 0) return false
        const pos = view.posAtCoords({ x: event.clientX, y: event.clientY })
        if (pos == null) return false
        const text = view.state.doc.toString()
        INLINE_TOKEN_RE.lastIndex = 0
        let match: RegExpExecArray | null
        while ((match = INLINE_TOKEN_RE.exec(text)) !== null) {
          const start = match.index
          const end = match.index + match[0].length
          if (pos < start || pos > end) continue
          event.preventDefault()
          const callbacks = callbacksRef.current
          if (match[1]) {
            callbacks.onTagClick?.(match[1])
          } else if (match[2]) {
            const { target } = getWikiLinkParts(match[2])
            // Pass full raw inner content so the handler can scroll to anchors.
            if (target) callbacks.onWikiLinkClick?.(match[2])
          }
          return true
        }
        return false
      },
    })

    const config = {
      extensions: [
        history(),
        // The editor draws the cursor and the selection itself. The native caret of the
        // desktop webview (WebKit) left a second, frozen bar behind on an empty line
        // after a character was typed and removed there.
        drawSelection(),
        // Tab types a tab character (or indents the selected lines), Shift+Tab outdents.
        // Ctrl+M (Alt+Shift+M on macOS) hands Tab back to the browser for keyboard navigation.
        keymap.of([
          // Find in note first: Mod-F opens the panel, Escape closes it.
          ...searchKeymap,
          ...defaultKeymap,
          { key: "Tab", run: insertTab },
          { key: "Shift-Tab", run: indentLess },
          ...historyKeymap,
        ]),
        search({ top: true }),
        EditorState.phrases.of(searchPhrases()),
        indentUnit.of("\t"),
        sourceFolding(),
        editableCompartment.of(editableExtension(editable)),
        pluginExtensionsCompartment.of(pluginCodeMirrorExtensions),
        syntaxHighlighting(markdownHighlight),
        theme,
        tokenDecorations,
        clickHandler,
        sourceTargetTracking,
        EditorView.lineWrapping,
        // Not a Tab stop: Tab moves between the app's buttons and never lands in the text,
        // where it would type a tab. The text is entered by a click or from the title (Enter).
        EditorView.contentAttributes.of({ tabindex: "-1" }),
        cmPlaceholder(placeholder ?? ""),
        EditorView.updateListener.of((update) => {
          if (update.selectionSet) {
            const range = update.state.selection.main
            selectionRef.current = { from: range.from, to: range.to }
            onSelectionChangeRef.current?.(selectionRef.current)
          }
          if (update.docChanged) notifyOutlineChanged()
          if (!update.docChanged || applyingExternalValueRef.current) return
          onLocalEditRef.current?.()
          scheduleChange(update.state.doc)
        }),
        EditorView.domEventHandlers({
          blur() {
            flushChange()
            return false
          },
        }),
      ],
    }
    const initialSelection = normalizeMarkdownSelection(selection, value)
    const savedSource = savedView?.kind === "source" ? savedView : undefined
    const anchor = savedSource?.anchor ?? initialSelection?.from ?? 0
    const head = savedSource?.head ?? initialSelection?.to ?? 0
    const state = (() => {
      if (savedSource?.value === value) {
        return EditorState.fromJSON(
          {
            doc: value,
            selection: { ranges: [{ anchor, head }], main: 0 },
            history: savedSource.history,
          },
          config,
          { history: historyField },
        )
      }
      const doc = Text.of(value.split(/\r\n?|\n/u))
      return EditorState.create({
        ...config,
        doc,
        selection: { anchor: Math.min(anchor, doc.length), head: Math.min(head, doc.length) },
      })
    })()
    const view = new EditorView({
      parent,
      state,
    })
    const stopBlurWatch = endCompositionOnBlur(view.contentDOM)
    viewRef.current = view
    const range = view.state.selection.main
    selectionRef.current = { from: range.from, to: range.to }

    const mounted: NonNullable<EditorViewSession["mounted"]> = {
      flush: () => {
        if (view.composing) return false
        flushChange()
        return true
      },
      capture: () => ({
        kind: "source",
        value: valueRef.current,
        anchor: view.state.selection.main.anchor,
        head: view.state.selection.main.head,
        history: view.state.toJSON({ history: historyField }).history,
      }),
    }
    // CodeMirror replaces the immutable Text on edits. Scrolling only needs new coordinates.
    let cachedDoc: Text | undefined
    let cachedHeadings: ReturnType<typeof markdownHeadings> = []
    const headings = () => {
      const doc = view.state.doc
      if (doc !== cachedDoc) {
        cachedHeadings = markdownHeadings(doc.toString())
        cachedDoc = doc
      }
      return cachedHeadings
    }
    const unregisterOutline = registerOutlineSource(parent, {
      headings,
      reveal: (index) => {
        const heading = headings()[index]
        if (heading) revealSourceLine(view, heading.line)
      },
      // The height map knows the lines that are not drawn too.
      tops: () => {
        const top = view.documentTop
        return headings().map(
          ({ line }) => top + view.lineBlockAt(view.state.doc.line(line + 1).from).top,
        )
      },
    })
    // Heading and block links, sent by anchor navigation.
    const navigate = (event: Event) => {
      const anchor = (event as CustomEvent<string>).detail.slice(1).trim().toLowerCase()
      const block = (event as CustomEvent<string>).detail.startsWith("^")
      const lines = view.state.doc.toString().split("\n")
      const line = block
        ? lines.findIndex((text) => text.trimEnd().toLowerCase().endsWith(`^${anchor}`))
        : (headings().find((heading) => heading.text.toLowerCase() === anchor)?.line ?? -1)
      if (line >= 0) revealSourceLine(view, line)
    }
    parent.addEventListener("amby:navigate-markdown-anchor", navigate)

    if (viewSession) {
      viewSession.mounted = mounted
      if (viewSession.saved === savedView) delete viewSession.saved
    }

    return () => {
      if (viewSession?.mounted === mounted) delete viewSession.mounted
      unregisterOutline()
      parent.removeEventListener("amby:navigate-markdown-anchor", navigate)
      flushChange()
      stopBlurWatch()
      view.destroy()
      viewRef.current = null
    }
    // Created once per mounted tab; document switches update the buffer and lock changes
    // reconfigure the editor below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flushChange, scheduleChange])

  // Plugins put text at the cursor of the note editor used last (`api.editor`).
  React.useEffect(() => {
    const view = viewRef.current
    if (!view || !noteId) return
    const port = editorTargets.register({ capture: () => captureSourceTarget(view, noteId) })
    if (view.hasFocus) port.used()
    view.contentDOM.addEventListener("focus", port.used)
    return () => {
      view.contentDOM.removeEventListener("focus", port.used)
      port.unregister()
    }
  }, [noteId])

  React.useEffect(
    () => registerEditorSerialization({ flush: flushChange, noteId: () => noteId }),
    [flushChange, noteId],
  )

  // A lock change keeps the editor, its history and its scroll position. The surface is
  // locked for an instant while a note is opened; building a second editor for that
  // made a large note open noticeably slower.
  React.useEffect(() => {
    viewRef.current?.dispatch({
      effects: editableCompartment.reconfigure(editableExtension(editable)),
    })
  }, [editable])

  React.useEffect(() => {
    viewRef.current?.dispatch({
      effects: pluginExtensionsCompartment.reconfigure(pluginCodeMirrorExtensions),
    })
  }, [pluginCodeMirrorExtensions])

  // Sync external value changes without echoing our own edits.
  React.useEffect(() => {
    const view = viewRef.current
    if (!view) return
    if (value === valueRef.current) return
    if (pendingChangeRef.current !== null) return
    valueRef.current = value
    applyingExternalValueRef.current = true
    try {
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: value },
      })
    } finally {
      applyingExternalValueRef.current = false
    }
  }, [value])

  // Expose undo/redo to the parent's floating widget.
  React.useEffect(() => {
    if (!editorRef) return
    ;(editorRef as React.MutableRefObject<EditorHandle>).current = {
      appendMissingHeadings: (titles) => {
        const view = viewRef.current
        if (!view || view.state.readOnly) return "blocked"
        const current = view.state.doc.toString()
        const parser = getMarkdownParser()
        const doc = parser.parse(current)
        const headings = missingHeadingNodes(doc, titles)
        if (headings.length === 0) return "unchanged"
        const gap =
          current === "" || current.endsWith("\n\n") ? "" : current.endsWith("\n") ? "\n" : "\n\n"
        const insert = gap + docToNormalizedMarkdown(doc.type.create(null, headings)) + "\n"
        // A terminal unclosed fence or HTML block can consume appended Markdown.
        if (missingHeadingNodes(parser.parse(current + insert), titles).length > 0) return "blocked"
        view.dispatch({
          changes: { from: view.state.doc.length, insert },
          annotations: isolateHistory.of("full"),
        })
        return "added"
      },
      undo: () => {
        const view = viewRef.current
        if (view) {
          undo(view)
          view.focus()
        }
      },
      redo: () => {
        const view = viewRef.current
        if (view) {
          redo(view)
          view.focus()
        }
      },
      flush: flushChange,
      getMarkdownSelection: () => selectionRef.current,
      focus: (position?: "start" | "end") => {
        const view = viewRef.current
        if (view) {
          const pos = position === "end" ? view.state.doc.length : 0
          view.dispatch({
            selection: { anchor: pos, head: pos },
            scrollIntoView: true,
          })
          view.focus()
        }
      },
    }
    return () => {
      if ((editorRef as React.MutableRefObject<EditorHandle>).current) {
        ;(editorRef as React.MutableRefObject<EditorHandle>).current = null as never
      }
    }
  }, [editorRef, flushChange])

  return <div ref={containerRef} className="amby-source-editor relative -ml-5 min-h-[360px]" />
}
