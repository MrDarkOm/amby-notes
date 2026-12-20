import type { RenameOutcome } from "@/lib/modules/host/panel-types"
export type { RenameOutcome } from "@/lib/modules/host/panel-types"

/** The line to show under the name field, or nothing when the rename did not fail. */
export function renameFailureText(outcome: RenameOutcome | void): string | null {
  return outcome && outcome.status === "failed" ? outcome.text : null
}
