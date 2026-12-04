import { BookOpen, FileText } from "lucide-react"
import { useTranslation } from "react-i18next"
import { StoryNoteMenu } from "./story-note-menu"
import { treeIndent } from "./tree-indent"
import type { SearchSource } from "./workshop-model"

interface SearchResultsProps {
  groups: SearchSource[]
  /** The name of the project that holds a page; a collection's pages are "shared". */
  projectName: (projectId: string) => string
  status: "idle" | "loading" | "ready" | "error"
  error: string | null
  onOpen: (noteId: string) => void
  onOpenStory: (storyId: string) => void
}

/** What the one search found, under the tab each page belongs to. */
export function SearchResults({
  groups,
  projectName,
  status,
  error,
  onOpen,
  onOpenStory,
}: SearchResultsProps) {
  const { t } = useTranslation()
  return (
    <div className="pb-1">
      {status === "error" && (
        <p
          role="alert"
          className="py-1 pr-2 text-[12px] text-destructive"
          style={{ paddingLeft: treeIndent(0) }}
        >
          {t("creative.workshop.loadFailed")}
          {error ? ` ${error}` : ""}
        </p>
      )}
      {status !== "error" && status !== "loading" && groups.length === 0 && (
        <p
          className="py-1 pr-2 text-[12px] text-muted-foreground"
          style={{ paddingLeft: treeIndent(0) }}
        >
          {t("creative.workshop.nothingFound")}
        </p>
      )}
      {groups.map((group) => (
        <section key={group.key}>
          <h3
            className="flex items-center gap-1.5 py-1 pr-2 text-[12px] font-medium text-muted-foreground"
            style={{ paddingLeft: treeIndent(0) }}
          >
            <span className="truncate">{group.label}</span>
            <span className="text-[11px] opacity-60">{group.items.length}</span>
          </h3>
          {group.items.map((item) => {
            const Icon = item.story ? BookOpen : FileText
            return (
              <StoryNoteMenu
                key={item.noteId}
                noteId={item.story?.cardNoteId ?? null}
                title={item.title}
                onOpenNote={onOpen}
              >
                <button
                  type="button"
                  onClick={() => (item.story ? onOpenStory(item.story.id) : onOpen(item.noteId))}
                  style={{ paddingLeft: treeIndent(1) }}
                  className="amby-tree-row group flex w-full items-center gap-1.5 rounded py-1 pr-2 text-left text-[13px] hover:bg-accent focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                >
                  <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate">{item.title}</span>
                  <span className="max-w-24 shrink-0 truncate text-[11px] text-muted-foreground">
                    {projectName(item.workshopId) || t("creative.workshop.shared")}
                  </span>
                </button>
              </StoryNoteMenu>
            )
          })}
        </section>
      ))}
    </div>
  )
}
