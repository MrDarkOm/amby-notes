import * as React from "react"
import { resolveSyncPort, type SyncPort } from "@/lib/sync/sync-port"
import { NoticesList } from "../notices/notices-stack"

/** The notification centre of the phone: the cards of the desktop stack inside the bottom sheet. */
export function MobileNoticesSheetContent({
  port: given,
  onClose,
  onOpenSync,
}: {
  port?: SyncPort
  onClose: () => void
  onOpenSync: () => void
}) {
  const port = React.useMemo(() => given ?? resolveSyncPort(), [given])
  return (
    <div className="amby-mobile-sheet-list" data-mobile-notices>
      <NoticesList port={port} onLeave={onClose} onOpenSync={onOpenSync} />
    </div>
  )
}
