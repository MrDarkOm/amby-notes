import type { WhatsNewTexts } from "./types"

const texts: WhatsNewTexts = {
  "0.1.10": {
    summary:
      "A plugin store, 11 new languages and a refreshed look. Amby is also faster with large vaults.",
    notice: {
      title: "The Workshop is now a separate plugin.",
      text: "Download it once. Your files are still in the vault.",
    },
    plugins: {
      title: "Plugins from the store",
      text: [
        "Official and community plugins install in one click and can update automatically. You can also add your own from a ZIP or GitHub.",
        "If something breaks, safe mode turns plugins off without removing them.",
      ],
    },
    themes: {
      title: "A new look",
      text: "The colours are calmer, and a theme editor offers 18 primary colours.",
    },
    languages: {
      title: "11 more languages",
    },
    groups: [
      {
        title: "Writing and databases",
        items: [
          "Type `/` → Date to insert today’s date, and `==text==` to highlight.",
          "Task board: status, assignee, labels and dependencies.",
          "Database pages open at the full width of the window.",
        ],
      },
      {
        title: "Interface",
        items: [
          "Bookmarks and files share one area, and you can reorder or hide its sections.",
          "Middle-click opens a file, link or tag in a new tab.",
          "Search in Settings finds what you need even with a typo.",
        ],
      },
      {
        title: "Command line and AI",
        items: [
          "Help in English and Russian, clear errors and completion.",
          "Before a change, the AI shows exactly what will be different.",
        ],
      },
      {
        title: "Fixes",
        items: [
          "Windows: shortcuts work on any keyboard layout, and saving retries when a file is briefly locked.",
          "Undo brings back moves, renames and deletions, and leaves files that appeared later alone.",
          "Changes made with the mouse alone always reach the file.",
        ],
      },
    ],
  },
  "0.1.9": {
    summary:
      "Notes can be split into pages. The Workshop gets a chapter board, scenes and mentions by name. The AI suggests edits as cards that you approve and can undo.",
  },
  "0.1.8": {
    summary:
      "The Workshop is rebuilt: one folder per vault, characters and places linked to stories, and a plot held together by anchors and arcs.",
  },
}

export default texts
