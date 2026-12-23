import { Mark } from "@tiptap/core"

export const AmbyHighlight = Mark.create({
  name: "highlight",
  // Open outside marks that cover the same range, including links.
  priority: 1010,

  parseHTML() {
    return [{ tag: "mark" }]
  },

  renderHTML() {
    return ["mark", 0]
  },

  addKeyboardShortcuts() {
    return {
      "Mod-Shift-h": () => this.editor.commands.toggleMark(this.name),
    }
  },
})
