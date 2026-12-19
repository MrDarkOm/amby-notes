import { useTranslation } from "react-i18next"
import { motion, useReducedMotion } from "motion/react"
import { ChevronRight } from "lucide-react"
import type { TreeItem } from "../sidebar-tree"
import { Button } from "@/components/ui/button"
import { mobileFadeSlideUp, mobileTransition } from "@/lib/motion-config"
import { TreeItemIcon } from "../tree/tree-icons"

export interface MobileFilesStartProps {
  items: TreeItem[]
  onOpen: (id: string) => void
}

/**
 * The phone's start screen when no note is open: the vault root as touch rows, as in the approved
 * prototype. Creating things lives in the Create sheet, so there are no actions or shortcut hints.
 */
export function MobileFilesStart({ items, onOpen }: MobileFilesStartProps) {
  const { t } = useTranslation()
  const reducedMotion = useReducedMotion()
  return (
    <motion.div
      className="amby-mobile-start"
      data-mobile-start=""
      initial={reducedMotion ? { opacity: 0 } : mobileFadeSlideUp.initial}
      animate={reducedMotion ? { opacity: 1 } : mobileFadeSlideUp.animate}
      transition={mobileTransition("std", reducedMotion)}
    >
      {items.length === 0 ? (
        <p className="amby-mobile-start-empty">{t("mobile.start.empty")}</p>
      ) : (
        <section>
          <p className="amby-mobile-search-heading">{t("mobile.start.sections")}</p>
          <div className="amby-mobile-start-card">
            {items.map((item) => (
              <Button
                key={item.id}
                type="button"
                variant="row"
                size={null}
                className="amby-mobile-search-row"
                onClick={() => onOpen(item.id)}
              >
                <TreeItemIcon item={item} className="text-fg-muted" />
                <span className="amby-mobile-search-row-main">
                  <span className="amby-mobile-search-row-title">{item.name}</span>
                  {item.type === "folder" && (
                    <span className="amby-mobile-search-row-meta">
                      {t("search.entriesCount", { count: item.children?.length ?? 0 })}
                    </span>
                  )}
                </span>
                {item.type === "folder" && (
                  <ChevronRight className="size-4 shrink-0 text-fg-muted" aria-hidden="true" />
                )}
              </Button>
            ))}
          </div>
        </section>
      )}
    </motion.div>
  )
}
