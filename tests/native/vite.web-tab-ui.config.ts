import { defineConfig } from "vite"
import react from "@vitejs/plugin-react"
import path from "node:path"

// The page of the native check of the web tab (scripts/run-native-web-tab.mjs): the whole
// application plus a fixed list of steps. It has its own output folder, so it never replaces the
// other native builds.
const root = path.resolve(import.meta.dirname, "../..")
const devPlugins = "virtual:amby-dev-plugins"
export default defineConfig({
  root,
  plugins: [
    react(),
    {
      name: "native-web-tab-no-dev-plugins",
      resolveId: (id) => (id === devPlugins ? "\0" + id : undefined),
      load: (id) => (id === "\0" + devPlugins ? "export const devPlugins = new Map()" : undefined),
    },
  ],
  resolve: { alias: { "@": path.join(root, "src") } },
  build: {
    outDir: ".release-evidence/native-web-tab-dist",
    emptyOutDir: true,
    rollupOptions: { input: path.join(root, "tests/native/web-tab-ui.html") },
  },
})
