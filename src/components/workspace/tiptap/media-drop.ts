import { Extension } from "@tiptap/core"
import { Plugin, PluginKey, Selection, type SelectionBookmark } from "@tiptap/pm/state"
import type { EditorView } from "@tiptap/pm/view"

import { getAssetContext } from "./asset-resolver"
import {
  clearMediaFailure,
  reportFileFailure,
  reportImageAddFailure,
  reportPasteDropped,
  reportPastedPicturesLeftOut,
} from "./image-failure"
import { insertImageAtPoint, insertImageBlock } from "./image-placement"
import { pastesAsMarkdown } from "./markdown-paste"
import {
  decodeDataPicture,
  hasPasteContent,
  readPastedPictures,
  type PastedPictures,
} from "./pasted-pictures"
import { attachmentKind } from "./attachment-kind"
import { importAsset, importAssetBytes, isTauri, type ImportedAsset } from "@/lib/storage"
import { errorType, logger } from "@/lib/logger"

const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|bmp|avif)$/i
const mediaDropSessions = new WeakMap<EditorView, AbortController>()

/** A paste that waits for its pictures; its place follows the changes made meanwhile. */
interface PendingPaste {
  bookmark: SelectionBookmark
}
const pendingPastesKey = new PluginKey<Set<PendingPaste>>("ambyMediaDrop")

/** HTML already carries its own links, image attributes and text formatting.
 * Only turn a standalone plain-text image address into a Markdown image. */
export function imageAddressFromClipboard(text: string, html: string): string | null {
  const plain = text.trim()
  if (html || !/^https?:\/\/[^\s]+$/iu.test(plain)) return null
  try {
    const url = new URL(plain)
    return !url.username && !url.password && IMAGE_EXT_RE.test(url.pathname) ? plain : null
  } catch {
    return null
  }
}

/** Some WebViews expose clipboard bytes only through files. Read synchronously
 * before the paste event expires and never import both views of the same file. */
export function clipboardImageFiles(data: Pick<DataTransfer, "files" | "items">): File[] {
  const files = Array.from(data.files).filter((file) => file.type.startsWith("image/"))
  if (files.length) return files
  return Array.from(data.items).flatMap((item) => {
    if (item.kind !== "file" || !item.type.startsWith("image/")) return []
    const file = item.getAsFile()
    return file ? [file] : []
  })
}

function extFromMime(mime: string): string {
  if (mime === "image/jpeg") return "jpg"
  if (mime === "image/svg+xml") return "svg"
  if (mime.startsWith("image/")) return mime.slice("image/".length)
  return "png"
}

function createImageNode(view: EditorView, src: string, alt: string | null = null) {
  const node = view.state.schema.nodes.image
  if (!node) return null
  return node.create({ src, alt })
}

function inlineInsertionPos(view: EditorView, requestedPos: number): number | null {
  const { doc } = view.state
  const clamped = Math.max(0, Math.min(requestedPos, doc.content.size))
  const $requested = doc.resolve(clamped)
  if ($requested.parent.inlineContent) return clamped

  // A drop in the empty area below the final block resolves to the document
  // boundary, where inline images and link text are invalid. Move to the
  // nearest text cursor instead of copying files and then losing their links.
  const preferredDirection = clamped === 0 ? 1 : -1
  const preferred = Selection.findFrom($requested, preferredDirection, true)
  const fallback = Selection.findFrom($requested, -preferredDirection, true)
  return preferred?.from ?? fallback?.from ?? null
}

/** Insert a completed media batch into exactly one current editor transaction. */
export function insertImportedAssets(
  view: EditorView,
  requestedPos: number,
  assets: ImportedAsset[],
  signal?: AbortSignal,
  point?: { x: number; y: number },
): boolean {
  if (signal?.aborted || assets.length === 0) return false
  const { state } = view
  const tr = state.tr
  let insertPos = inlineInsertionPos(view, requestedPos)
  if (insertPos == null) insertPos = Math.max(0, Math.min(requestedPos, state.doc.content.size))
  for (const asset of assets) {
    if (signal?.aborted) return false
    if (asset.kind === "image" || attachmentKind(asset.relPath)) {
      // An audio, video or PDF file is written like an image, `![name](assets/file)`, and
      // shown as a player or a card because of its extension.
      const image = createImageNode(
        view,
        asset.relPath,
        asset.kind === "image" ? null : asset.fileName,
      )
      if (!image) continue
      if (point && assets.length === 1 && insertImageAtPoint(view, tr, point, image)) {
        view.dispatch(tr)
        return true
      }
      insertPos = insertImageBlock(tr, insertPos, image)
      continue
    } else {
      const text = asset.fileName
      const link = state.schema.marks.link
      const marks = link ? [link.create({ href: asset.relPath })] : []
      const node = state.schema.text(text, marks)
      if (tr.doc.resolve(insertPos).parent.inlineContent) {
        tr.insert(insertPos, node)
        insertPos += text.length
      } else {
        const paragraph = state.schema.nodes.paragraph.create(null, node)
        tr.insert(insertPos, paragraph)
        insertPos += paragraph.nodeSize
      }
    }
  }
  if (signal?.aborted || !tr.docChanged) return false
  view.dispatch(tr)
  return true
}

export interface ImportCtx {
  vaultPath: string
  notePath: string
  /** The note that says it when something could not be added. */
  noteId?: string
}

/** Says on the note that some of the dropped or pasted files were not added. */
function reportLeftOut(
  ctx: ImportCtx,
  asked: number,
  added: number,
  allPictures: boolean,
  signal?: AbortSignal,
): void {
  if (signal?.aborted || added >= asked) return
  if (allPictures) reportImageAddFailure(ctx.noteId, added > 0)
  else reportFileFailure(ctx.noteId, added > 0)
}

type DroppedAssetImporter = (
  vaultPath: string,
  notePath: string,
  sourcePath: string,
) => Promise<ImportedAsset | null>

/** Import a dropped batch sequentially so its visible order matches the OS payload. */
export async function importDroppedPaths(
  ctx: ImportCtx,
  paths: string[],
  signal?: AbortSignal,
  importer: DroppedAssetImporter = importAsset,
): Promise<ImportedAsset[]> {
  const imported: ImportedAsset[] = []
  for (const sourcePath of paths) {
    if (signal?.aborted) return []
    try {
      const result = await importer(ctx.vaultPath, ctx.notePath, sourcePath)
      if (signal?.aborted) return []
      if (result) imported.push(result)
    } catch (error) {
      // One unreadable/oversized item must not orphan all assets imported
      // before it. Do not log paths because they can contain private data.
      logger.warn("media_drop.import_failed", { errorType: errorType(error) })
    }
  }
  return imported
}

/**
 * Wry reports client coordinates on macOS/Linux but native physical pixels on
 * Windows even though Tauri wraps every payload as `PhysicalPosition`.
 */
export function tauriDropClientPosition(
  position: { x: number; y: number },
  scale: number,
  platform: string,
): { x: number; y: number } {
  const divisor = /^win/i.test(platform) && Number.isFinite(scale) && scale > 0 ? scale : 1
  return { x: position.x / divisor, y: position.y / divisor }
}

/** Resolve drops against the editor container, including its empty tail below ProseMirror. */
export function getTauriDropPosForView(
  view: EditorView,
  clientX: number,
  clientY: number,
): number | null {
  const contentRect = view.dom.getBoundingClientRect()
  const containerRect =
    view.dom.closest(".amby-editor-scroll")?.getBoundingClientRect() ??
    view.dom.closest(".amby-tiptap")?.getBoundingClientRect() ??
    contentRect
  if (
    clientX < containerRect.left ||
    clientX > containerRect.right ||
    clientY < containerRect.top ||
    clientY > containerRect.bottom
  ) {
    return null
  }
  if (clientY < contentRect.top) return 0
  if (clientY > contentRect.bottom) return view.state.doc.content.size
  const clampedX = Math.max(contentRect.left + 1, Math.min(clientX, contentRect.right - 1))
  return view.posAtCoords({ left: clampedX, top: clientY })?.pos ?? view.state.doc.content.size
}

export function getImportContextForView(view: EditorView): ImportCtx | null {
  // Tiptap stores its Editor back-reference on the editable DOM element, not
  // on ProseMirror's EditorView. Reading it from the view made clipboard and
  // external-drop imports silently miss their vault/note context.
  const editor = (view.dom as HTMLElement & { editor?: import("@tiptap/core").Editor }).editor
  const ctx = editor ? getAssetContext(editor) : undefined
  if (!ctx || !ctx.vaultPath || !ctx.notePath) return null
  return ctx
}

export async function importImageFromClipboard(
  ctx?: Partial<ImportCtx>,
  noteId?: string,
): Promise<string | null> {
  if (
    !ctx?.vaultPath ||
    !ctx.notePath ||
    !isTauri() ||
    typeof navigator === "undefined" ||
    !navigator.clipboard?.read
  ) {
    return null
  }
  try {
    const clipboardItems = await navigator.clipboard.read()
    for (const item of clipboardItems) {
      const mime = item.types.find((type) => type.startsWith("image/"))
      if (!mime) continue
      const blob = await item.getType(mime)
      const bytes = new Uint8Array(await blob.arrayBuffer())
      clearMediaFailure(noteId)
      let result: ImportedAsset | null = null
      try {
        result = await importAssetBytes(ctx.vaultPath, ctx.notePath, bytes, extFromMime(mime))
      } catch (error) {
        logger.warn("media_drop.import_failed", { errorType: errorType(error) })
        reportImageAddFailure(noteId)
        return null
      }
      if (result?.kind === "image") return result.relPath
    }
  } catch {
    // Clipboard access can be denied by the OS/webview. The ordinary paste
    // event remains available and uses clipboardData without extra permission.
  }
  return null
}

async function importFiles(
  ctx: ImportCtx,
  files: Iterable<File>,
  signal?: AbortSignal,
): Promise<ImportedAsset[]> {
  const imported: ImportedAsset[] = []
  for (const file of files) {
    if (signal?.aborted) return []
    try {
      const buf = new Uint8Array(await file.arrayBuffer())
      if (signal?.aborted) return []
      const ext = file.name.includes(".")
        ? (file.name.split(".").pop() ?? "")
        : extFromMime(file.type)
      const result = await importAssetBytes(ctx.vaultPath, ctx.notePath, buf, ext)
      if (signal?.aborted) return []
      if (result) imported.push(result)
    } catch (error) {
      // As with a drop: one file that fails does not take the others with it.
      logger.warn("media_drop.import_failed", { errorType: errorType(error) })
    }
  }
  return imported
}

async function handleFileList(
  view: EditorView,
  files: FileList,
  dropPos: number,
  signal?: AbortSignal,
  point?: { x: number; y: number },
) {
  const ctx = getImportContextForView(view)
  if (!ctx || !isTauri()) return false
  const list = Array.from(files)
  clearMediaFailure(ctx.noteId)
  const imported = await importFiles(ctx, list, signal)
  const pictures = list.every((file) => file.type.startsWith("image/"))
  reportLeftOut(ctx, list.length, imported.length, pictures, signal)
  return insertImportedAssets(view, dropPos, imported, signal, point)
}

/** Shift asks for the plain text only; ProseMirror keeps the key on the view. */
function pastesPlainText(view: EditorView): boolean {
  return Boolean((view as unknown as { input?: { shiftKey?: boolean } }).input?.shiftKey)
}

/** Store one picture of a paste; null when it cannot be kept. */
async function storePastedPicture(ctx: ImportCtx, address: string): Promise<string | null> {
  const picture = decodeDataPicture(address)
  if (!picture || !isTauri()) return null
  try {
    const asset = await importAssetBytes(ctx.vaultPath, ctx.notePath, picture.bytes, picture.ext)
    return asset?.kind === "image" ? asset.relPath : null
  } catch (error) {
    logger.warn("media_drop.import_failed", { errorType: errorType(error) })
    return null
  }
}

/**
 * Store the pictures the pasted HTML holds, then paste it as one change, so that one undo
 * takes all of it back. Nothing is pasted into a note that was left or locked meanwhile.
 */
async function pasteWithPictures(
  view: EditorView,
  { body, images }: PastedPictures,
  signal: AbortSignal,
): Promise<void> {
  const ctx = getImportContextForView(view)
  const pending: PendingPaste = { bookmark: view.state.selection.getBookmark() }
  const waiting = pendingPastesKey.getState(view.state)
  waiting?.add(pending)
  clearMediaFailure(ctx?.noteId)
  const stillThere = () =>
    !signal.aborted && view.editable && getImportContextForView(view)?.notePath === ctx?.notePath
  let leftOut = false
  try {
    for (const image of images) {
      const stored = ctx ? await storePastedPicture(ctx, image.getAttribute("src") ?? "") : null
      if (!stillThere()) {
        reportPasteDropped()
        return
      }
      if (stored) {
        image.setAttribute("src", stored)
        image.removeAttribute("srcset")
      } else {
        image.remove()
        leftOut = true
      }
    }
    if (hasPasteContent(body)) {
      const selection = pending.bookmark.resolve(view.state.doc)
      view.dispatch(view.state.tr.setSelection(selection))
      view.pasteHTML(body.innerHTML)
    }
    if (leftOut) reportPastedPicturesLeftOut(ctx?.noteId)
  } finally {
    waiting?.delete(pending)
  }
}

function sessionSignal(view: EditorView): AbortSignal {
  let controller = mediaDropSessions.get(view)
  if (!controller) {
    controller = new AbortController()
    mediaDropSessions.set(view, controller)
  }
  return controller.signal
}

export const MediaDrop = Extension.create({
  name: "ambyMediaDrop",
  // Import actual clipboard bytes ahead of the generic image-only HTML
  // handler. ImageLine still moves the insertion point first.
  priority: 150,

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: pendingPastesKey,
        state: {
          init: () => new Set<PendingPaste>(),
          apply(tr, waiting) {
            if (tr.docChanged) {
              for (const paste of waiting) paste.bookmark = paste.bookmark.map(tr.mapping)
            }
            return waiting
          },
        },
        view(view) {
          const controller = new AbortController()
          mediaDropSessions.set(view, controller)
          return {
            destroy() {
              controller.abort()
              mediaDropSessions.delete(view)
            },
          }
        },
        props: {
          handleDrop(view, event, _slice, moved) {
            if (moved) return false
            const dt = (event as DragEvent).dataTransfer
            if (!dt || dt.files.length === 0) return false
            const coords = view.posAtCoords({
              left: (event as DragEvent).clientX,
              top: (event as DragEvent).clientY,
            })
            if (!coords) return false
            event.preventDefault()
            void handleFileList(view, dt.files, coords.pos, sessionSignal(view), {
              x: event.clientX,
              y: event.clientY,
            })
            return true
          },
          handlePaste(view, event, slice) {
            const ce = event as ClipboardEvent
            const cd = ce.clipboardData
            if (!cd) return false
            const files = clipboardImageFiles(cd)
            const html = cd.getData("text/html")
            // Code takes plain text, and Markdown that came with a rendered copy is
            // read from the text (markdown-paste.ts).
            const pictures =
              view.editable &&
              !pastesPlainText(view) &&
              !view.state.selection.$from.parent.type.spec.code &&
              !(files.length === 0 && pastesAsMarkdown(cd.getData("text/plain"), html, cd.types))
                ? readPastedPictures(html)
                : null
            // A copied picture alone also comes as a file, which is taken as it is.
            const fileIsThePicture =
              files.length > 0 &&
              pictures?.images.length === 1 &&
              !slice.content.textBetween(0, slice.content.size).trim()
            if (pictures && !fileIsThePicture) {
              event.preventDefault()
              void pasteWithPictures(view, pictures, sessionSignal(view)).catch((error) =>
                logger.warn("media_drop.import_failed", { errorType: errorType(error) }),
              )
              return true
            }
            if (files.length > 0) {
              // Preserve mixed rich content instead of replacing all of it
              // with the clipboard's bitmap representation.
              if (
                cd.getData("text/html") &&
                slice.content.textBetween(0, slice.content.size).trim()
              ) {
                return false
              }
              const ctx = getImportContextForView(view)
              if (!ctx || !isTauri()) return false
              event.preventDefault()
              const signal = sessionSignal(view)
              void (async () => {
                clearMediaFailure(ctx.noteId)
                const imported = await importFiles(ctx, files, signal)
                reportLeftOut(ctx, files.length, imported.length, true, signal)
                insertImportedAssets(view, view.state.selection.from, imported, signal)
              })().catch((error) =>
                logger.warn("media_drop.import_failed", { errorType: errorType(error) }),
              )
              return true
            }
            const imageAddress = imageAddressFromClipboard(
              cd.getData("text/plain"),
              cd.getData("text/html"),
            )
            if (imageAddress) {
              event.preventDefault()
              const image = createImageNode(view, imageAddress)
              if (image) {
                const tr = view.state.tr
                insertImageBlock(tr, view.state.selection.from, image)
                view.dispatch(tr)
              }
              return true
            }
            return false
          },
        },
      }),
    ]
  },
})

// Tauri's webview consumes Finder drops before HTML5 reaches ProseMirror; this
// helper registers a window-level handler so we can still route them through
// the same import pipeline. Returns an unsubscribe.
export async function bindTauriFileDrop(
  view: EditorView,
  getDropPos: (clientX: number, clientY: number) => number | null,
  signal?: AbortSignal,
): Promise<() => void> {
  if (!isTauri()) return () => {}
  const { getCurrentWebview } = await import("@tauri-apps/api/webview")
  const webview = getCurrentWebview()
  const unlisten = await webview.onDragDropEvent(async (event) => {
    const payload = event.payload as unknown as {
      type: string
      paths?: string[]
      position?: { x: number; y: number }
    }
    if (payload.type !== "drop" || !payload.paths) return
    if (signal?.aborted) return
    const ctx = getImportContextForView(view)
    if (!ctx) return
    const scale = window.devicePixelRatio || 1
    const clientPosition = payload.position
      ? tauriDropClientPosition(payload.position, scale, navigator.platform)
      : null
    const pos = payload.position
      ? getDropPos(clientPosition!.x, clientPosition!.y)
      : view.state.selection.from
    if (pos == null) return
    clearMediaFailure(ctx.noteId)
    const { paths } = payload
    const imported = await importDroppedPaths(ctx, paths, signal)
    const pictures = paths.every((path) => IMAGE_EXT_RE.test(path))
    reportLeftOut(ctx, paths.length, imported.length, pictures, signal)
    insertImportedAssets(view, pos, imported, signal, clientPosition ?? undefined)
  })
  return () => {
    // HMR can dispose a webview listener after Tauri has already removed it.
    // Treat that cleanup race as harmless instead of surfacing an unhandled
    // rejection to the editor window.
    try {
      unlisten()
    } catch {
      // Listener was already disposed by the webview.
    }
  }
}
