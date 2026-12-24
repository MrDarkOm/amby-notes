import type { StorageError } from "@/lib/bindings"
import { desktopOperationError, typedOperationError } from "./operation-error"

/** Tagged result union returned by `tauri-specta` commands in `ErrorHandlingMode::Result`. */
export type Result<T, E> = { status: "ok"; data: T } | { status: "error"; error: E }

/** Convert the generated Specta `Result` union into the Promise contract used
 * by storage callers. Transport exceptions are deliberately left untouched.
 * A command that sends a typed `StorageError` gives its category by code; a bare
 * string goes through the anchored fallback in `operation-error.ts`. */
export function unwrapCommandResult<T>(result: Result<T, string | StorageError>): T {
  if (result.status === "ok") return result.data
  throw typeof result.error === "string"
    ? desktopOperationError(result.error)
    : typedOperationError(result.error)
}

export async function unwrapCommand<T>(
  command: Promise<Result<unknown, string | StorageError>>,
): Promise<T> {
  return unwrapCommandResult(await command) as T
}

/** Run a command of a port that has its own error class. `failure` makes that error from the refusal,
 * or from `null` when the call itself broke. */
export async function callCommand<T, E>(
  command: Promise<Result<T, E>>,
  failure: (error: E | null) => Error,
): Promise<T> {
  let result: Result<T, E>
  try {
    result = await command
  } catch {
    throw failure(null)
  }
  if (result.status === "ok") return result.data
  throw failure(result.error)
}
