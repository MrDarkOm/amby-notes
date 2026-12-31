import type { JSONContent } from "@tiptap/react"
import { markdownToDoc } from "./markdown"

const MAX_ENTRIES = 24
const MAX_TOTAL_BYTES = 4 * 1024 * 1024 // 4 MiB of source Markdown (UTF-16 estimate)
const MAX_ENTRY_BYTES = 1 * 1024 * 1024 // 1 MiB per entry

interface CacheEntry {
  markdown: string
  doc: JSONContent
  bytes: number
}

export interface ParsedDocCacheKey {
  vaultPath?: string | null
  noteId?: string | null
  revision?: string | null
  markdown: string
}

const cache = new Map<string, CacheEntry>()
let totalBytes = 0

/** Fast zero-allocation 64-bit hash pair (FNV-1a 32-bit + salted variant) for cache lookup. */
function hashPair(input: string): string {
  let h1 = 0x811c9dc5
  let h2 = 0x9e3779b1
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 0x01000193)
    h2 = Math.imul(h2 ^ ch, 0x85ebca6b)
  }
  return `${(h1 >>> 0).toString(16)}-${(h2 >>> 0).toString(16)}`
}

function buildKey({ vaultPath, noteId, revision, markdown }: ParsedDocCacheKey): string | null {
  if (!noteId) return null
  const vault = vaultPath ?? ""
  const rev = revision ?? ""
  return `${vault}\0${noteId}\0${rev}\0${markdown.length}\0${hashPair(markdown)}`
}

function evictAsNeeded(): void {
  while (cache.size > MAX_ENTRIES || totalBytes > MAX_TOTAL_BYTES) {
    const oldest = cache.keys().next().value
    if (oldest === undefined) break
    const entry = cache.get(oldest)
    cache.delete(oldest)
    if (entry) totalBytes -= entry.bytes
  }
}

/**
 * Returns a private copy of a parsed ProseMirror JSON document, caching it in a
 * memory-bounded LRU keyed by vault, noteId, revision, and exact Markdown text.
 * Never returns stale text or a shared mutable AST across editors.
 */
export function getOrParseMarkdownDoc(input: ParsedDocCacheKey): JSONContent {
  const bytes = input.markdown.length * 2 // UTF-16 estimate
  if (bytes > MAX_ENTRY_BYTES) {
    return markdownToDoc(input.markdown)
  }
  const key = buildKey(input)
  if (!key) {
    return markdownToDoc(input.markdown)
  }
  const hit = cache.get(key)
  if (hit && hit.markdown === input.markdown) {
    // Refresh recency (Map preserves insertion order).
    cache.delete(key)
    cache.set(key, hit)
    return structuredClone(hit.doc)
  }
  if (hit) {
    cache.delete(key)
    totalBytes -= hit.bytes
  }
  const doc = markdownToDoc(input.markdown)
  cache.set(key, { markdown: input.markdown, doc: structuredClone(doc), bytes })
  totalBytes += bytes
  evictAsNeeded()
  return doc
}

export function clearParsedDocCache(): void {
  cache.clear()
  totalBytes = 0
}

export function parsedDocCacheStats(): { entries: number; totalBytes: number } {
  return { entries: cache.size, totalBytes }
}
