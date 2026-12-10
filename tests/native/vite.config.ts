import { defineConfig } from "vite"
import path from "node:path"

const root = path.resolve(import.meta.dirname, "../..")
const devPlugins = "virtual:amby-dev-plugins"
export default defineConfig({
  root,
  plugins: [
    {
      name: "native-contract-no-dev-plugins",
      resolveId: (id) => (id === devPlugins ? "\0" + id : undefined),
      load: (id) => (id === "\0" + devPlugins ? "export const devPlugins = new Map()" : undefined),
    },
  ],
  resolve: { alias: { "@": path.join(root, "src") } },
  build: {
    outDir: ".release-evidence/native-dist",
    emptyOutDir: true,
    rollupOptions: { input: path.join(root, "tests/native/index.html") },
  },
})
