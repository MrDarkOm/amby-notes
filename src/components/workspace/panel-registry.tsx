export type * from "@/lib/modules/host/panel-types"

// Re-export panel implementations from panels/
export {
  FilesPanel,
  TagsPanel,
  FavoritesPanel,
  ComingSoonPanel,
  InfoPanel,
  AttachmentsPanel,
  PropertyEditor,
  LinksPanel,
} from "./panels"
