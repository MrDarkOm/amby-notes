// macOS screening only. Never distribute the test binary or its synthetic profiles.
import { setTimeout, clearTimeout } from "node:timers"
import { execFileSync, spawn } from "node:child_process"
import { copyFile, mkdir, mkdtemp, readFile, stat, writeFile } from "node:fs/promises"
import path from "node:path"
import process from "node:process"
import console from "node:console"
import { build } from "vite"

const metrics = ["shell", "editable", "picker", "source", "type", "warm", "rssKiB", "bytes"]
const count = Number(process.argv[2] ?? 5)
if (process.platform !== "darwin" || !Number.isSafeInteger(count) || count < 1 || count > 100) {
  throw new Error("Run on macOS with 1–100 samples per build")
}
await mkdir("target", { recursive: true })
const base = await mkdtemp(path.resolve("target/startup-"))
console.log("Disposable results", base)

async function compile(variant) {
  const outDir = path.join(base, variant)
  await build({
    plugins:
      variant === "auto"
        ? [
            {
              name: "startup-automatic-splitting",
              enforce: "post",
              config(config) {
                delete config.build.rollupOptions.output.manualChunks
              },
            },
          ]
        : [],
    build: { outDir, manifest: true, emptyOutDir: true },
  })
  execFileSync(process.execPath, ["scripts/measure-startup.mjs", outDir], { stdio: "inherit" })
  await build({
    configFile: false,
    build: {
      outDir,
      emptyOutDir: false,
      lib: {
        entry: path.resolve("tests/native/startup-probe.mjs"),
        formats: ["es"],
        fileName: () => "startup-probe.js",
      },
    },
  })
  const htmlPath = path.join(outDir, "index.html")
  const html = await readFile(htmlPath, "utf8")
  await writeFile(
    htmlPath,
    html.replace("</body>", '<script type="module" src="/startup-probe.js"></script></body>'),
  )
  const target = path.resolve(process.env.CARGO_TARGET_DIR ?? "target")
  const env = {
    ...process.env,
    AMBY_DEV_SIGN: "0",
    TAURI_CONFIG: JSON.stringify({
      build: { devUrl: null, frontendDist: path.relative("src-tauri", outDir) },
    }),
  }
  // Save each test binary before Cargo builds the next variant.
  execFileSync(
    "cargo",
    [
      "build",
      "--locked",
      "-p",
      "amby-notes",
      "--features",
      "native-contract,tauri/custom-protocol",
    ],
    { env, stdio: "inherit" },
  )
  const exe = path.join(base, "profile-" + variant)
  await copyFile(path.join(target, "debug/amby-notes"), exe)
  return exe
}

async function sample(variant, exe) {
  const root = await mkdtemp(path.join(base, "profile-"))
  const vault = path.join(root, "Smoke")
  await mkdir(vault)
  await mkdir(path.join(root, ".app-data"))
  await writeFile(path.join(root, ".native-ui-profile"), "amby-native-ui-v1")
  await writeFile(
    path.join(root, ".app-data/settings.json"),
    JSON.stringify({
      schemaVersion: 1,
      prefs: {
        language: "en",
        onboarding: { completed: true, starter: "standard", syncOfferPending: false },
        whatsNew: { seenVersion: null },
      },
    }),
  )
  await writeFile(
    path.join(root, ".app-data/workspaces.json"),
    JSON.stringify({
      schemaVersion: 1,
      recent: [{ id: "smoke", name: "Smoke", path: vault }],
      lastOpened: vault,
    }),
  )
  await writeFile(
    path.join(vault, "StartupFixture.md"),
    "# StartupFixture\n\nInitial saved content.\n",
  )
  const bytes = (await stat(exe)).size
  const start = Date.now()
  const child = spawn(exe, [], {
    env: { ...process.env, AMBY_NATIVE_UI_ROOT: root, AMBY_NATIVE_TIMING: "1" },
    stdio: ["ignore", "pipe", "pipe"],
  })

  return new Promise((resolve, reject) => {
    let output = ""
    let result
    const timeout = setTimeout(() => {
      child.kill()
      reject(new Error("Native startup probe timed out"))
    }, 32000)
    child.on("error", (error) => {
      clearTimeout(timeout)
      reject(error)
    })
    child.stderr.resume()
    child.stdout.on("data", (data) => {
      output += data
      const found = output.match(/AMBY_STARTUP=(.*)\n/)
      if (!found || result) return
      try {
        const values = JSON.parse(found[1])
        if (!values.ok) throw new Error("Native probe failed at " + values.failed)
        const rssKiB = Number(
          execFileSync("ps", ["-o", "rss=", "-p", String(child.pid)], { encoding: "utf8" }).trim(),
        )
        if (!(rssKiB > 0)) throw new Error("Missing host RSS")
        for (const key of ["shell", "editable"]) values[key] -= start
        const measurement = { ...values, variant, start, bytes, rssKiB }
        for (const key of metrics) {
          if (!Number.isFinite(measurement[key]) || measurement[key] < 0)
            throw new Error("Invalid sample for " + key)
        }
        if (values.shell > values.editable || values.editable > 32000)
          throw new Error("Invalid process launch clock")
        result = measurement
      } catch (error) {
        reject(error)
      } finally {
        child.kill()
      }
    })
    child.on("close", (code) => {
      clearTimeout(timeout)
      if (result) resolve(result)
      else reject(new Error("Native process exited without a sample: " + code))
    })
  })
}

const variants = ["manual", "auto"]
const binaries = {}
for (const variant of variants) binaries[variant] = await compile(variant)
const samples = []
for (let index = 0; index < count; index++) {
  for (const variant of index % 2 ? [...variants].reverse() : variants) {
    const value = await sample(variant, binaries[variant])
    console.log("Sample", JSON.stringify(value))
    samples.push(value)
    await writeFile(path.join(base, "samples.json"), JSON.stringify(samples, null, 2))
  }
}
for (const variant of variants) {
  const rows = samples.filter((row) => row.variant === variant)
  const medians = {}
  const p95 = {}
  for (const key of metrics) {
    const sorted = rows.map((row) => row[key]).sort((a, b) => a - b)
    if (count >= 20) p95[key] = sorted[Math.ceil(count * 0.95) - 1]
    medians[key] = (sorted[Math.floor((count - 1) / 2)] + sorted[Math.floor(count / 2)]) / 2
  }
  console.log("Median", variant, JSON.stringify(medians))
  if (count >= 20) console.log("p95", variant, JSON.stringify(p95))
}
