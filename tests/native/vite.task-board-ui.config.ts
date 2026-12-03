import { defineConfig } from "vite"
import react from "@vitejs/plugin-react"
import path from "node:path"

// The page of the native check of the task board (scripts/run-native-task-board.mjs): the whole
// application plus a fixed list of steps. It has its own output folder, so it never replaces the
// other native builds.
const root = path.resolve(import.meta.dirname, "../..")
export default defineConfig({
  root,
  plugins: [react()],
  resolve: { alias: { "@": path.join(root, "src") } },
  build: {
    outDir: ".release-evidence/native-task-board-dist",
    emptyOutDir: true,
    rollupOptions: { input: path.join(root, "tests/native/task-board-ui.html") },
  },
})
