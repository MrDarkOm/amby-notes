import { AiRequestError, AiUnavailableError, aiChat, aiErrorMessage } from "@/lib/ai"
import i18n from "@/lib/i18n"
import { PluginAiError, type PluginAiService } from "@/lib/modules/host/plugin-ai"
import { newChatModelId } from "../ai/connections"
import {
  activeModel,
  isCliAgentModel,
  isLocalAiModel,
  loadSettings,
  resolveAiConfig,
  type AiModel,
  type AiSettings,
} from "../app-config"

/** Command-line agents answer only inside the AI panel, so plugins are not offered them. */
function pluginModels(ai: AiSettings): AiModel[] {
  return ai.models.filter((model) => !isCliAgentModel(model))
}

function defaultModelId(ai: AiSettings): string | null {
  return newChatModelId(ai) || activeModel(ai)?.id || null
}

function pluginAiError(error: unknown, aborted: boolean): PluginAiError {
  if (aborted) return new PluginAiError("cancelled", i18n.t("ai.errors.cancelled"))
  const code =
    error instanceof AiRequestError
      ? // These two come from the AI panel's vault search only; a plain chat never gets them.
        error.code === "toolsUnsupported" || error.code === "privacyConsentRequired"
        ? "requestFailed"
        : error.code
      : error instanceof AiUnavailableError
        ? "unavailable"
        : "requestFailed"
  return new PluginAiError(code, aiErrorMessage(error))
}

/** Plugins use the person's own AI connections; endpoints and keys stay in the host. */
export const pluginAiService: PluginAiService = {
  async listModels() {
    const { ai } = await loadSettings()
    const chosen = defaultModelId(ai)
    return pluginModels(ai).map((model) => ({
      id: model.id,
      label: model.label || model.model,
      local: isLocalAiModel(model),
      isDefault: model.id === chosen,
    }))
  },
  async chat({ messages, system, modelId, onToken, signal }) {
    const { ai } = await loadSettings()
    const wanted = modelId ?? defaultModelId(ai)
    // A missing model is reported, not replaced: another provider may cost money or be remote.
    const model = pluginModels(ai).find((candidate) => candidate.id === wanted)
    if (!model) throw new PluginAiError("noModel", i18n.t("ai.noModelShort"))
    try {
      return await aiChat(resolveAiConfig(model), messages, { system, onToken, signal })
    } catch (error) {
      throw pluginAiError(error, signal.aborted)
    }
  },
}
