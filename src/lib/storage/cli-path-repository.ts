import { type CliPathError, type CliPathSettingsStatus, type CliPathStatus } from "../bindings"
import { commands } from "./ordered-commands"
import { callCommand, type Result } from "./ipc-result"
export type { CliPathSettingsStatus, CliPathStatus }

/** A failed change of the `amby` command; the code is turned into text by the interface. */
export class CliPathOperationError extends Error {
  constructor(readonly code: CliPathError) {
    super(code)
    this.name = "CliPathOperationError"
  }
}

/** Putting the bundled `amby` command on PATH (Settings → General). Absent in the browser. */
export interface CliPathPort {
  available: boolean
  status(): Promise<CliPathSettingsStatus>
  install(): Promise<CliPathStatus>
  remove(): Promise<CliPathStatus>
}

const call = <T>(command: Promise<Result<T, CliPathError>>) =>
  callCommand(command, (error) => new CliPathOperationError(error ?? "failed"))

const unavailable = async (): Promise<never> => {
  throw new CliPathOperationError("unavailable")
}

export function createCliPathPort(native: boolean): CliPathPort {
  if (!native)
    return { available: false, status: unavailable, install: unavailable, remove: unavailable }
  return {
    available: true,
    status: () => call(commands.cliPathStatus()),
    install: () => call(commands.cliPathInstall()),
    remove: () => call(commands.cliPathRemove()),
  }
}
