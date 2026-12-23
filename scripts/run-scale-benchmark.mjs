#!/usr/bin/env node

/**
 * Time vault open, indexing and queries on generated vaults under target/scale-vaults.noindex/.
 * Spotlight skips a folder with that ending, and `caffeinate` keeps the Mac awake: both spoiled runs.
 * Each phase is one ignored amby-core test in its own process under `/usr/bin/time -l` (macOS).
 *
 * Usage: npm run scale:benchmark -- --sizes 1000,10000 [--profile scale|test] [--phases a,b]
 */
import { spawnSync } from "node:child_process"
import console from "node:console"
import { mkdir, readdir, stat, statfs, writeFile } from "node:fs/promises"
import { join, resolve } from "node:path"
import process from "node:process"
import { fileURLToPath, pathToFileURL } from "node:url"

export const SIZES = [1000, 10000, 50000, 100000]
export const PHASES = [
  "cold_open",
  "warm_open",
  "incremental_1",
  "incremental_100",
  "incremental_2000",
  "folder_rename",
  "search",
  "tree_build",
  "db_query",
]

/** Spotlight does not index a `.noindex` folder; indexing 50k new notes competes with the run. */
export const FIXTURES = "scale-vaults.noindex"

/** The command of one phase. An idle Mac may otherwise sleep inside it, and the wall time counts it. */
export function phaseCommand(binary, phase) {
  return [
    "/usr/bin/caffeinate",
    "-i",
    "/usr/bin/time",
    "-l",
    binary,
    "--exact",
    `scale_bench_tests::${phase}`,
    "--ignored",
    "--nocapture",
    "--test-threads=1",
  ]
}

export function parseArguments(argv) {
  const options = { sizes: [1000, 10000], profile: "scale", phases: PHASES }
  for (let index = 0; index < argv.length; index += 2) {
    const [name, value] = [argv[index], argv[index + 1]]
    if (value === undefined) throw new Error(`${name} needs a value`)
    if (name === "--sizes") {
      options.sizes = value.split(",").map(Number)
      if (!options.sizes.every((size) => SIZES.includes(size)))
        throw new Error(`--sizes takes ${SIZES.join(", ")}`)
    } else if (name === "--profile") {
      if (value !== "scale" && value !== "test") throw new Error("--profile is scale or test")
      options.profile = value
    } else if (name === "--phases") {
      options.phases = value.split(",")
      if (!options.phases.every((phase) => PHASES.includes(phase)))
        throw new Error(`--phases takes ${PHASES.join(", ")}`)
    } else {
      throw new Error(`unknown argument ${name}`)
    }
  }
  return options
}

/** The one `SCALE_JSON=` line; the test runner may have printed the test name before it. */
export function parseScaleLine(stdout) {
  const lines = stdout.split("\n").filter((line) => line.includes("SCALE_JSON="))
  if (lines.length !== 1) throw new Error(`expected one SCALE_JSON line, found ${lines.length}`)
  return JSON.parse(lines[0].slice(lines[0].indexOf("SCALE_JSON=") + "SCALE_JSON=".length))
}

export function parseTimeOutput(stderr) {
  const times = /([\d.]+) real\s+([\d.]+) user\s+([\d.]+) sys/.exec(stderr)
  const rss = /(\d+)\s+maximum resident set size/.exec(stderr)
  if (!times || !rss) throw new Error("/usr/bin/time -l output was not recognised")
  return {
    wallSeconds: Number(times[1]),
    userSeconds: Number(times[2]),
    systemSeconds: Number(times[3]),
    peakRssBytes: Number(rss[1]),
  }
}

export function requiredFreeBytes(sizes) {
  return (sizes.includes(100000) ? 40 : 30) * 1e9
}

async function directoryBytes(path) {
  let total = 0
  for (const entry of await readdir(path, { withFileTypes: true })) {
    const child = join(path, entry.name)
    if (entry.isDirectory()) total += await directoryBytes(child)
    else if (entry.isFile()) total += (await stat(child)).size
  }
  return total
}

function buildTestBinary(root, profile) {
  const built = spawnSync(
    "cargo",
    [
      "test",
      "--locked",
      "--package",
      "amby-core",
      "--lib",
      "--profile",
      profile,
      "--no-run",
      "--message-format=json",
    ],
    { cwd: root, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", 2] },
  )
  if (built.status !== 0) throw new Error("building the test binary failed")
  const artifact = built.stdout
    .split("\n")
    .filter((line) => line.startsWith("{"))
    .map((line) => JSON.parse(line))
    .find(
      (message) =>
        message.reason === "compiler-artifact" &&
        message.target.name === "amby_core" &&
        message.profile.test &&
        message.executable,
    )
  if (!artifact) throw new Error("cargo reported no test binary")
  return artifact.executable
}

function runPhase(binary, size, phase, fixtures) {
  const [command, ...args] = phaseCommand(binary, phase)
  const result = spawnSync(command, args, {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, AMBY_SCALE_SIZE: String(size), AMBY_SCALE_ROOT: fixtures },
  })
  if (result.status !== 0)
    throw new Error(`${result.stdout}\n${result.stderr}`.split("\n").slice(-60).join("\n"))
  return { ...parseScaleLine(result.stdout), process: parseTimeOutput(result.stderr) }
}

async function main() {
  const options = parseArguments(process.argv.slice(2))
  const root = resolve(fileURLToPath(new globalThis.URL("..", import.meta.url)))
  const output = join(root, "target", "scale")
  const fixtures = join(root, "target", FIXTURES)
  await mkdir(output, { recursive: true })
  const disk = await statfs(output)
  const free = disk.bavail * disk.bsize
  const needed = requiredFreeBytes(options.sizes)
  if (free < needed)
    throw new Error(`${(free / 1e9).toFixed(1)} GB free, ${needed / 1e9} GB required`)

  const started = Date.now()
  const binary = buildTestBinary(root, options.profile)
  const results = []
  const fixtureBytes = {}
  let failure = null
  for (const size of options.sizes) {
    for (const phase of ["scale_generate", ...options.phases]) {
      console.log(`${size} ${phase}`)
      try {
        results.push(runPhase(binary, size, phase, fixtures))
      } catch (error) {
        failure = { size, phase, error: error.message }
        break
      }
    }
    if (failure) break
    fixtureBytes[size] = await directoryBytes(join(fixtures, String(size)))
  }

  const report = {
    profile: options.profile,
    wallSeconds: (Date.now() - started) / 1000,
    fixtureBytes,
    results,
    failure,
  }
  const path = join(output, `results-${new Date().toISOString().replaceAll(":", "-")}.json`)
  await writeFile(path, JSON.stringify(report, null, 2) + "\n")
  console.table(
    results.map((result) => ({
      size: result.size,
      phase: result.phase,
      wallS: result.process.wallSeconds,
      userS: result.process.userSeconds,
      sysS: result.process.systemSeconds,
      rssMB: Math.round(result.process.peakRssBytes / 1e6),
      steps: Object.entries(result.timingsMs)
        .map(([step, milliseconds]) => `${step}=${Math.round(milliseconds)}`)
        .join(" "),
    })),
  )
  console.log(`total ${report.wallSeconds.toFixed(0)} s, results: ${path}`)
  if (failure) {
    console.error(`FAILED ${failure.size} ${failure.phase}\n${failure.error}`)
    process.exitCode = 1
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main()
