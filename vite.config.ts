import { defineConfig } from "vite"
import react from "@vitejs/plugin-react"
import path from "node:path"

// @ts-expect-error process is a Node.js global
const host = process.env.TAURI_DEV_HOST

const vendorChunks: Record<string, string[]> = {
  "vendor-tiptap": [
    "@tiptap/core",
    "@tiptap/react",
    "@tiptap/starter-kit",
    "@tiptap/extension-image",
    "@tiptap/extension-placeholder",
    "@tiptap/extension-table",
    "@tiptap/extension-task-item",
    "@tiptap/extension-task-list",
    "@tiptap/suggestion",
    "@tiptap/extension-bubble-menu",
    "@tiptap/extension-link",
  ],
  "vendor-codemirror-core": ["@codemirror/commands", "@codemirror/state", "@codemirror/view"],
  "vendor-codemirror-language": ["@codemirror/lang-markdown", "@codemirror/language"],
  "vendor-react": ["react", "react-dom", "scheduler"],
  "vendor-radix": ["@radix-ui"],
  "vendor-i18n": ["i18next", "react-i18next"],
  "vendor-state": ["zustand"],
  "vendor-ui": [
    "@tanstack/react-virtual",
    "class-variance-authority",
    "clsx",
    "cmdk",
    "lucide-react",
    "next-themes",
    "tailwind-merge",
  ],
  "vendor-markdown": ["markdown-it", "prosemirror-markdown"],
  "vendor-tauri": ["@tauri-apps/api"],
  "vendor-d3": ["d3-force"],
  "vendor-emoji-core": ["emoji-mart"],
  "vendor-emoji-data": ["@emoji-mart/data"],
}

const DEV_CREATIVE_SOURCE = path.resolve(
  import.meta.dirname,
  "src/lib/modules/host/dev-creative-source.ts",
)
const PROD_CREATIVE_VIRTUAL_ID = "\0amby-dev-creative-prod-stub"

function excludeDevCreativeInBuild() {
  return {
    name: "amby-exclude-dev-creative-in-build",
    enforce: "pre" as const,
    resolveId(source: string, importer: string | undefined) {
      const cleanSource = source.split("?")[0]
      if (
        cleanSource === "@/lib/modules/host/dev-creative-source" ||
        cleanSource === "@/lib/modules/host/dev-creative-source.ts" ||
        cleanSource === DEV_CREATIVE_SOURCE ||
        `${cleanSource}.ts` === DEV_CREATIVE_SOURCE
      ) {
        return PROD_CREATIVE_VIRTUAL_ID
      }
      if (importer && cleanSource.startsWith(".")) {
        const resolved = path.resolve(path.dirname(importer.split("?")[0]), cleanSource)
        if (resolved === DEV_CREATIVE_SOURCE || `${resolved}.ts` === DEV_CREATIVE_SOURCE) {
          return PROD_CREATIVE_VIRTUAL_ID
        }
      }
      return null
    },
    load(id: string) {
      if (id === PROD_CREATIVE_VIRTUAL_ID) {
        return "export async function loadDevCreativeModuleDefinition() { return null }\n"
      }
      return null
    },
  }
}

export default defineConfig(async ({ command }) => ({
  plugins: [react(), ...(command === "build" ? [excludeDevCreativeInBuild()] : [])],
  define: {
    "import.meta.env.VITE_AMBY_RELEASE_TAG": JSON.stringify(
      // @ts-expect-error process is a Node.js global
      process.env.AMBY_RELEASE_TAG ?? "",
    ),
  },
  resolve: {
    alias: [
      {
        find: "@amby/plugin-api/testing",
        replacement: path.resolve(
          import.meta.dirname,
          "./src/lib/modules/host/plugin-api-testing.ts",
        ),
      },
      {
        find: "@amby/plugin-api",
        replacement: path.resolve(
          import.meta.dirname,
          "./src/lib/modules/host/plugin-api-runtime.ts",
        ),
      },
      { find: "@", replacement: path.resolve(import.meta.dirname, "./src") },
    ],
  },
  build: {
    // Keep a useful warning threshold while allowing the deliberately split
    // rich-editor vendor chunks.
    chunkSizeWarningLimit: 1800,
    modulePreload: {
      filter(url) {
        if (
          url.includes("vendor-excalidraw") ||
          url.includes("vendor-xyflow") ||
          url.includes("sketch-editor") ||
          url.includes("canvas-editor")
        ) {
          return false
        }
        return true
      },
    },
    rollupOptions: {
      output: {
        manualChunks(id) {
          for (const [chunk, packages] of Object.entries(vendorChunks)) {
            if (packages.some((pkg) => id.includes(`/node_modules/${pkg}/`))) return chunk
          }
          return undefined
        },
      },
    },
  },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // Agent worktrees live inside the project folder: a build or a test run in one of
      // them must not reload the window of the application running from this checkout.
      // The folders are named from this checkout's own root: a worktree's path itself goes
      // through `.claude` or `.worktrees`, and a pattern matching them anywhere would stop
      // the application started from a worktree from seeing any change at all.
      ignored: [
        "**/src-tauri/**",
        `${path.resolve(import.meta.dirname, ".claude")}/**`,
        `${path.resolve(import.meta.dirname, ".worktrees")}/**`,
      ],
    },
  },
}))
