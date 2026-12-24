// Colors of the Excalidraw editor. The file imports nothing: it leaves the app with the editor.

/** The background a drawing has when its file names none. */
export const EXCALIDRAW_DEFAULT_BG = "#ffffff"

/** Colors written into a new card. They are data of the drawing, so they do not follow the theme. */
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
