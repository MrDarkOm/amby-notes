import { type StartOverOptions, type StartOverRefusal, type StartOverReport } from "../bindings"
import { commands } from "./ordered-commands"
import { callCommand, type Result } from "./ipc-result"

export type { StartOverOptions, StartOverRefusal, StartOverReport }

export class StartOverRefusalError extends Error {
  constructor(readonly code: StartOverRefusal) {
    super(code)
    this.name = "StartOverRefusalError"
  }
}

export interface StartOverPort {
  available: boolean
  startOver(options: StartOverOptions): Promise<StartOverReport>
}

const call = (command: Promise<Result<StartOverReport, StartOverRefusal>>) =>
  callCommand(command, (error) => new StartOverRefusalError(error ?? "busy"))

const unavailable = async (): Promise<never> => {
  throw new StartOverRefusalError("appDataUnavailable")
}

function createStartOverPort(native: boolean): StartOverPort {
  if (!native) return { available: false, startOver: unavailable }
  return {
    available: true,
    startOver: (options) => call(commands.startOver(options)),
  }
}

export function resolveStartOverPort(): StartOverPort {
  const native = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window
  return createStartOverPort(native)
}
