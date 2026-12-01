import * as React from "react"
import i18n from "@/lib/i18n"
import { logger } from "@/lib/logger"
import { operationErrorCode } from "@/lib/operation-errors"
import { createNote, readNote } from "@/lib/storage"
import { useAppNoticesStore } from "../notices/use-app-notices-store"
import { scrollEditorToAnchor } from "../anchor-navigation"
import { useDocStore, type Document } from "../use-doc-store"
import { useTabsStore } from "../use-tabs-store"
import { findWikiLinkItem, normalizeWikiLinkTarget } from "../wiki-links"
import type { MarkdownAutosaveActions, UseFileActionsParams } from "./types"

export function useWikiNavigation({
  vault,
  treeItems,
  handleApplyMutation,
  handleSelect,
  handleOpenInNewTab,
  releaseUnusedDocumentBuffers,
}: Pick<UseFileActionsParams, "vault" | "treeItems"> &
  Pick<MarkdownAutosaveActions, "handleApplyMutation" | "releaseUnusedDocumentBuffers"> & {
    handleSelect: (fileId: string) => Promise<void>
    handleOpenInNewTab?: (fileId: string) => Promise<void>
  }) {
  const t = i18n.t.bind(i18n)
  const { setDoc } = useDocStore.getState()
  const { openItem } = useTabsStore.getState()
  const handleWikiLinkClick = React.useCallback(
    async (rawLink: string, options?: { newTab?: boolean }) => {
      if (!vault) return
      const target = normalizeWikiLinkTarget(rawLink)
      if (!target) return
      const clean = (rawLink.split("|")[0] ?? rawLink).trim()
      const hash = clean.indexOf("#")
      const caret = clean.indexOf("^")
      const index = hash !== -1 && caret !== -1 ? Math.min(hash, caret) : hash !== -1 ? hash : caret
      const anchor = index === -1 ? null : clean.slice(index)
      const existing = findWikiLinkItem(treeItems, target, vault)
      if (existing) {
        if (options?.newTab && handleOpenInNewTab) {
          await handleOpenInNewTab(existing.id)
        } else {
          await handleSelect(existing.id)
        }
        scrollEditorToAnchor(anchor, existing.id)
        return
      }
      try {
        const result = await createNote(vault, vault, target.split("/").pop() ?? target)
        handleApplyMutation(result)
        const id = result.primaryId ?? result.primaryPath
        if (!id) return
        const note = await readNote(vault, id)
        const title = target.split("/").pop() ?? target
        const document: Document = {
          id,
          title,
          content: "",
          created: t("time.justNow"),
          modified: t("time.justNow"),
          wordCount: 0,
          path: result.primaryPath ?? id,
          revision: note.revision,
          source: note.source,
        }
        setDoc(id, document)
        openItem({ kind: "document", fileId: id, title }, Boolean(options?.newTab))
        void releaseUnusedDocumentBuffers()
      } catch (error) {
        logger.warn("file.wiki_link_open_failed", { failureCode: operationErrorCode(error) })
        useAppNoticesStore.getState().post({
          id: "wiki-link-open-failed",
          level: "warning",
          titleKey: "notices.app.wikiLinkFailed.title",
          lineKey: "notices.app.wikiLinkFailed.line",
        })
      }
    },
    [
      handleApplyMutation,
      handleOpenInNewTab,
      handleSelect,
      openItem,
      releaseUnusedDocumentBuffers,
      setDoc,
      t,
      treeItems,
      vault,
    ],
  )
  return { handleWikiLinkClick, scrollEditorToAnchor }
}
