import { spawn, spawnSync } from "node:child_process"
import console from "node:console"
import { createServer } from "node:http"
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import process from "node:process"
import { setTimeout } from "node:timers"

// Test-only entry, never distribute. Opens the real application on a disposable vault and runs the
// steps of tests/native/web-tab-ui.ts against a page served on the loopback interface, which only
// this harness build accepts. It reads the memory of the processes it started at the steps that ask
// for it. Nothing is read from a file and run.
// Usage: node scripts/run-native-web-tab.mjs
const root = path.resolve(`.release-evidence/native-web-tab-${Date.now()}`)
const vault = path.join(root, "Smoke A")
const screens = path.join(root, "screens")
await mkdir(screens, { recursive: true })
await writeFile(path.join(root, ".native-ui-profile"), "amby-native-ui-v1", { flag: "wx" })
await mkdir(path.join(root, ".app-data"))
await mkdir(vault)
await writeFile(path.join(vault, "Lifecycle.md"), "# Smoke A\n\nInitial saved content.\n")
await writeFile(path.join(vault, "Secret.txt"), "vault secret\n")
await writeFile(path.join(vault, "shot-ack.json"), JSON.stringify({ step: 0 }))
await writeFile(
  path.join(root, ".app-data", "settings.json"),
  JSON.stringify({
    schemaVersion: 1,
    prefs: {
      onboarding: { completed: true, starter: "standard", syncOfferPending: false },
      whatsNew: { seenVersion: null },
    },
  }),
)
await writeFile(
  path.join(root, ".app-data", "workspaces.json"),
  JSON.stringify({
    schemaVersion: 1,
    recent: [{ id: "Smoke A", name: "Smoke A", path: vault }],
    lastOpened: vault,
  }),
)

const hits = []
let port = 0
const page = (title, extra = "") =>
  `<!doctype html><meta charset="utf-8"><title>${title}</title>` +
  `<body style="background:#1d6fd1;color:#fff;font:20px sans-serif;margin:24px">` +
  `<h1>${title}</h1><a id="next" href="/second">next</a> ` +
  `<a id="download" href="/file.bin" download>file</a>${extra}`
const server = createServer((request, response) => {
  hits.push({ host: request.headers.host, url: request.url })
  const send = (status, type, body, headers = {}) => {
    response.writeHead(status, { "content-type": type, "cache-control": "no-store", ...headers })
    response.end(body)
  }
  if (request.url === "/redirect-local")
    send(302, "text/plain", "", { location: `http://localhost:${port}/secret` })
  else if (request.url === "/file.bin") send(200, "application/octet-stream", "0123456789")
  else if (request.url === "/second") send(200, "text/html", page("Second page"))
  else if (request.url === "/auto-popup")
    send(
      200,
      "text/html",
      page(
        "Auto popup",
        `<script>` +
          `window.__autoPopup = String(window.open("/second"));` +
          `window.open("file:///etc/hosts");` +
          `window.open("http://localhost:${port}/secret");` +
          `setTimeout(() => { window.__timerPopup = String(window.open("/second")); }, 100);` +
          `</script>`,
      ),
    )
  else if (request.url?.startsWith("/heavy")) {
    // A page of an ordinary size: text, boxes and some script data.
    const rows = "<p>Lorem ipsum dolor sit amet, consectetur adipiscing elit.</p>".repeat(1500)
    send(200, "text/html", page(`Heavy ${request.url}`, rows))
  } else send(200, "text/html", page("First page"))
})
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
port = server.address().port
const origin = `http://127.0.0.1:${port}`
await writeFile(path.join(vault, "director-config.json"), JSON.stringify({ origin }))
console.log(`Native web tab profile: ${root}`)

async function run(command, args, env = process.env) {
  const child = spawn(command, args, { env, stdio: "inherit" })
  const code = await new Promise((resolve, reject) => {
    child.once("error", reject)
    child.once("exit", resolve)
  })
  if (code !== 0) throw new Error(`${command} exited ${code}`)
}
const dist = ".release-evidence/native-web-tab-dist"
await run(process.execPath, [
  "node_modules/vite/bin/vite.js",
  "build",
  "--config",
  "tests/native/vite.web-tab-ui.config.ts",
])
await copyFile(path.join(dist, "tests/native/web-tab-ui.html"), path.join(dist, "index.html"))
const features = ["--features", "native-contract,tauri/custom-protocol"]
const environment = {
  ...process.env,
  AMBY_NATIVE_UI_ROOT: root,
  AMBY_NATIVE_WEB_ORIGIN: origin,
  AMBY_NATIVE_KEEP_VISIBLE: "1",
  TAURI_CONFIG: JSON.stringify({ build: { devUrl: null, frontendDist: `../${dist}` } }),
}
await run("cargo", ["build", "--manifest-path", "src-tauri/Cargo.toml", ...features], environment)

const webKitProcesses = () =>
  spawnSync("ps", ["-axo", "pid=,comm="], { encoding: "utf8" })
    .stdout.split("\n")
    .map((line) => line.trim().match(/^(\d+)\s+(.*)$/u))
    .filter((match) => match?.[2].includes("com.apple.WebKit"))
    .map((match) => ({ pid: match[1], name: path.basename(match[2]) }))
const before = new Set(webKitProcesses().map((process) => process.pid))
const app = spawn("cargo", ["run", "--manifest-path", "src-tauri/Cargo.toml", ...features], {
  env: environment,
  stdio: "inherit",
})

function descendants(pid) {
  const table = spawnSync("ps", ["-axo", "pid=,ppid="], { encoding: "utf8" })
    .stdout.split("\n")
    .map((line) => line.trim().split(/\s+/))
    .filter((pair) => pair.length === 2)
  const children = table.filter(([, parent]) => parent === String(pid)).map(([child]) => child)
  return children.flatMap((child) => [child, ...descendants(child)])
}
const ownProcesses = () => [String(app.pid), ...descendants(app.pid)]
function capture(file) {
  for (const pid of ownProcesses()) {
    const id = spawnSync("swift", ["scripts/native-window-id.swift", pid, "any"], {
      encoding: "utf8",
    }).stdout.trim()
    if (id) return spawnSync("screencapture", ["-x", "-o", `-l${id}`, file]).status === 0
  }
  return false
}
function footprint(pid) {
  const output = spawnSync("footprint", ["-p", String(pid)], { encoding: "utf8" }).stdout
  const match = output?.match(/Footprint:\s*([\d.]+)\s*(KB|MB|GB)/u)
  if (!match) return null
  const scale = { KB: 1 / 1024, MB: 1, GB: 1024 }[match[2]]
  return Math.round(Number(match[1]) * scale * 10) / 10
}
/** The application and the WebKit helpers that appeared since it started. */
function memory(label) {
  const own = ownProcesses()
    .map((pid) => ({ pid, name: "application tree" }))
    .concat(webKitProcesses().filter((process) => !before.has(process.pid)))
  const processes = own.map((process) => ({ ...process, mb: footprint(process.pid) }))
  const total = processes.reduce((sum, process) => sum + (process.mb ?? 0), 0)
  return { label, totalMb: Math.round(total), processes }
}

const measurements = []
const stateFile = path.join(vault, "shot-state.json")
let handled = 0
let failure = null
let done = false
let exited = false
app.once("exit", () => {
  exited = true
})
const deadline = Date.now() + 10 * 60 * 1000
while (!exited && Date.now() < deadline) {
  await new Promise((resolve) => setTimeout(resolve, 200))
  let state
  try {
    state = JSON.parse(await readFile(stateFile, "utf8"))
  } catch {
    continue
  }
  if (state.step === handled) continue
  if (state.name === "failed") {
    failure = state.message
    break
  }
  if (state.name === "report") {
    await writeFile(path.join(root, "report.json"), state.message)
    console.log(state.message)
    const { failures } = JSON.parse(state.message)
    if (failures.length > 0) failure = `failed checks: ${failures.join(", ")}`
    done = true
  }
  handled = state.step
  if (state.name.startsWith("memory-")) {
    await new Promise((resolve) => setTimeout(resolve, 4000))
    const measured = memory(state.name)
    measurements.push(measured)
    console.log(JSON.stringify(measured))
  } else if (state.name !== "report") {
    await new Promise((resolve) => setTimeout(resolve, 600))
    const file = path.join(screens, `${String(state.step).padStart(2, "0")}-${state.name}.png`)
    console.log(`${capture(file) ? "shot" : "NO SHOT"} ${state.step} ${state.name}`)
  }
  await writeFile(path.join(vault, "shot-ack.json"), JSON.stringify({ step: state.step }))
}
// The last step quits the application itself: the process must end on its own.
for (let waited = 0; done && !exited && waited < 100; waited += 1) {
  await new Promise((resolve) => setTimeout(resolve, 200))
}
if (!exited) {
  spawnSync("pkill", ["-P", String(app.pid)])
  app.kill()
}
server.close()
const note = await readFile(path.join(vault, "Lifecycle.md"), "utf8")
const summary = {
  quitByItself: exited,
  unsavedEditSavedOnQuit: note.includes("typed just before quitting"),
  requestsForLocalhost: hits.filter((hit) => hit.host?.startsWith("localhost")),
  measurements,
}
await writeFile(path.join(root, "summary.json"), JSON.stringify(summary, null, 2))
console.log(JSON.stringify({ ...summary, measurements: undefined }))
if (
  failure ||
  !done ||
  !summary.quitByItself ||
  !summary.unsavedEditSavedOnQuit ||
  summary.requestsForLocalhost.length > 0
) {
  console.error(`Native web tab check FAILED: ${failure ?? "see the summary"}`)
  process.exit(1)
}
console.log(`Native web tab check passed. Evidence: ${root}`)
