import type { Config } from "tailwindcss"

export function buildTailwindUtilities(options: {
  pluginId: string
  content: Config["content"]
}): Promise<string>
