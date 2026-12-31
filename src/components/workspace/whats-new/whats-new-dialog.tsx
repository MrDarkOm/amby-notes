import * as React from "react"
import { useTranslation } from "react-i18next"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { LazyEditorFallback, WhatsNewPage } from "../orchestration/lazy-surfaces"
import { OPEN_SETTINGS_REQUEST_EVENT } from "../settings-navigation"

/** The page where there are no tabs to show it in: no vault is open. */
export function WhatsNewDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation()
  // A link of the page into Settings, which is underneath.
  React.useEffect(() => {
    window.addEventListener(OPEN_SETTINGS_REQUEST_EVENT, onClose)
    return () => window.removeEventListener(OPEN_SETTINGS_REQUEST_EVENT, onClose)
  }, [onClose])
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      {/* The page scrolls itself below the close button. */}
      <DialogContent
        className="flex h-[min(48rem,calc(100dvh-2rem))] flex-col gap-0 overflow-hidden p-0 pt-12 sm:max-w-240"
        aria-describedby={undefined}
      >
        <DialogTitle className="sr-only">{t("whatsNew.title")}</DialogTitle>
        <React.Suspense fallback={<LazyEditorFallback bare />}>
          <WhatsNewPage />
        </React.Suspense>
      </DialogContent>
    </Dialog>
  )
}
