import { insertRanked } from "../ranked-results"

// What the editor offers while `[[` or `#` is being typed. The workspace owns the list
// of notes and the tag index; it registers them here, and every editor of the window
// (the note, a database peek, a transclusion) reads the same sources.

export interface NoteSuggestionSource {
  /** The note's name as the tree shows it. */
  name: string
  /** The path inside the vault, without the extension. */
  path: string
}

interface SuggestionSources {
  notes: () => NoteSuggestionSource[]
  tags: () => Promise<string[]>
}

export interface SuggestItem {
  /** What is written into the note. */
  value: string
  label: string
  detail?: string
}

const NO_SOURCES: SuggestionSources = { notes: () => [], tags: async () => [] }
let sources = NO_SOURCES

/** Registers the sources; the returned function removes them again. */
export function setSuggestionSources(next: SuggestionSources): () => void {
  sources = next
  return () => {
    if (sources === next) sources = NO_SOURCES
  }
}

const fold = (text: string) => text.normalize("NFC").toLocaleLowerCase()

/** Lower is better; null when the text does not contain the query at all. */
function rank(text: string, query: string, folded: string): number | null {
  if (!query) return 0
  const at = folded.indexOf(query)
  if (at === -1) return null
  if (at === 0) return 0
  return /[\s/_\-.]/u.test(text[at - 1] ?? "") ? 1 : 2
}

interface Match<T> {
  item: T
  rank: number
  key: string
}

function compareMatch<T>(a: Match<T>, b: Match<T>) {
  return a.rank - b.rank || a.key.length - b.key.length || a.key.localeCompare(b.key)
}

function prepareNotes(notes: NoteSuggestionSource[]) {
  const names = new Set<string>()
  const duplicates = new Set<string>()
  const keys = notes.map((note) => {
    const name = fold(note.name)
    if (names.has(name)) duplicates.add(name)
    else names.add(name)
    return { name, path: fold(note.path) }
  })
  return { keys, duplicates }
}

// The workspace supplies a new list when the tree or vault changes. Duplicate
// names must be detected across the entire list, even outside the visible matches.
const prepared = new WeakMap<NoteSuggestionSource[], ReturnType<typeof prepareNotes>>()

/** Notes whose name or path contains the query. */
export function suggestNotes(query: string, limit = 8): SuggestItem[] {
  const needle = fold(query.trim())
  const notes = sources.notes()
  let index = prepared.get(notes)
  if (!index) {
    index = prepareNotes(notes)
    prepared.set(notes, index)
  }
  const { keys, duplicates } = index
  const entries: Match<number>[] = []
  for (let i = 0; i < notes.length; i++) {
    const note = notes[i]
    const byName = rank(note.name, needle, keys[i].name)
    const byPath = byName === null ? rank(note.path, needle, keys[i].path) : null
    if (byName === null && byPath === null) continue
    insertRanked(
      entries,
      { item: i, rank: byName ?? 3 + (byPath ?? 0), key: note.path },
      limit,
      compareMatch,
    )
  }
  return entries.map(({ item }) => {
    const note = notes[item]
    const folder = note.path.includes("/") ? note.path.slice(0, note.path.lastIndexOf("/")) : ""
    return {
      value: duplicates.has(keys[item].name) ? note.path : note.name,
      label: note.name,
      detail: folder || undefined,
    }
  })
}

/** Existing tags that contain the query: those of the vault and those of the open note. */
export async function suggestTags(
  query: string,
  inThisNote: string[],
  limit = 8,
): Promise<SuggestItem[]> {
  const needle = fold(query)
  let indexed: string[] = []
  try {
    indexed = await sources.tags()
  } catch {
    // Without the index the tags of the open note are still offered.
  }
  const seen = new Set<string>()
  const entries: Match<SuggestItem>[] = []
  for (const tag of [...inThisNote, ...indexed]) {
    const key = fold(tag)
    // The tag being typed is not a suggestion for itself.
    if (!key || key === needle || seen.has(key)) continue
    seen.add(key)
    const tagRank = rank(tag, needle, key)
    if (tagRank === null) continue
    insertRanked(
      entries,
      { item: { value: tag, label: `#${tag}` }, rank: tagRank, key },
      limit,
      compareMatch,
    )
  }
  return entries.map((entry) => entry.item)
}
