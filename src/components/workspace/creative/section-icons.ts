import {
  Anchor,
  BookOpen,
  Database,
  Feather,
  FileText,
  GitBranch,
  Globe2,
  Library,
  MapPin,
  StickyNote,
  Users,
  type LucideIcon,
} from "lucide-react"
import type { StorySummary, WorkshopSummary } from "@amby/plugin-api"

const ROLE_ICONS: Record<string, LucideIcon> = {
  text: FileText,
  notes: StickyNote,
  characters: Users,
  locations: MapPin,
  stories: BookOpen,
  universes: Globe2,
  arcs: GitBranch,
  anchors: Anchor,
}

/** The icon a section shows when its database has none of its own. */
export function sectionRoleIcon(role: string | null): LucideIcon {
  return (role && ROLE_ICONS[role]) || Database
}

/** The fallback icon of a story or workshop. */
export function projectFallbackIcon(
  project: StorySummary | WorkshopSummary | { role?: string; icon?: string | null },
): LucideIcon {
  if ("storyId" in project) return BookOpen
  if ("workshopId" in project) return Feather
  return Feather
}

/** The vector icon of a creative page, shared by its tab and its header. */
export function projectTargetIcon(
  kind: "story" | "universe" | "standalone" | "workshop",
): LucideIcon {
  if (kind === "story") return BookOpen
  if (kind === "universe") return Globe2
  if (kind === "standalone") return Library
  return Feather
}
