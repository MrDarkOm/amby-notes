export type TailwindContentEntry = string | { raw: string; extension?: string }

export type TailwindContent = TailwindContentEntry[] | { files: TailwindContentEntry[] }

export function buildTailwindUtilities(options: {
  pluginId: string
  content: TailwindContent
}): Promise<string>
