import * as storage from "@/lib/storage"

/** The rows changed since the page of this cursor was read: the query starts over. */
export function isStaleCursor(error: unknown): boolean {
  return (
    error instanceof storage.DatabaseOperationError &&
    (error.code === "staleCursor" || error.reason === "stale_cursor")
  )
}
