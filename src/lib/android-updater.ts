// The Android side of an update: download on the person's word, save the text, then hand the file to
// Android, which asks the person itself. Native code checks the feed, the network and the file.
import { flushEditingWindows } from "@/lib/flush-all-windows"
import { errorType, logger } from "@/lib/logger"
import * as updaterPort from "@/lib/storage/updater-port"
import {
  calculateDownloadPercent,
  UpdateFlushError,
  type AvailableAppUpdate,
  type UpdateChannelPref,
  type UpdateInstallProgress,
} from "./app-updater"

const STATUS_POLL_MS = 1000

/** Why an update stopped, as the code of the native side; never shown as it is. */
export class AndroidUpdateError extends Error {
  constructor(readonly code: string) {
    super(code)
    this.name = "AndroidUpdateError"
  }
}

type Answer<T> = { status: "ok"; data: T } | { status: "error"; error: string }

async function answer<T>(request: Promise<Answer<T>>): Promise<T> {
  const result = await request
  if (result.status === "error") throw new AndroidUpdateError(result.error)
  return result.data
}

/** Every edit is in its file or in a recovery draft, or the update stops (SAVE-04). */
async function saveText(): Promise<void> {
  let saved = false
  try {
    saved = await flushEditingWindows()
  } catch (error) {
    logger.warn("updater.flush_failed", { errorType: errorType(error) })
  }
  if (!saved) {
    logger.warn("updater.install_skipped", { failureCode: "FlushFailed" })
    throw new UpdateFlushError()
  }
}

async function install(
  isCancelled: () => boolean,
  allowMobileData: boolean,
  onProgress?: (progress: UpdateInstallProgress) => void,
): Promise<void> {
  const stopIfCancelled = () => {
    if (isCancelled()) throw new AndroidUpdateError("cancelled")
  }
  onProgress?.({ phase: "downloading", percent: null })
  await answer(
    updaterPort.downloadAndroidUpdate(allowMobileData, ({ received, total }) =>
      onProgress?.({ phase: "downloading", percent: calculateDownloadPercent(received, total) }),
    ),
  )
  stopIfCancelled()
  await saveText()
  stopIfCancelled()
  let status = await answer(updaterPort.installAndroidUpdate())
  for (;;) {
    stopIfCancelled()
    if (status === "success") {
      onProgress?.({ phase: "restarting" })
      return
    }
    if (status !== "installing" && status !== "confirm") {
      // `idle` is a session that is gone without a result.
      throw new AndroidUpdateError(status === "idle" ? "cancelled" : status)
    }
    onProgress?.({ phase: status === "confirm" ? "confirming" : "installing" })
    await new Promise((resolve) => setTimeout(resolve, STATUS_POLL_MS))
    stopIfCancelled()
    // The next question may open the confirmation window: save once more before it does.
    if (status === "installing") {
      try {
        await saveText()
      } catch (error) {
        await updaterPort.abandonAndroidUpdateInstall()
        throw error
      }
    }
    status = await answer(updaterPort.androidUpdateInstallStatus())
  }
}

export async function checkAndroidUpdate(
  channel: UpdateChannelPref,
  timeoutMs: number,
): Promise<AvailableAppUpdate | null> {
  const found = await answer(updaterPort.checkAndroidUpdate(channel, timeoutMs))
  if (!found) return null
  let cancelled = false
  return {
    currentVersion: found.currentVersion,
    version: found.version,
    notes: found.notes || null,
    install: async (onProgress, options) => {
      cancelled = false
      try {
        await install(() => cancelled, options?.allowMobileData ?? false, onProgress)
      } catch (error) {
        if (error instanceof AndroidUpdateError) {
          logger.warn("updater.install_failed", { failureCode: error.code })
        }
        throw error
      }
    },
    cancel: async () => {
      cancelled = true
      await updaterPort.cancelAndroidUpdate()
      await updaterPort.abandonAndroidUpdateInstall()
    },
    close: async () => {},
  }
}
