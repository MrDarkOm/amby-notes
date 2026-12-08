import { defineConfig, type Plugin } from "vite"
import react from "@vitejs/plugin-react"
import { existsSync } from "node:fs"
import { readFile } from "node:fs/promises"
import path from "node:path"
import { buildTailwindUtilities } from "./packages/plugin-api/build-tailwind.mjs"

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
const DEV_CREATIVE_VIRTUAL_SPEC = "virtual:amby-dev-creative"
const DEV_CREATIVE_STYLE_VIRTUAL_SPEC = "virtual:amby-dev-creative-style"
const PROD_CREATIVE_VIRTUAL_ID = "\0amby-dev-creative-prod-stub"
const ABSENT_CREATIVE_VIRTUAL_ID = "\0amby-dev-creative-absent"
const ABSENT_CREATIVE_STYLE_VIRTUAL_ID = "\0amby-dev-creative-style-absent"
const DEV_CREATIVE_STYLE_VIRTUAL_ID = "\0amby-dev-creative-style"

function resolveDevCreativeCheckout(): {
  dir: string
  entry: string
} | null {
  // @ts-expect-error process is a Node.js global
  const envDir = (process.env.AMBY_CREATIVE_DIR ?? "").trim()
  const dir = envDir
    ? path.resolve(import.meta.dirname, envDir)
    : path.resolve(import.meta.dirname, "../AmbyNotes-CreativeWorkshop")
  const entry = path.join(dir, "src/creative-module.tsx")
  if (!existsSync(entry)) return null
  return { dir, entry }
}

function devCreativePlugin(
  command: "build" | "serve",
  checkout: ReturnType<typeof resolveDevCreativeCheckout>,
): Plugin {
  const fakeHostImporter = path.join(import.meta.dirname, "__amby_dev_creative_importer__.ts")
  const checkoutPrefix = checkout ? checkout.dir + path.sep : null
  const sourceDir = checkout && path.join(checkout.dir, "src")
  const stylePath = sourceDir && path.join(sourceDir, "styles.css")

  return {
    name: "amby-dev-creative-source",
    enforce: "pre",
    configureServer(server) {
      if (sourceDir) server.watcher.add(sourceDir)
    },
    hotUpdate({ file, modules }) {
      if (
        file !== stylePath &&
        !(sourceDir && file.startsWith(sourceDir + path.sep) && /\.tsx?$/.test(file))
      ) {
        return
      }
      const styleModule = this.environment.moduleGraph.getModuleById(DEV_CREATIVE_STYLE_VIRTUAL_ID)
      if (styleModule) return [...modules, styleModule]
    },
    async resolveId(source, importer, options) {
      const cleanSource = source.split("?")[0]
      if (command === "build") {
        if (cleanSource === DEV_CREATIVE_VIRTUAL_SPEC) {
          return ABSENT_CREATIVE_VIRTUAL_ID
        }
        if (cleanSource === DEV_CREATIVE_STYLE_VIRTUAL_SPEC) {
          return ABSENT_CREATIVE_STYLE_VIRTUAL_ID
        }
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
      }

      // Dev server: map `virtual:amby-dev-creative` to the sibling plugin checkout when present.
      if (cleanSource === DEV_CREATIVE_VIRTUAL_SPEC) {
        return checkout ? checkout.entry : ABSENT_CREATIVE_VIRTUAL_ID
      }
      if (cleanSource === DEV_CREATIVE_STYLE_VIRTUAL_SPEC) {
        return checkout ? DEV_CREATIVE_STYLE_VIRTUAL_ID : ABSENT_CREATIVE_STYLE_VIRTUAL_ID
      }

      // Resolve bare npm imports from the external plugin checkout against this repo's node_modules.
      if (
        checkoutPrefix &&
        importer &&
        importer.split("?")[0].startsWith(checkoutPrefix) &&
        !source.startsWith(".") &&
        !source.startsWith("/") &&
        !source.startsWith("\0") &&
        !source.startsWith("node:") &&
        !source.startsWith("@/") &&
        source !== "@amby/plugin-api" &&
        !source.startsWith("@amby/plugin-api/")
      ) {
        return this.resolve(source, fakeHostImporter, { ...options, skipSelf: true })
      }
      return null
    },
    async load(id) {
      if (id === PROD_CREATIVE_VIRTUAL_ID) {
        return (
          "export async function loadDevCreativeSource() { return null }\n" +
          "export async function loadDevCreativeModuleDefinition() { return null }\n"
        )
      }
      if (id === ABSENT_CREATIVE_VIRTUAL_ID) {
        return "export const CREATIVE_MODULE_DEFINITION = null\n"
      }
      if (id === ABSENT_CREATIVE_STYLE_VIRTUAL_ID) {
        return "export default ''\n"
      }
      if (id === DEV_CREATIVE_STYLE_VIRTUAL_ID && sourceDir && stylePath) {
        const [utilities, styles] = await Promise.all([
          buildTailwindUtilities({
            pluginId: "amby.creative",
            content: [
              path.join(sourceDir, "**/*.{ts,tsx}"),
              "!" + path.join(sourceDir, "**/*.test.{ts,tsx}"),
            ],
          }),
          existsSync(stylePath) ? readFile(stylePath, "utf8") : "",
        ])
        return `export default ${JSON.stringify(utilities + styles)}\n`
      }
      return null
    },
  }
}

export default defineConfig(async ({ command }) => {
  const devCreativeCheckout = command === "serve" ? resolveDevCreativeCheckout() : null
  return {
    plugins: [react(), devCreativePlugin(command, devCreativeCheckout)],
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
      fs: {
        allow: [import.meta.dirname, ...(devCreativeCheckout ? [devCreativeCheckout.dir] : [])],
      },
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
  }
})
