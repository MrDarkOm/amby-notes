"use client"

import { SidebarTags } from "../sidebar-tags"
import type { PanelRenderProps } from "../panel-registry"

export function TagsPanel({
  treeItems,
  onSelect,
  onOpenInNewTab,
  readFile,
  vault,
}: PanelRenderProps) {
  return (
    <SidebarTags
      items={treeItems}
      onSelect={onSelect}
      onOpenInNewTab={onOpenInNewTab}
      readFile={readFile}
      vault={vault}
    />
  )
}
