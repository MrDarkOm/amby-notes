import { logger } from "@/lib/logger"
import { getDatabaseAgentGuide } from "@/lib/storage"

import { useAppNoticesStore } from "../notices/use-app-notices-store"
import { useDatabaseStore } from "./database-store"

/**
 * "Copy instructions for an agent": the text the backend makes (the one `amby db guide` prints) goes to the
 * clipboard as it is. An instant action, so a success says nothing (docs/notices.md, section 2.1). A failure
 * is one warning in the notification centre, in words; nothing was changed, and the cause goes to the log.
 */
export async function copyDatabaseAgentGuide(databaseId: string): Promise<boolean> {
  try {
    const generation = useDatabaseStore.getState().vaultGeneration
    if (generation === null) throw new Error("no vault generation")
    const guide = await getDatabaseAgentGuide(databaseId, generation)
    await navigator.clipboard.writeText(guide.text)
    return true
  } catch (error) {
    logger.warn("database.agent_guide_copy_failed", { databaseId, error: String(error) })
    useAppNoticesStore.getState().post({
      id: "database-agent-guide-failed",
      level: "warning",
      titleKey: "databaseWorkspace.agentGuideFailed",
      lineKey: "notices.app.nothingChanged",
    })
    return false
  }
}
