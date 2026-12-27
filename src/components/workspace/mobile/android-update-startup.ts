import { useAndroidUpdateStore } from "@/lib/android-update-store"
import { useNoticeJournalStore } from "@/lib/notices/use-notice-journal-store"
import type { UpdateChannelPref } from "../app-config"
import { useAppNoticesStore } from "../notices/use-app-notices-store"
import { useMobileShellStore } from "./use-mobile-shell-store"

export const UPDATE_NOTICE_ID = "app-update"
const STARTUP_CHECK_TIMEOUT_MS = 10_000

/**
 * The check at start: says once, quietly, that a newer version exists. It downloads nothing and
 * nothing waits for it.
 */
export async function checkForUpdateOnStart(channel: UpdateChannelPref): Promise<void> {
  const outcome = await useAndroidUpdateStore.getState().check(channel, STARTUP_CHECK_TIMEOUT_MS)
  if (outcome === "failed") {
    useNoticeJournalStore.getState().record({
      kind: "updateFailed",
      level: "info",
      subject: "automatic",
      params: {},
    })
  }
  const version = useAndroidUpdateStore.getState().update?.version
  if (outcome !== "found" || !version) return
  useAppNoticesStore.getState().post({
    id: UPDATE_NOTICE_ID,
    level: "warning",
    titleKey: "notices.app.updateAvailable.title",
    params: { version },
    lineKey: "notices.app.updateAvailable.line",
    action: {
      labelKey: "notices.app.updateAvailable.open",
      busy: false,
      run: async () => useMobileShellStore.getState().openSettings("about"),
    },
  })
}
