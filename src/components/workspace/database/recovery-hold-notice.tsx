import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"

import { NoticeLevelIcon, NoticeShell } from "../notices/notice-level"
import { requestOpenPanel } from "../panel-navigation"
import type { RecoveryHold } from "./recovery-hold"

/** Said where the database is shown: why nothing in it can be changed, and where that is solved.
 * In a narrow panel the button goes below the text. */
export function RecoveryHoldNotice({ hold }: { hold: RecoveryHold }) {
  const { t } = useTranslation()
  return (
    <NoticeShell
      level="warning"
      variant="calm"
      data-testid="database-recovery-hold"
      className="my-1 flex flex-wrap items-center gap-2 rounded-lg px-3 py-2 text-xs text-fg"
    >
      <NoticeLevelIcon level="warning" className="size-3.5 shrink-0" />
      <span className="min-w-0 grow basis-40">{t(`databaseWorkspace.recoveryHold.${hold}`)}</span>
      <Button variant="outline" size="sm" onClick={() => requestOpenPanel("archive")}>
        {t("notices.app.recoveryBlockedDatabases.openArchive")}
      </Button>
    </NoticeShell>
  )
}
