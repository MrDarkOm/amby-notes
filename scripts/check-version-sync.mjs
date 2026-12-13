import { readFileSync } from "node:fs"
import process from "node:process"
import { parseReleaseTag } from "./update-channels.mjs"

const packageVersion = JSON.parse(readFileSync("package.json", "utf8")).version
const tauriVersion = JSON.parse(readFileSync("src-tauri/tauri.conf.json", "utf8")).version
const cargoManifest = readFileSync("src-tauri/Cargo.toml", "utf8")
const cargoVersion = cargoManifest.match(/^version\s*=\s*"([^"]+)"/m)?.[1]
// The bundled CLI reports this version to MCP clients and in `amby --version`.
const cliManifest = readFileSync("crates/amby-cli/Cargo.toml", "utf8")
const cliVersion = cliManifest.match(/^version\s*=\s*"([^"]+)"/m)?.[1]

const versions = new Set([packageVersion, tauriVersion, cargoVersion, cliVersion])
if (versions.size !== 1 || !cargoVersion || !cliVersion) {
  throw new Error(
    `Version mismatch: package=${packageVersion}, tauri=${tauriVersion}, cargo=${cargoVersion ?? "missing"}, cli=${cliVersion ?? "missing"}`,
  )
}

// Tagged previews share their numeric base with the application manifests.
const releaseTag = process.env.RELEASE_TAG
if (releaseTag) parseReleaseTag(releaseTag, packageVersion)

process.stdout.write(`Application version ${packageVersion} is synchronized.\n`)
