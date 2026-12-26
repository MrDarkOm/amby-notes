import { readFileSync, writeFileSync, mkdirSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath, URL } from "node:url"
import { Buffer } from "node:buffer"
import process from "node:process"

import semver from "semver"

const ROOT = fileURLToPath(new URL("..", import.meta.url))
const CHANNELS = ["stable", "beta", "dev"]
const RELEASE_TARGETS = [
  "darwin-aarch64",
  "darwin-x86_64",
  "linux-aarch64",
  "linux-x86_64",
  "windows-aarch64",
  "windows-x86_64",
]

function fail(message) {
  throw new Error(message)
}

function parseBaseVersion(version) {
  if (typeof version !== "string" || !semver.valid(version)) {
    fail(`Invalid version: ${String(version)}`)
  }
  const parsed = semver.parse(version)
  if (parsed.prerelease.length || parsed.build.length || parsed.version !== version) {
    fail(`Version must be a canonical numeric release: ${version}`)
  }
  return parsed
}

export function parseReleaseTag(tag, rootVersion) {
  if (typeof tag !== "string" || !tag.startsWith("v")) {
    fail(`Invalid release tag: ${String(tag)}`)
  }
  const match = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-(beta|dev)\.([1-9]\d*))?$/.exec(tag)
  if (!match || match[0] !== tag) fail(`Invalid release tag: ${tag}`)

  const baseVersion = `${match[1]}.${match[2]}.${match[3]}`
  parseBaseVersion(baseVersion)
  if (rootVersion !== undefined && baseVersion !== rootVersion) {
    fail(`Release tag version ${baseVersion} does not match package version ${rootVersion}`)
  }

  const channel = match[4] ?? "stable"
  return {
    tag,
    version: tag.slice(1),
    baseVersion,
    channel,
    betaNumber: channel === "beta" ? Number(match[5]) : null,
  }
}

function msiVersion(release) {
  if (release.channel === "dev") return null
  const { baseVersion: rootVersion, tag } = release
  const root = parseBaseVersion(rootVersion)
  if (root.major > 255 || root.minor > 255) {
    fail(`Windows MSI version out of range: major and minor must be <= 255 (${rootVersion})`)
  }
  if (root.patch > 654) {
    fail(`Windows MSI version out of range: patch must be <= 654 (${rootVersion})`)
  }
  if (release.betaNumber !== null && release.betaNumber > 98) {
    fail(`Windows MSI beta number out of range: beta must be 1..98 (${tag})`)
  }

  const build = root.patch * 100 + (release.betaNumber ?? 99)
  if (build > 65535) fail(`Windows MSI version out of range: ${rootVersion} (${tag})`)
  return `${root.major}.${root.minor}.${build}`
}

export function windowsInstallerVersion(rootVersion, tag) {
  return msiVersion(parseReleaseTag(tag, rootVersion))
}

/**
 * The version a Tauri updater signature was made for: the `version:` field of the trusted comment of
 * the minisign file (base64). The updater (tauri-plugin-updater 2.14+) refuses a package whose signed
 * version differs from the version its feed announces, so a release must agree with its feed.
 * The cryptographic check stays with the updater; this only reads what the signature names.
 */
export function signedVersion(signature) {
  let text
  try {
    text = Buffer.from(signature, "base64").toString("utf8")
  } catch {
    return null
  }
  const trusted = text
    .split(/\r?\n/)
    .find((line) => line.startsWith("trusted comment: "))
    ?.slice("trusted comment: ".length)
  if (trusted === undefined) return null
  const field = trusted.split("\t").find((part) => part.startsWith("version:"))
  return field === undefined ? null : field.slice("version:".length)
}

function validateSignedVersion(asset, target, version) {
  const signed = signedVersion(asset.signature)
  if (signed === null) fail(`Signature for ${target} does not name the version it was signed for`)
  const same =
    signed === version ||
    (!version.includes("-dev.") && semver.valid(signed) && semver.eq(signed, version))
  if (!same) {
    fail(
      `Signature for ${target} was signed for version ${signed}, but the feed announces ${version}`,
    )
  }
}

function validateReleaseAsset(asset, target, owner, repo, version) {
  if (!asset || typeof asset !== "object") fail(`Missing platform target: ${target}`)
  if (typeof asset.signature !== "string" || !asset.signature.trim()) {
    fail(`Missing signature for platform target: ${target}`)
  }
  if (typeof asset.url !== "string") fail(`Missing URL for platform target: ${target}`)

  let url
  try {
    url = new URL(asset.url)
  } catch {
    fail(`Invalid URL for platform target: ${target}`)
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port) {
    fail(`Platform URL must use HTTPS on the GitHub repository: ${target}`)
  }

  const path = url.pathname.split("/").filter(Boolean)
  const releaseDownload =
    url.hostname === "github.com" &&
    path.length >= 6 &&
    path[0] === owner &&
    path[1] === repo &&
    path[2] === "releases" &&
    path[3] === "download"
  const releaseAssetApi =
    url.hostname === "api.github.com" &&
    path.length === 6 &&
    path[0] === "repos" &&
    path[1] === owner &&
    path[2] === repo &&
    path[3] === "releases" &&
    path[4] === "assets" &&
    /^\d+$/.test(path[5])
  if (!releaseDownload && !releaseAssetApi) {
    fail(`Platform URL is outside ${owner}/${repo}: ${target}`)
  }
  validateSignedVersion(asset, target, version)
}

function validateCandidate(manifest, release, owner, repo) {
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    fail("Invalid latest.json manifest")
  }
  // The build is versioned as the release, prerelease included (see the `config` command), so
  // Tauri signs every package for the version the feed will announce.
  if (manifest.version !== release.version) {
    fail(
      `Manifest version ${String(manifest.version)} does not match release version ${release.version}`,
    )
  }
  if (
    !manifest.platforms ||
    typeof manifest.platforms !== "object" ||
    Array.isArray(manifest.platforms)
  ) {
    fail("Invalid platforms object in latest.json")
  }
  for (const target of RELEASE_TARGETS) {
    validateReleaseAsset(manifest.platforms[target], target, owner, repo, release.version)
  }
  for (const [target, asset] of Object.entries(manifest.platforms)) {
    validateReleaseAsset(asset, target, owner, repo, release.version)
  }
}

function existingRelease(feed, channel) {
  if (feed === null) return null
  if (!feed || typeof feed !== "object" || Array.isArray(feed)) {
    fail(`Invalid existing ${channel} feed`)
  }
  const release = parseReleaseTag(feed.release_tag)
  if (feed.version !== release.version || !acceptsRelease(channel, release.channel)) {
    fail(`Invalid version in existing ${channel} feed`)
  }
  return release
}

export function acceptsRelease(feedChannel, releaseChannel) {
  return feedChannel === "dev" || releaseChannel === "stable" || feedChannel === releaseChannel
}

export function isNewerRelease(incoming, current) {
  // semver compares large numeric prerelease identifiers as JS Numbers. Use exact
  // integers for dev sequence numbers and SemVer for their base and channel order.
  const comparableVersion = (release) =>
    release.channel === "dev" ? `${release.baseVersion}-dev.1` : release.version
  const order = semver.compare(comparableVersion(incoming), comparableVersion(current))
  if (order !== 0 || incoming.channel !== "dev") return order > 0
  const sequence = (release) => BigInt(release.version.split("-dev.")[1])
  return sequence(incoming) > sequence(current)
}

export function applyReleaseToFeeds(feeds, candidateLatestJson, tag, options) {
  const { rootVersion, owner, repo } = options ?? {}
  if (!owner || !repo) fail("GitHub owner and repository are required")
  const release = parseReleaseTag(tag, rootVersion)
  msiVersion(release)
  validateCandidate(candidateLatestJson, release, owner, repo)

  const incoming = {
    ...candidateLatestJson,
    version: release.version,
    release_tag: release.tag,
  }

  return Object.fromEntries(
    CHANNELS.map((channel) => {
      const current = feeds?.[channel] ?? null
      const previous = existingRelease(current, channel)
      const newer = !previous || isNewerRelease(release, previous)
      return [channel, acceptsRelease(channel, release.channel) && newer ? incoming : current]
    }),
  )
}

function parseArgs(args) {
  const result = {}
  for (let index = 0; index < args.length; index += 1) {
    const key = args[index]
    if (!key.startsWith("--") || !args[index + 1]) fail(`Expected a value after ${key}`)
    const option = key.slice(2).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())
    result[option] = args[index + 1]
    index += 1
  }
  return result
}

function packageVersion() {
  return JSON.parse(readFileSync(resolve(ROOT, "package.json"), "utf8")).version
}

function writeJson(path, value) {
  const absolutePath = resolve(path)
  mkdirSync(dirname(absolutePath), { recursive: true })
  writeFileSync(absolutePath, `${JSON.stringify(value, null, 2)}\n`, "utf8")
}

function readJsonIfPresent(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"))
  } catch (error) {
    if (error.code === "ENOENT") return null
    throw error
  }
}

function runCli(args) {
  const [command, ...rest] = args
  const options = parseArgs(rest)
  const rootVersion = packageVersion()

  if (command === "config") {
    const tag = options.tag ?? process.env.AMBY_RELEASE_TAG
    if (!tag || !options.output) fail("Usage: update-channels.mjs config --tag TAG --output PATH")
    const release = parseReleaseTag(tag, rootVersion)
    const wixVersion = msiVersion(release)
    const outputPath = resolve(options.output)
    writeJson(outputPath, {
      // The full release version, prerelease included: Tauri writes it into every updater
      // signature, and the updater refuses a signature whose version differs from the feed's.
      // NSIS uses a numeric file version; MSI takes its own numeric version below.
      version: release.version,
      bundle: {
        createUpdaterArtifacts: true,
        ...(wixVersion === null ? {} : { windows: { wix: { version: wixVersion } } }),
      },
    })
    process.stdout.write(`${outputPath.replaceAll("\\", "/")}\n`)
    return
  }

  if (command === "feeds") {
    const tag = options.tag ?? process.env.AMBY_RELEASE_TAG
    if (!tag || !options.manifest || !options.feedDir) {
      fail("Usage: update-channels.mjs feeds --tag TAG --manifest PATH --feed-dir PATH")
    }
    const manifest = JSON.parse(readFileSync(options.manifest, "utf8"))
    const feedDir = resolve(options.feedDir)
    const feeds = Object.fromEntries(
      CHANNELS.map((channel) => [channel, readJsonIfPresent(resolve(feedDir, `${channel}.json`))]),
    )
    const updated = applyReleaseToFeeds(feeds, manifest, tag, {
      rootVersion,
      owner: process.env.GITHUB_REPOSITORY?.split("/")[0] ?? "",
      repo: process.env.GITHUB_REPOSITORY?.split("/")[1] ?? "",
    })
    mkdirSync(feedDir, { recursive: true })
    for (const channel of CHANNELS) {
      if (updated[channel] !== feeds[channel]) {
        writeJson(resolve(feedDir, `${channel}.json`), updated[channel])
      }
    }
    return
  }

  fail("Usage: update-channels.mjs <config|feeds> [options]")
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    runCli(process.argv.slice(2))
  } catch (error) {
    process.stderr.write(`${error.message}\n`)
    process.exitCode = 1
  }
}
