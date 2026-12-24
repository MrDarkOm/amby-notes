import i18n from "@/lib/i18n"
import { PluginApiError } from "./plugin-error"

export interface PluginAiModel {
  id: string
  label: string
  /** The model runs on this computer or the local network. */
  local: boolean
  /** The model used when a request names none. */
  isDefault: boolean
}

export interface PluginAiMessage {
  role: "user" | "assistant"
  content: string
}

export interface PluginAiChatOptions {
  messages: PluginAiMessage[]
  system?: string
  /** An ID from `listModels`; the person's own default model when omitted. */
  modelId?: string
  /** Receives each piece of the answer as it arrives. */
  onToken?: (delta: string) => void
  signal?: AbortSignal
}

export type PluginAiErrorCode =
  | "disabled"
  | "unavailable"
  | "noModel"
  | "cancelled"
  | "missingCredential"
  | "invalidConfiguration"
  | "providerRejected"
  | "invalidResponse"
  | "agentBoundary"
  | "network"
  | "requestFailed"

/** `message` is localized text for the person; branch on `code`. */
export class PluginAiError extends PluginApiError<PluginAiErrorCode> {
  constructor(code: PluginAiErrorCode, message: string) {
    super(code, message)
    this.name = "PluginAiError"
  }
}

export interface PluginAiApi {
  /** Whether the person keeps the AI module on. */
  isEnabled: () => boolean
  listModels: () => Promise<PluginAiModel[]>
  /** Resolves with the whole answer; rejects with an error whose `code` is a `PluginAiErrorCode`. */
  chat: (options: PluginAiChatOptions) => Promise<string>
}

/** What the workspace provides. Endpoints and keys never pass through this contract. */
export interface PluginAiService {
  listModels: () => Promise<PluginAiModel[]>
  chat: (options: PluginAiChatOptions & { signal: AbortSignal }) => Promise<string>
}

interface PluginAiGate {
  requirePermission: () => void
  isEnabled: () => boolean
  getService: () => PluginAiService | null
  /** Aborted when the plugin is turned off. */
  lifetime: AbortSignal
}

export function createPluginAiApi(gate: PluginAiGate): PluginAiApi {
  const service = (): PluginAiService => {
    gate.requirePermission()
    if (gate.lifetime.aborted) {
      throw new PluginAiError("cancelled", i18n.t("ai.errors.cancelled"))
    }
    if (!gate.isEnabled()) throw new PluginAiError("disabled", i18n.t("ai.moduleOff"))
    const current = gate.getService()
    if (!current) throw new PluginAiError("unavailable", i18n.t("ai.unavailable"))
    return current
  }
  return {
    isEnabled: () => gate.isEnabled(),
    listModels: async () => service().listModels(),
    chat: async ({ signal, ...request }) => {
      const current = service()
      const controller = new AbortController()
      const abort = () => controller.abort()
      if (signal?.aborted) abort()
      signal?.addEventListener("abort", abort, { once: true })
      gate.lifetime.addEventListener("abort", abort, { once: true })
      try {
        return await current.chat({ ...request, signal: controller.signal })
      } finally {
        signal?.removeEventListener("abort", abort)
        gate.lifetime.removeEventListener("abort", abort)
      }
    },
  }
}
