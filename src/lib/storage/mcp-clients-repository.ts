import { type McpClient, type McpClientError, type McpClientStatus } from "../bindings"
import { commands } from "./ordered-commands"
import { callCommand, type Result } from "./ipc-result"
export type { McpClient, McpClientStatus }

/** A failed connection of an AI client; the code is turned into text by the interface. */
export class McpClientOperationError extends Error {
  constructor(readonly code: McpClientError) {
    super(code)
    this.name = "McpClientOperationError"
  }
}

/** Connecting the open vault to Claude Code, Codex or Cursor as an MCP server. Absent in the browser. */
export interface McpClientsPort {
  available: boolean
  status(): Promise<McpClientStatus[]>
  connect(client: McpClient, vault: string, write: boolean): Promise<McpClientStatus>
  disconnect(client: McpClient): Promise<McpClientStatus>
}

const call = <T>(command: Promise<Result<T, McpClientError>>) =>
  callCommand(command, (error) => new McpClientOperationError(error ?? "failed"))

const unavailable = async (): Promise<never> => {
  throw new McpClientOperationError("failed")
}

export function createMcpClientsPort(native: boolean): McpClientsPort {
  if (!native)
    return { available: false, status: unavailable, connect: unavailable, disconnect: unavailable }
  return {
    available: true,
    status: () => call(commands.mcpClientsStatus()),
    connect: (client, vault, write) => call(commands.mcpClientConnect(client, vault, write)),
    disconnect: (client) => call(commands.mcpClientDisconnect(client)),
  }
}
