import { defineConfig, normalizePath, runnerImport, type Plugin } from "vite"
import react from "@vitejs/plugin-react"
import { existsSync } from "node:fs"
import { readFile } from "node:fs/promises"
import path from "node:path"
import { buildTailwindUtilities } from "./packages/plugin-api/build-tailwind.mjs"
import {
  resolveDevPluginCheckouts,
  type DevPluginCheckout,
} from "./scripts/dev-plugin-checkouts.mjs"

// @ts-expect-error process is a Node.js global
const host = process.env.TAURI_DEV_HOST

const vendorChunks: Record<string, string[]> = {
  "vendor-ui": [
    "@tanstack/react-virtual",
    "class-variance-authority",
    "clsx",
    "cmdk",
    "lucide-react",
    "next-themes",
    "tailwind-merge",
    "w3c-keyname",
  ],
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
  "vendor-markdown": ["markdown-it", "prosemirror-markdown"],
  "vendor-tauri": ["@tauri-apps/api"],
  "vendor-d3": ["d3-force"],
  "vendor-emoji-core": ["emoji-mart"],
  "vendor-emoji-data": ["@emoji-mart/data"],
}

const DEV_PLUGINS_SPEC = "virtual:amby-dev-plugins"
const DEV_PLUGINS_ID = "\0" + DEV_PLUGINS_SPEC

function devPlugins(checkouts: DevPluginCheckout[]): Plugin {
  const fakeHostImporter = path.join(import.meta.dirname, "__amby_dev_plugin_importer__.ts")
  const checkoutPrefixes = checkouts.map(({ dir }) => normalizePath(dir) + "/")
  const sources = checkouts.map(({ dir }) => normalizePath(path.join(dir, "src")))

  return {
    name: "amby-dev-plugins",
    enforce: "pre",
    configureServer(server) {
      if (sources.length) server.watcher.add(sources)
    },
    hotUpdate({ file, modules }) {
      if (
        sources.some(
          (dir) =>
            file === dir + "/styles.css" ||
            file === dir + "/theme.css" ||
            (file.startsWith(dir + "/") && /\.tsx?$/.test(file)),
        )
      ) {
        const sourceMap = this.environment.moduleGraph.getModuleById(DEV_PLUGINS_ID)
        if (sourceMap) return [...modules, sourceMap]
      }
    },
    async resolveId(source, importer, options) {
      if (source === DEV_PLUGINS_SPEC) return DEV_PLUGINS_ID

      // Resolve bare npm imports of a checkout against the host node_modules.
      if (
        importer &&
        checkoutPrefixes.some((prefix) => importer.split("?")[0].startsWith(prefix)) &&
        !source.startsWith(".") &&
        !source.startsWith("/") &&
        !source.startsWith("\0") &&
        !source.startsWith("node:") &&
        !source.startsWith("@/") &&
        !path.isAbsolute(source) &&
        source !== "@amby/plugin-api" &&
        !source.startsWith("@amby/plugin-api/")
      ) {
        // A plugin may install packages of its own; React always comes from the host.
        const packageName = source.split("/", source.startsWith("@") ? 2 : 1).join("/")
        const checkout = checkouts.find(({ dir }) => importer.startsWith(normalizePath(dir) + "/"))
        if (
          checkout &&
          !/^react(?:-dom)?$/.test(packageName) &&
          existsSync(path.join(checkout.dir, "node_modules", packageName))
        ) {
          return null
        }
        return this.resolve(source, fakeHostImporter, { ...options, skipSelf: true })
      }
      return null
    },
    async load(id) {
      if (id !== DEV_PLUGINS_ID) return null
      const entries = await Promise.all(
        checkouts.map(async ({ id: pluginId, dir, entry, name, version, author, tokens }) => {
          const sourceDir = normalizePath(path.join(dir, "src"))
          const stylePath = path.join(sourceDir, "styles.css")
          const themePath = path.join(sourceDir, "theme.css")
          try {
            const themeCss = existsSync(themePath) ? await readFile(themePath, "utf8") : undefined
            const [utilities, styles] = await Promise.all([
              buildTailwindUtilities({
                pluginId,
                themeCss,
                content: [sourceDir + "/**/*.{ts,tsx}", "!" + sourceDir + "/**/*.test.{ts,tsx}"],
              }),
              existsSync(stylePath) ? readFile(stylePath, "utf8") : "",
            ])
            return `[${JSON.stringify(pluginId)}, { load: () => import(${JSON.stringify(normalizePath(entry))}), style: ${JSON.stringify(utilities + styles)}, tokens: ${JSON.stringify(tokens)}, metadata: ${JSON.stringify({ id: pluginId, name, version, author })} }]`
          } catch (error) {
            this.warn(`[amby-dev-plugins] Skipping "${pluginId}": ${(error as Error).message}`)
            return null
          }
        }),
      )
      return `export const devPlugins = new Map([${entries.filter(Boolean).join(",")}])\n`
    },
  }
}

/** The Android build explains a system web view that is too old instead of staying black. */
function oldWebViewScreen(): Plugin {
  const fileName = "old-webview.js"
  return {
    name: "amby-old-webview-screen",
    apply: "build",
    async generateBundle() {
      // Loaded here and not imported above, so that the texts stay out of every other build.
      const { module } = await runnerImport<{ oldWebViewScript: () => string }>(
        path.resolve(import.meta.dirname, "src/lib/old-webview-screen.ts"),
      )
      this.emitFile({ type: "asset", fileName, source: module.oldWebViewScript() })
    },
    // A classic script after #root runs before the application modules, which are deferred.
    transformIndexHtml: () => [{ tag: "script", attrs: { src: `/${fileName}` }, injectTo: "body" }],
  }
}

export default defineConfig(({ command }) => {
  const checkouts =
    command === "serve" ? resolveDevPluginCheckouts(import.meta.dirname, process.env) : []
  return {
    plugins: [
      react(),
      devPlugins(checkouts),
      // @ts-expect-error process is a Node.js global
      process.env.TAURI_ENV_PLATFORM === "android" && oldWebViewScreen(),
    ],
    define: {
      "import.meta.env.AMBY_SHELL_PLATFORM": JSON.stringify(
        // @ts-expect-error process is a Node.js global
        process.env.TAURI_ENV_PLATFORM ?? "",
      ),
      "import.meta.env.VITE_AMBY_RELEASE_TAG": JSON.stringify(
        // @ts-expect-error process is a Node.js global
        process.env.AMBY_RELEASE_TAG ?? "",
      ),
    },
    resolve: {
      // Packages installed in a plugin checkout must use this React, not look for their own.
      dedupe: ["react", "react-dom"],
      alias: [
        {
          find: "@amby/plugin-api/testing",
          replacement: path.resolve(
            import.meta.dirname,
            "./src/components/workspace/plugins/plugin-api-testing.ts",
          ),
        },
        {
          find: "@amby/plugin-api",
          replacement: path.resolve(
            import.meta.dirname,
            "./src/components/workspace/plugins/plugin-api-runtime.ts",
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
          if (url.includes("vendor-xyflow") || url.includes("canvas-editor")) {
            return false
          }
          return true
        },
      },
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: Object.entries(vendorChunks).map(([name, packages]) => ({
              name,
              priority: name === "vendor-ui" ? 10 : 0,
              test: (id: string) => packages.some((pkg) => id.includes(`/node_modules/${pkg}/`)),
            })),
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
        allow: [import.meta.dirname, ...checkouts.map(({ dir }) => dir)],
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
