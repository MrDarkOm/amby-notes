import {
  commands,
  type StartOverOptions,
  type StartOverRefusal,
  type StartOverReport,
} from "../bindings"
import type { Result } from "./ipc-result"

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

async function call(
  request: Promise<Result<StartOverReport, StartOverRefusal>>,
): Promise<StartOverReport> {
  let result: Result<StartOverReport, StartOverRefusal>
  try {
    result = await request
  } catch {
    throw new StartOverRefusalError("busy")
  }
  if (result.status === "ok") return result.data
  throw new StartOverRefusalError(result.error)
}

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
