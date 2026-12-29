import type { JSONContent } from "@tiptap/react"
import { markdownToDoc } from "./markdown"

const MAX_ENTRIES = 24
const MAX_TOTAL_BYTES = 4 * 1024 * 1024 // 4 MiB of source Markdown
const MAX_ENTRY_BYTES = 1 * 1024 * 1024 // 1 MiB per entry

interface CacheEntry {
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

/** Fast non-cryptographic 64-bit FNV-1a hex digest so dirty edits never hit a stale entry. */
function fnv1a64(input: string): string {
  let hash = 0xcbf29ce484222325n
  const prime = 0x100000001b3n
  const mask = 0xffffffffffffffffn
  for (let i = 0; i < input.length; i++) {
    hash ^= BigInt(input.charCodeAt(i))
    hash = (hash * prime) & mask
  }
  return hash.toString(16)
}

function buildKey({ vaultPath, noteId, revision, markdown }: ParsedDocCacheKey): string | null {
  if (!noteId) return null
  const vault = vaultPath ?? ""
  const rev = revision ?? ""
  return `${vault}\0${noteId}\0${rev}\0${markdown.length}\0${fnv1a64(markdown)}`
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
 * Returns a parsed ProseMirror JSON document, caching it in a memory-bounded LRU
 * keyed by vault, noteId, revision, and content digest. Never returns stale text
 * for dirty/unsaved edits, vault switches, or external revisions.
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
  if (hit) {
    // Refresh recency (Map preserves insertion order).
    cache.delete(key)
    cache.set(key, hit)
    return hit.doc
  }
  const doc = markdownToDoc(input.markdown)
  cache.set(key, { doc, bytes })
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
