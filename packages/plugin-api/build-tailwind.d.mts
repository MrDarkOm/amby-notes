export type TailwindContentEntry = string | { raw: string; extension?: string }

export type TailwindContent = TailwindContentEntry[] | { files: TailwindContentEntry[] }

export function buildTailwindUtilities(options: {
  pluginId: string
  themeCss?: string
  content: TailwindContent
}): Promise<string>
