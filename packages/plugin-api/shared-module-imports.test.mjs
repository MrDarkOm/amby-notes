// @vitest-environment node
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { build } from "vite"
import { afterEach, beforeEach, expect, it } from "vitest"
import { sharedModuleImports } from "./shared-module-imports.mjs"

let dir

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "amby-shared-imports-"))
})
afterEach(() => rm(dir, { recursive: true, force: true }))

async function load(files) {
  for (const [name, text] of Object.entries(files)) await writeFile(path.join(dir, name), text)
  const [{ output }] = await build({
    configFile: false,
    root: dir,
    logLevel: "silent",
    plugins: [sharedModuleImports()],
    build: {
      write: false,
      lib: { entry: path.join(dir, "index.js"), formats: ["es"], fileName: () => "index.js" },
      rolldownOptions: { output: { codeSplitting: false } },
    },
  })
  globalThis.__AMBY_SHARED_MODULES__ = { react: { version: "host" } }
  try {
    return await import(
      /* @vite-ignore */ `data:text/javascript,${encodeURIComponent(output[0].code)}`
    )
  } finally {
    delete globalThis.__AMBY_SHARED_MODULES__
  }
}

it("gives the React of the app to a bundled library that requires it", async () => {
  const plugin = await load({
    "library.cjs": `module.exports = { react: require("react").version }`,
    "index.js": `import library from "./library.cjs"\nexport const used = library.react`,
  })
  expect(plugin.used).toBe("host")
})

it("accepts a dynamic import that ends up inside the same file", async () => {
  const plugin = await load({
    "later.js": `import { version } from "react"\nexport const used = version`,
    "index.js": `export const run = () => import("./later.js").then((part) => part.used)`,
  })
  expect(await plugin.run()).toBe("host")
})
