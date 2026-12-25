import type { ExternalError } from "../bindings"

/** Why something outside the notes was not opened; `Unavailable` is the browser version's own answer. */
export type ExternalOpenErrorCode = ExternalError["code"] | "Unavailable"

/** A refusal to open, show, save or fetch something outside the notes. The detail may name a file: logs only. */
export class ExternalOpenError extends Error {
  constructor(
    readonly code: ExternalOpenErrorCode,
    readonly detail = "",
  ) {
    super(code)
    this.name = "ExternalOpenError"
  }
}

/** The error of a desktop command; `null` when the call itself broke. */
export function externalOpenError(error: ExternalError | null): ExternalOpenError {
  return error
    ? new ExternalOpenError(error.code, error.detail)
    : new ExternalOpenError("OpenFailed")
}
