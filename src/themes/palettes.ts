/** All editable application color palettes live here, outside components. */

export const ACCENT_HEX = {
  violet: "#8b5cf6",
  sky: "#0ea5e9",
  teal: "#14b8a6",
  emerald: "#10b981",
  amber: "#f59e0b",
  rose: "#f43f5e",
} as const

/**
 * The dots that mark a story arc in the text tree. Mid-tone hues that read on the light and the
 * dark theme alike; an arc takes the same one every time (`arcColor`, by its note ID).
 */
export const ARC_COLORS = [
  "#3b82f6",
  "#ef4444",
  "#10b981",
  "#f59e0b",
  "#8b5cf6",
  "#ec4899",
  "#14b8a6",
  "#f97316",
] as const

/** Colours offered in turn to a new colour group of the link graph. */
export const GRAPH_GROUP_COLORS = [
  "#e0c95f",
  "#e57373",
  "#64b5f6",
  "#81c784",
  "#ba68c8",
  "#ffb74d",
] as const

export const ICON_PICKER_COLORS = [
  "#64748b",
  "#ef4444",
  "#f97316",
  "#eab308",
  "#22c55e",
  "#0ea5e9",
  "#6366f1",
  "#a855f7",
  "#ec4899",
] as const

export const EDITOR_TEXT_COLORS = [
  "#ef4444",
  "#f97316",
  "#eab308",
  "#22c55e",
  "#06b6d4",
  "#3b82f6",
  "#a855f7",
  "#f472b6",
  "#e5e7eb",
] as const

/** Theme-aware previews for the portable text colors stored in Markdown. */
export const EDITOR_TEXT_COLOR_PREVIEWS = {
  light: [
    "#dc2626",
    "#c2410c",
    "#a16207",
    "#15803d",
    "#0e7490",
    "#2563eb",
    "#7e22ce",
    "#be185d",
    "#6b7280",
  ],
  dark: EDITOR_TEXT_COLORS,
} as const

export const EDITOR_BACKGROUND_COLORS = [
  "#7f1d1d",
  "#7c2d12",
  "#713f12",
  "#14532d",
  "#164e63",
  "#1e3a8a",
  "#4c1d95",
  "#831843",
  "#3f3f46",
] as const

/** Theme-aware previews for the portable background colors stored in Markdown. */
export const EDITOR_BACKGROUND_COLOR_PREVIEWS = {
  light: [
    "#fca5a5",
    "#fdba74",
    "#fde047",
    "#86efac",
    "#67e8f9",
    "#93c5fd",
    "#d8b4fe",
    "#f9a8d4",
    "#cbd5e1",
  ],
  dark: EDITOR_BACKGROUND_COLORS,
} as const

export const CALLOUT_SWATCHES: ReadonlyArray<{ id: string; color?: string }> = [
  { id: "teal", color: "rgba(20, 184, 166, 0.45)" },
  { id: "orange", color: "rgba(245, 158, 11, 0.55)" },
  { id: "blue", color: "rgba(14, 165, 233, 0.55)" },
  { id: "green", color: "rgba(34, 197, 94, 0.55)" },
  { id: "red", color: "rgba(239, 68, 68, 0.55)" },
  { id: "purple", color: "rgba(168, 85, 247, 0.55)" },
  { id: "zinc", color: "rgba(113, 113, 122, 0.55)" },
  { id: "none" },
]

export const BLOCK_TEXT_COLORS: ReadonlyArray<{ id: string; color: string | null }> = [
  { id: "red", color: "#ef4444" },
  { id: "orange", color: "#f59e0b" },
  { id: "green", color: "#22c55e" },
  { id: "blue", color: "#3b82f6" },
  { id: "purple", color: "#a855f7" },
  { id: "pink", color: "#ec4899" },
  { id: "zinc", color: "#a1a1aa" },
  { id: "clear", color: null },
]

export const THEME_PREVIEW_FALLBACK = {
  dark: { background: "#09090b", surface: "#18181b", border: "#3f3f46" },
  light: { background: "#f8fafc", surface: "#ffffff", border: "#d4d4d8" },
} as const

export const CANVAS_UI_COLORS = {
  fallbackAccent: "#52525b",
  backgroundDots: "#3f3f46",
  minimapMask: "rgba(0,0,0,0.6)",
  minimapNode: "#52525b",
} as const

export const CANVAS_UI_THEME_COLORS = {
  dark: {
    backgroundDots: "#3f3f46",
    minimapMask: "rgba(0,0,0,0.6)",
    minimapNode: "#52525b",
    guideLine: "#38bdf8",
  },
  light: {
    backgroundDots: "#cbd5e1",
    minimapMask: "rgba(240,240,240,0.6)",
    minimapNode: "#94a3b8",
    guideLine: "#0284c7",
  },
} as const

/** Obsidian Canvas numeric colors; kept here so every editable color is centralized. */
export const OBSIDIAN_CANVAS_PRESET_COLORS: Record<string, string> = {
  "1": "#e93147",
  "2": "#ec7500",
  "3": "#e0ac00",
  "4": "#08b94e",
  "5": "#00bfbc",
  "6": "#7852ee",
}

export const SKETCH_UI_CARD_COLORS = {
  dark: {
    textCardStroke: "#ffffff",
    textCardBackground: "#1e1e1e",
    noteCardStroke: "#ffffff",
    noteCardBackground: "#121212",
  },
  light: {
    textCardStroke: "#1e1e1e",
    textCardBackground: "#ffffff",
    noteCardStroke: "#1e1e1e",
    noteCardBackground: "#ffffff",
  },
} as const

export const EXCALIDRAW_DEFAULT_BG = "#ffffff"

/** Colors offered for Select, Multi-select and Status options; the stored value is the hex. */
export const DATABASE_OPTION_COLORS = [
  { id: "gray", hex: "#94a3b8" },
  { id: "red", hex: "#ef4444" },
  { id: "orange", hex: "#f97316" },
  { id: "amber", hex: "#f59e0b" },
  { id: "green", hex: "#22c55e" },
  { id: "teal", hex: "#14b8a6" },
  { id: "blue", hex: "#3b82f6" },
  { id: "purple", hex: "#8b5cf6" },
  { id: "pink", hex: "#ec4899" },
] as const

/** The names an option colour can have (docs/sync-plan.md, З63); `gray` is also the colour of a value that is not an option. */
export const OPTION_COLOR_NAMES = [
  "gray",
  "brown",
  "orange",
  "yellow",
  "green",
  "blue",
  "purple",
  "pink",
  "red",
] as const

export type OptionColorName = (typeof OPTION_COLOR_NAMES)[number]

/** The chip of an option: background and text for the light and for the dark theme. */
export const OPTION_COLOR_SHADES: Record<
  OptionColorName,
  { light: { bg: string; fg: string }; dark: { bg: string; fg: string } }
> = {
  gray: { light: { bg: "#e3e2e0", fg: "#37352f" }, dark: { bg: "#454b4e", fg: "#e6e6e4" } },
  brown: { light: { bg: "#eee0da", fg: "#442a1e" }, dark: { bg: "#8a5d44", fg: "#fbece5" } },
  orange: { light: { bg: "#fadec9", fg: "#5c3b23" }, dark: { bg: "#9c5b2b", fg: "#fdebd9" } },
  yellow: { light: { bg: "#fdecc8", fg: "#402c1b" }, dark: { bg: "#8f7425", fg: "#fcf2d3" } },
  green: { light: { bg: "#dbeddb", fg: "#1c3829" }, dark: { bg: "#3f7455", fg: "#e1f3e6" } },
  blue: { light: { bg: "#d3e5ef", fg: "#183347" }, dark: { bg: "#3a6f95", fg: "#e0eefa" } },
  purple: { light: { bg: "#e8deee", fg: "#412454" }, dark: { bg: "#7a58a0", fg: "#f1e8f8" } },
  pink: { light: { bg: "#f5e0e9", fg: "#4c2337" }, dark: { bg: "#a1486f", fg: "#fae5ee" } },
  red: { light: { bg: "#ffe2dd", fg: "#5d1715" }, dark: { bg: "#a14a47", fg: "#fbe4e1" } },
}

/**
 * The standard themes as small pictures show them. Their files carry no tokens of their own, because
 * they are the base palette (packages/plugin-api/theme.css and tokens/color.css).
 */
export const STANDARD_THEME_PREVIEW = {
  light: {
    "--color-surface": "oklch(97% 0.005 250)",
    "--color-editor-bg": "oklch(99.5% 0.002 250)",
    "--color-line": "oklch(89% 0.008 250)",
    "--color-fg": "oklch(20% 0.015 250)",
    "--color-accent": "oklch(56% 0.21 12)",
  },
  dark: {
    "--color-surface": "oklch(22.5% 0.008 250)",
    "--color-editor-bg": "oklch(17.5% 0.008 250)",
    "--color-line": "oklch(27% 0.008 250)",
    "--color-fg": "oklch(93% 0.006 250)",
    "--color-accent": "oklch(72% 0.17 12)",
  },
} as const
