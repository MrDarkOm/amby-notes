import { defineConfig } from "vite"
import react from "@vitejs/plugin-react"
import path from "node:path"

// The page of the native check of the task board (scripts/run-native-task-board.mjs): the whole
// application plus a fixed list of steps. It has its own output folder, so it never replaces the
// other native builds.
const root = path.resolve(import.meta.dirname, "../..")
const devPlugins = "virtual:amby-dev-plugins"
export default defineConfig({
  root,
  plugins: [
    react(),
    {
      name: "native-task-board-no-dev-plugins",
      resolveId: (id) => (id === devPlugins ? "\0" + id : undefined),
      load: (id) => (id === "\0" + devPlugins ? "export const devPlugins = new Map()" : undefined),
    },
  ],
  resolve: { alias: { "@": path.join(root, "src") } },
  build: {
    outDir: ".release-evidence/native-task-board-dist",
    emptyOutDir: true,
    rollupOptions: { input: path.join(root, "tests/native/task-board-ui.html") },
  },
})
