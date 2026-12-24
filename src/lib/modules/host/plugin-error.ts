/** Codes shared by the capabilities of the plugin API. `api.ai` adds its own (`PluginAiErrorCode`). */
export type PluginApiErrorCode =
  | "permissionDenied"
  | "notFound"
  | "alreadyExists"
  | "invalidArgument"
  | "unavailable"
  | "cancelled"
  | "timeout"
  | "network"
  | "tooLarge"
  | "failed"

/** What the plugin API throws. Branch on `code`; it stays the same between versions. */
export class PluginApiError<Code extends string = PluginApiErrorCode> extends Error {
  constructor(
    readonly code: Code,
    message: string,
  ) {
    super(message)
    this.name = "PluginApiError"
  }
}
