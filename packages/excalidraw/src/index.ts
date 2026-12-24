import { defineSketchModule } from "../../../src/components/workspace/sketch/sketch-definition"

// Amby reads this file at every start; the editor is read when the first drawing opens.
export default defineSketchModule((api) => api.package.load("editor.js"))
