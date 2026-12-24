import { StorageOperationError } from "./operation-error"
import { DatabaseOperationError } from "./database-types"
import { ProjectOperationError } from "./project-types"

// What the browser cannot do at all is refused with the error of its domain. `StoragePort` still
// checks the arguments of the callers.
export type Refusal = (...request: unknown[]) => Promise<never>

export const refuseDatabase =
  (message: string, code?: string): Refusal =>
  async () => {
    throw new DatabaseOperationError("failed", message, code)
  }

export const refuseProject =
  (message: string): Refusal =>
  async () => {
    throw new ProjectOperationError("failed", message)
  }

export const refuseStorage =
  (message: string): Refusal =>
  async () => {
    throw new StorageOperationError("operationFailed", message)
  }
