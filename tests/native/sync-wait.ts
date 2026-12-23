// The native peer checks use elapsed time for deadlines. Wall time is diagnostic only,
// since it can advance by minutes between polls on a sleeping host.
import type { VaultSyncStatus } from "@/lib/bindings"

export async function waitUntil<T>(
  what: string,
  find: () => T | null | undefined | false | Promise<T | null | undefined | false>,
  {
    ms = 90_000,
    intervalMs = 100,
    context,
    retryErrors = false,
  }: {
    ms?: number
    intervalMs?: number
    context?: () => string
    retryErrors?: boolean
  } = {},
): Promise<T> {
  const started = performance.now()
  const wall = Date.now()
  let errors = 0
  for (let polls = 1; ; polls++) {
    try {
      const result = await find()
      if (result) return result as T
    } catch (error) {
      if (!retryErrors) throw error
      errors++
    }
    const elapsed = Math.round(performance.now() - started)
    if (elapsed >= ms) {
      throw new Error(
        `Timed out waiting for ${what}. polls=${polls} errors=${errors} elapsed=${elapsed}ms wall=${Date.now() - wall}ms ${context?.() ?? ""}`,
      )
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs))
  }
}

type Status = Pick<VaultSyncStatus, "enabled" | "phase" | "lastSyncMs" | "last">
interface StatusSource {
  vaultStatus(): Promise<Status>
  onVaultStatus(listener: (status: Status) => void): Promise<() => void>
}

// Subscribe before the write so a subsequent empty pass cannot erase a successful
// upload between polls. The opposite peer still checks the actual file contents.
export async function waitForUpload(
  source: StatusSource,
  what: string,
  write: () => Promise<unknown>,
) {
  let uploaded = false
  let armed = false
  let events = 0
  const previous = new Set<number>()
  function observe(status: Status) {
    const stamp = status.lastSyncMs
    if (stamp === null) return
    if (!armed) previous.add(stamp)
    else if (
      status.enabled &&
      status.phase === "idle" &&
      !previous.has(stamp) &&
      (status.last?.uploaded ?? 0) > 0
    ) {
      uploaded = true
    }
  }

  const stop = await source.onVaultStatus((status) => {
    events++
    observe(status)
  })
  try {
    observe(await source.vaultStatus())
    armed = true
    await write()
    await waitUntil(
      what,
      async () => {
        if (!uploaded) observe(await source.vaultStatus())
        return uploaded
      },
      { intervalMs: 150, retryErrors: true, context: () => `statusEvents=${events}` },
    )
  } finally {
    stop()
  }
}
