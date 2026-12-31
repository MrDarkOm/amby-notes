import { spawn, spawnSync } from "node:child_process"
import console from "node:console"
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import process from "node:process"
import { setTimeout } from "node:timers"

// Test-only entry, never distribute. Opens the real application on a disposable vault and runs the
// fixed steps of tests/native/task-board-ui.ts (New -> Database -> Task board, a card, a drag, a
// change from the command line, dark, the smallest window). The page asks this script to take a
// screenshot after each step; this script makes the one change from the command line. Nothing is
// read from a file and run. It needs an unlocked screen for the screenshots, which are taken on
// macOS only; elsewhere the steps and their checks run without them.
// Usage: node scripts/run-native-task-board.mjs [en|ru]
const language = process.argv[2] === "ru" ? "ru" : "en"
const root = path.resolve(`.release-evidence/native-task-board-${language}-${Date.now()}`)
const vault = path.join(root, "Smoke A")
const screens = path.join(root, "screens")
const names =
  language === "ru"
    ? { folder: "Задачи", status: "Статус", review: "На проверке" }
    : { folder: "Tasks", status: "Status", review: "Review" }

await mkdir(screens, { recursive: true })
await writeFile(path.join(root, ".native-ui-profile"), "amby-native-ui-v1", { flag: "wx" })
await mkdir(path.join(root, ".app-data"))
await mkdir(vault)
await writeFile(path.join(vault, "Lifecycle.md"), "# Smoke A\n\nInitial saved content.\n")
await writeFile(path.join(vault, "director-config.json"), JSON.stringify({ language }))
await writeFile(path.join(vault, "shot-ack.json"), JSON.stringify({ step: 0 }))
// Without this the first-run screen waits for a person and no vault opens.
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
console.log(`Native task board profile: ${root}`)

async function run(command, args, env = process.env) {
  const child = spawn(command, args, { env, stdio: "inherit" })
  const code = await new Promise((resolve, reject) => {
    child.once("error", reject)
    child.once("exit", resolve)
  })
  if (code !== 0) throw new Error(`${command} exited ${code}`)
}
const dist = ".release-evidence/native-task-board-dist"
await run(process.execPath, [
  "node_modules/vite/bin/vite.js",
  "build",
  "--config",
  "tests/native/vite.task-board-ui.config.ts",
])
await copyFile(path.join(dist, "tests/native/task-board-ui.html"), path.join(dist, "index.html"))
// The step "cli-set" runs target/debug/amby; `cargo run` below builds only the application.
await run("cargo", ["build", "--locked", "-p", "amby-cli"])

const app = spawn(
  "cargo",
  [
    "run",
    "--manifest-path",
    "src-tauri/Cargo.toml",
    "--features",
    "native-contract,tauri/custom-protocol",
  ],
  {
    env: {
      ...process.env,
      AMBY_NATIVE_UI_ROOT: root,
      TAURI_CONFIG: JSON.stringify({
        build: { devUrl: null, frontendDist: `../${dist}` },
      }),
    },
    stdio: "inherit",
  },
)

// The window of a process this script started, never another Amby on the machine.
function descendants(pid) {
  const table = spawnSync("ps", ["-axo", "pid=,ppid="], { encoding: "utf8" })
    .stdout.split("\n")
    .map((line) => line.trim().split(/\s+/))
    .filter((pair) => pair.length === 2)
  const children = table.filter(([, parent]) => parent === String(pid)).map(([child]) => child)
  return children.flatMap((child) => [child, ...descendants(child)])
}
function capture(file) {
  if (process.platform !== "darwin") return false
  // Only processes this script started: the signing wrapper, then the application.
  const pids = [String(app.pid), ...descendants(app.pid)]
  for (const pid of pids) {
    const id = spawnSync("swift", ["scripts/native-window-id.swift", pid], {
      encoding: "utf8",
    }).stdout.trim()
    if (id) return spawnSync("screencapture", ["-x", "-o", `-l${id}`, file]).status === 0
  }
  return false
}
function cli(args) {
  const binary = path.resolve("target/debug/amby")
  return spawnSync(binary, ["--vault", vault, ...args], {
    env: { ...process.env, AMBY_APP_DATA_DIR: path.join(root, ".app-data") },
    encoding: "utf8",
  })
}

function clipboard() {
  const [command, args] =
    process.platform === "win32"
      ? [
          "powershell",
          [
            "-NoProfile",
            "-Command",
            "[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-Clipboard -Raw",
          ],
        ]
      : ["pbpaste", []]
  const result = spawnSync(command, args, {
    env: { ...process.env, LC_CTYPE: "UTF-8" },
    encoding: "utf8",
  })
  return result.stdout ?? ""
}
// Only the processes this script started. On Windows, ending `cargo` leaves the application open.
function stopApp() {
  if (process.platform === "win32") {
    if (app.exitCode === null) spawnSync("taskkill", ["/pid", String(app.pid), "/t", "/f"])
    return
  }
  spawnSync("pkill", ["-P", String(app.pid)])
  app.kill()
}

const outsideRow = path.join(vault, names.folder, "Outside row.md")
const outsideText =
  '---\r\namby-id: 01J00000000000000000000099\r\namby-title: "Outside row"\r\n---\r\nWritten by another program.\r\n'
let outsideSeen = false
const stateFile = path.join(vault, "shot-state.json")
let handled = 0
let failure = null
let finished = false
let done = false
app.once("exit", () => {
  finished ||= true
})
const deadline = Date.now() + 15 * 60 * 1000
while (!finished && Date.now() < deadline) {
  await new Promise((resolve) => setTimeout(resolve, 300))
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
  if (state.name === "done") {
    done = true
    break
  }
  handled = state.step
  await new Promise((resolve) => setTimeout(resolve, 400))
  const file = path.join(screens, `${String(state.step).padStart(2, "0")}-${state.name}.png`)
  const shotTaken = capture(file)
  const noShot =
    process.platform === "darwin"
      ? "NO SHOT (is the screen locked?)"
      : "no screenshot on this system"
  console.log(`${shotTaken ? "shot" : noShot} ${state.step} ${state.name}`)
  if (state.name === "cli-set") {
    const result = cli([
      "--json",
      "db",
      "set",
      names.folder,
      "Fix the helmet",
      names.status,
      names.review,
    ])
    console.log(`amby db set: exit ${result.status} ${(result.stdout ?? "").trim().slice(0, 200)}`)
    if (result.status !== 0) {
      failure = result.error
        ? `the command line did not start: ${result.error.message}`
        : `the command line refused: ${result.stdout} ${result.stderr}`
      break
    }
  }
  if (state.name === "outside-row") {
    // Another program adds a page without a status line (CRLF, no Status key at all).
    await writeFile(outsideRow, outsideText)
  }
  if (state.name !== "outside-row" && outsideSeen) {
    if ((await readFile(outsideRow, "utf8")) !== outsideText) {
      failure = "the file of the outside row was rewritten"
      break
    }
  }
  outsideSeen ||= state.name === "outside-row"
  if (state.name === "guide-copied") {
    const printed = cli(["db", "guide", names.folder]).stdout
    const copied = clipboard()
    console.log(`clipboard: ${copied.length} characters, db guide: ${printed.length}`)
    // The Windows clipboard holds CRLF line ends.
    const lines = (text) => text.replaceAll("\r\n", "\n").trim()
    if (printed.length === 0 || lines(copied) !== lines(printed)) {
      failure = "the clipboard is not what amby db guide prints"
      break
    }
  }
  await writeFile(path.join(vault, "shot-ack.json"), JSON.stringify({ step: state.step }))
}
stopApp()
if (failure || !done) {
  console.error(`Native task board check FAILED: ${failure ?? "timed out"}`)
  process.exit(1)
}
console.log(`Native task board check passed. Screenshots: ${screens}`)
