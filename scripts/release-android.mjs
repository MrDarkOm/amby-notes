// `npm run release:android -- --tag vX [--out DIR] [--publish]` (docs/update-system.md, "Android").
// Runs only on the owner's Mac: the signing key exists nowhere else. No password is ever put on a
// command line or in the environment: apksigner asks for it, or it is read from the macOS Keychain
// and written to apksigner's standard input.
import { execFileSync, spawnSync } from "node:child_process"
import console from "node:console"
import { createHash } from "node:crypto"
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { homedir, tmpdir } from "node:os"
import { isAbsolute, join, relative, resolve } from "node:path"
import process from "node:process"
import { fileURLToPath, URL } from "node:url"

import { androidVersionCode } from "./android-version.mjs"
import { acceptsRelease, isNewerRelease, parseReleaseTag } from "./update-channels.mjs"

const ROOT = fileURLToPath(new URL("..", import.meta.url))
const REPOSITORY = "MrDarkOm/amby-notes"
const APPLICATION_ID = "io.github.mrdarkom.amby"
/** The Gradle namespace and Kotlin packages; Tauri derives the JNI names from it. */
const TAURI_IDENTIFIER = "local.amby.spike"
const CHANNELS = ["stable", "beta", "dev"]
const MAX_NOTES_BYTES = 16 * 1024
const FINGERPRINT_FILE = "src-tauri/android-signing-certificate.sha256"
const LOCAL_CONFIG = ".release-android.json"
const OUTPUT_APKS = "src-tauri/gen/android/app/build/outputs/apk"
const TEST_FEED_VARIABLE = "AMBY_ANDROID_TEST_FEED"
/** The feed entry of an output folder, kept to check it again on a later run. */
const RECORD = "release.json"

const apkName = (version) => `Amby_${version}_android_arm64.apk`
const feedName = (channel) => `android-${channel}.json`

export function parseArgs(args) {
  const result = { tag: null, publish: false, out: null }
  for (let index = 0; index < args.length; index += 1) {
    const key = args[index]
    if (key === "--publish") result.publish = true
    else if ((key === "--tag" || key === "--out") && args[index + 1]) {
      result[key.slice(2)] = args[(index += 1)]
    } else throw new Error(`usage: release:android -- --tag vX [--out DIR] [--publish] (${key})`)
  }
  if (!result.tag) throw new Error("usage: release:android -- --tag vX [--out DIR] [--publish]")
  return result
}

export function checkWorktree({ tag, dirty, head, tagCommit, version }) {
  const release = parseReleaseTag(tag, version)
  if (dirty) throw new Error("the working tree has changes; release only a clean checkout.")
  if (!tagCommit || head !== tagCommit) throw new Error(`HEAD is not at the tag ${tag}.`)
  return release
}

export function readFingerprint(text) {
  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"))
  if (lines.length === 0) {
    throw new Error(
      `no signing certificate is recorded in ${FINGERPRINT_FILE}. Create the key and record its ` +
        `public fingerprint first: docs/update-system.md, "Android".`,
    )
  }
  const value = lines[0].replaceAll(":", "").toLowerCase()
  if (lines.length !== 1 || !/^[0-9a-f]{64}$/.test(value)) {
    throw new Error(`${FINGERPRINT_FILE} must hold one SHA-256 fingerprint of 64 hex digits.`)
  }
  return value
}

export function signingConfig(env, local, root = ROOT) {
  const unknown = Object.keys(local ?? {}).filter(
    (key) => !["keystore", "alias", "keychainService"].includes(key),
  )
  if (unknown.length > 0) {
    throw new Error(`${LOCAL_CONFIG} takes keystore, alias and keychainService only: ${unknown}`)
  }
  const keystore = env.AMBY_ANDROID_KEYSTORE || local?.keystore
  if (!keystore) {
    throw new Error(`set AMBY_ANDROID_KEYSTORE or "keystore" in ${LOCAL_CONFIG}.`)
  }
  const inside = relative(resolve(root), keystore)
  if (!isAbsolute(keystore) || !(inside.startsWith("..") || isAbsolute(inside))) {
    throw new Error("the keystore must be an absolute path outside the repository.")
  }
  return {
    keystore,
    alias: env.AMBY_ANDROID_KEY_ALIAS || local?.alias || "amby",
    keychainService: local?.keychainService || null,
  }
}

export function signArgs({ keystore, alias, keychainService }, input, output) {
  return [
    "sign",
    "--ks",
    keystore,
    "--ks-key-alias",
    alias,
    // Without this option apksigner asks on the terminal.
    ...(keychainService ? ["--ks-pass", "stdin"] : []),
    "--out",
    output,
    input,
  ]
}

export function verifySigner(output, expected) {
  const digests = [...output.matchAll(/certificate SHA-256 digest:\s*([0-9a-fA-F]{64})/g)].map(
    (match) => match[1].toLowerCase(),
  )
  if (digests.length === 0 || digests.some((digest) => digest !== expected)) {
    throw new Error("the APK is not signed by the certificate recorded in the repository.")
  }
}

export function verifyBadging(output, { versionCode, versionName }) {
  const found = /^package: name='([^']*)' versionCode='(\d+)' versionName='([^']*)'/m.exec(output)
  const minSdk = /^(?:minSdkVersion|sdkVersion):'(\d+)'/m.exec(output)
  if (
    !found ||
    !minSdk ||
    found[1] !== APPLICATION_ID ||
    Number(found[2]) !== versionCode ||
    found[3] !== versionName
  ) {
    throw new Error(
      `the APK must be ${APPLICATION_ID} ${versionName} (code ${versionCode}); found ` +
        `${found ? `${found[1]} ${found[3]} (code ${found[2]})` : "no package line"}.`,
    )
  }
  return { minSdk: Number(minSdk[1]) }
}

export function buildConfig(release) {
  return {
    identifier: TAURI_IDENTIFIER,
    version: release.version,
    bundle: { android: { versionCode: androidVersionCode(release.version) } },
  }
}

export function androidFeed({ release, sha256, size, minSdk, notes }) {
  return {
    version: release.version,
    release_tag: release.tag,
    version_code: androidVersionCode(release.version),
    url: `https://github.com/${REPOSITORY}/releases/download/${release.tag}/${apkName(release.version)}`,
    sha256,
    size,
    min_sdk: minSdk,
    notes,
  }
}

export function applyAndroidReleaseToFeeds(feeds, feed) {
  const release = parseReleaseTag(feed.release_tag)
  for (const current of Object.values(feeds)) {
    if (
      current?.release_tag === feed.release_tag &&
      (current.sha256 !== feed.sha256 || current.size !== feed.size || current.url !== feed.url)
    ) {
      throw new Error(`${feed.release_tag} is already published with another file.`)
    }
  }
  return Object.fromEntries(
    CHANNELS.map((channel) => {
      const current = feeds[channel] ?? null
      const newer = !current || isNewerRelease(release, parseReleaseTag(current.release_tag))
      return [channel, acceptsRelease(channel, release.channel) && newer ? feed : current]
    }),
  )
}

/** The environment of the build: the release tag, and never the test feed of device tests. */
export function buildEnvironment(env, tag) {
  if (env[TEST_FEED_VARIABLE]) {
    throw new Error(`unset ${TEST_FEED_VARIABLE}: a release must update from GitHub.`)
  }
  const clean = { ...env, AMBY_RELEASE_TAG: tag }
  delete clean[TEST_FEED_VARIABLE]
  return clean
}

/** The recorded feed entry, if the APK beside it is still the file it was written for. */
export function reuseOutput({ record, release, sha256, size, minSdk }) {
  const expected =
    record && androidFeed({ release, sha256, size, minSdk, notes: String(record.notes) })
  if (!record || Object.entries(expected).some(([key, value]) => record[key] !== value)) {
    throw new Error("the APK in the output folder does not match its record; remove the folder.")
  }
  return record
}

/** "upload" a missing asset, "present" for the same file; a different one is never replaced. */
export function assetState(assets, feed) {
  const name = apkName(feed.version)
  const asset = assets.find((candidate) => candidate.name === name)
  if (!asset) return "upload"
  if (asset.size !== feed.size || asset.digest !== `sha256:${feed.sha256}`) {
    throw new Error(`the published ${name} differs from the local file; it is not replaced.`)
  }
  return "present"
}

const changedChannels = (before, after) =>
  CHANNELS.filter((channel) => after[channel] && after[channel] !== before[channel])

/**
 * Push the feeds that change; a failed push is tried once more on the branch as it is then.
 * `io.fetch` returns the published feeds, `io.push` commits and pushes the changed ones.
 */
export function publishFeeds(feed, io) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const before = io.fetch()
      const after = applyAndroidReleaseToFeeds(before, feed)
      const changed = changedChannels(before, after)
      if (changed.length > 0) io.push(changed, after)
      return changed
    } catch (error) {
      if (attempt === 2) throw error
    }
  }
}

function run(command, args, options = {}) {
  return execFileSync(command, args, {
    cwd: ROOT,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 16 * 1024 * 1024,
    ...options,
  }).trim()
}

const git = (...args) => run("git", args)

function buildTools() {
  const home = process.env.ANDROID_HOME || join(homedir(), "Library/Android/sdk")
  const base = join(home, "build-tools")
  const versions = existsSync(base)
    ? readdirSync(base).sort((a, b) => a.localeCompare(b, "en", { numeric: true }))
    : []
  const latest = versions.at(-1)
  if (!latest) throw new Error("no Android build tools found; set ANDROID_HOME.")
  return (name) => join(base, latest, name)
}

function unsignedApks(dir) {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { recursive: true })
    .filter((path) => /release[/\\][^/\\]*-unsigned\.apk$/.test(path))
    .map((path) => join(dir, path))
}

function sign(config, tool, input, output) {
  const args = signArgs(config, input, output)
  let options = { stdio: "inherit" }
  if (config.keychainService) {
    const password = execFileSync(
      "security",
      ["find-generic-password", "-s", config.keychainService, "-w"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] },
    )
    options = { input: password, stdio: ["pipe", "inherit", "inherit"] }
  }
  if (spawnSync(tool("apksigner"), args, options).status !== 0) {
    throw new Error("apksigner could not sign the APK.")
  }
}

function releaseNotes(release) {
  const own = resolve(ROOT, `updates/upd_${release.baseVersion}.md`)
  const path =
    release.channel !== "dev" && existsSync(own) ? own : resolve(ROOT, "updates/upd_next.md")
  const bytes = readFileSync(path).subarray(0, MAX_NOTES_BYTES)
  // A cut in the middle of a character leaves a replacement mark at the end; it is dropped.
  return bytes.toString("utf8").replace(/\uFFFD+$/, "")
}

function readFeeds(ref) {
  return Object.fromEntries(
    CHANNELS.map((channel) => {
      // `ls-tree` answers with nothing for a missing file; any other failure stops the release.
      const present = git("ls-tree", "--name-only", ref, "--", feedName(channel)) !== ""
      const text = present ? git("show", `${ref}:${feedName(channel)}`) : null
      return [channel, text === null ? null : JSON.parse(text)]
    }),
  )
}

function fetchFeedBranch() {
  git("fetch", "origin", "+refs/heads/update-feed:refs/remotes/origin/update-feed")
  return "refs/remotes/origin/update-feed"
}

function writeFeeds(dir, channels, feeds) {
  return channels.map((channel) => {
    writeFileSync(join(dir, feedName(channel)), `${JSON.stringify(feeds[channel], null, 2)}\n`)
    return feedName(channel)
  })
}

const sha256Of = (path) => createHash("sha256").update(readFileSync(path)).digest("hex")

/** Signer, alignment, package and version of a signed APK. */
function verifyApk(tool, apk, expected, release) {
  run(tool("zipalign"), ["-c", "-P", "16", "4", apk])
  verifySigner(run(tool("apksigner"), ["verify", "--print-certs", apk]), expected)
  return verifyBadging(run(tool("aapt2"), ["dump", "badging", apk]), {
    versionCode: androidVersionCode(release.version),
    versionName: release.version,
  })
}

/** Build, align, sign and verify; writes the APK and its record into `out`. */
function buildApk({ release, env, signing, tool, expected, out, apk }) {
  const outputs = resolve(ROOT, OUTPUT_APKS)
  rmSync(outputs, { recursive: true, force: true })
  const build = spawnSync(
    "npm",
    [
      ..."run tauri android build -- --apk --target aarch64 --config".split(" "),
      JSON.stringify(buildConfig(release)),
    ],
    { cwd: ROOT, stdio: "inherit", env },
  )
  if (build.status !== 0) throw new Error("the Android build failed.")
  const built = unsignedApks(outputs)
  if (built.length !== 1) throw new Error(`expected one unsigned APK, found ${built.length}.`)

  mkdirSync(out, { recursive: true })
  const work = mkdtempSync(join(tmpdir(), "amby-android-sign-"))
  try {
    const aligned = join(work, "aligned.apk")
    const signed = join(work, "signed.apk")
    run(tool("zipalign"), ["-P", "16", "-f", "4", built[0], aligned])
    sign(signing, tool, aligned, signed)
    const { minSdk } = verifyApk(tool, signed, expected, release)
    const feed = androidFeed({
      release,
      sha256: sha256Of(signed),
      size: statSync(signed).size,
      minSdk,
      notes: releaseNotes(release),
    })
    // The record first: a record without an APK is rebuilt, an APK without one is refused.
    writeFileSync(join(out, RECORD), `${JSON.stringify(feed, null, 2)}\n`)
    copyFileSync(signed, apk)
    return feed
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

/** Commit the changed feeds on a fresh checkout of the branch and push them. */
function pushFeeds(tag, channels, feeds) {
  const work = mkdtempSync(join(tmpdir(), "amby-android-feed-"))
  const tree = join(work, "feed")
  try {
    git("worktree", "add", "--detach", tree, "refs/remotes/origin/update-feed")
    const files = writeFeeds(tree, channels, feeds)
    git("-C", tree, "add", "--", ...files)
    git("-C", tree, "commit", "-m", `Update Android feed for ${tag}`)
    git("-C", tree, "push", "origin", "HEAD:update-feed")
  } finally {
    spawnSync("git", ["worktree", "remove", "--force", tree], { cwd: ROOT })
    rmSync(work, { recursive: true, force: true })
  }
}

/** Safe to run again: what is already published and equal is left as it is. */
function publish(release, apk, feed) {
  const view = JSON.parse(
    run("gh", ["release", "view", release.tag, "--repo", REPOSITORY, "--json", "isDraft,assets"]),
  )
  if (view.isDraft || !view.assets.some((asset) => asset.name === "latest.json")) {
    throw new Error(`the desktop release ${release.tag} is not published yet.`)
  }
  if (assetState(view.assets, feed) === "upload") {
    // No --clobber: a published file is never replaced under a feed that names its hash.
    run("gh", ["release", "upload", release.tag, apk, "--repo", REPOSITORY])
  }
  const changed = publishFeeds(feed, {
    fetch: () => readFeeds(fetchFeedBranch()),
    push: (channels, feeds) => pushFeeds(release.tag, channels, feeds),
  })
  console.log(
    changed.length > 0
      ? `Published ${changed.map(feedName).join(", ")}.`
      : "The Android feeds are already current.",
  )
}

function main(args) {
  const options = parseArgs(args)
  const { version } = JSON.parse(readFileSync(resolve(ROOT, "package.json"), "utf8"))
  let tagCommit = null
  try {
    tagCommit = git("rev-parse", "--verify", `refs/tags/${options.tag}^{commit}`)
  } catch {
    // Reported by checkWorktree.
  }
  const release = checkWorktree({
    tag: options.tag,
    dirty: git("status", "--porcelain", "--untracked-files=normal") !== "",
    head: git("rev-parse", "HEAD"),
    tagCommit,
    version,
  })
  // Everything that can refuse does so before the long build.
  const env = buildEnvironment(process.env, release.tag)
  const expected = readFingerprint(readFileSync(resolve(ROOT, FINGERPRINT_FILE), "utf8"))
  const tool = buildTools()
  const out = resolve(options.out ?? join(ROOT, "build/android-release", release.version))
  const apk = join(out, apkName(release.version))

  let feed
  if (existsSync(apk)) {
    // An earlier run, for example one whose publication failed: checked again, not rebuilt.
    const { minSdk } = verifyApk(tool, apk, expected, release)
    const recordPath = join(out, RECORD)
    feed = reuseOutput({
      record: existsSync(recordPath) ? JSON.parse(readFileSync(recordPath, "utf8")) : null,
      release,
      sha256: sha256Of(apk),
      size: statSync(apk).size,
      minSdk,
    })
  } else {
    const localPath = resolve(ROOT, LOCAL_CONFIG)
    const local = existsSync(localPath) ? JSON.parse(readFileSync(localPath, "utf8")) : null
    const signing = signingConfig(process.env, local, realpathSync(ROOT))
    if (!existsSync(signing.keystore)) throw new Error("the keystore file does not exist.")
    feed = buildApk({ release, env, signing, tool, expected, out, apk })
  }

  const before = readFeeds(fetchFeedBranch())
  const after = applyAndroidReleaseToFeeds(before, feed)
  const files = writeFeeds(out, changedChannels(before, after), after)
  console.log(`release:android: ${apk}`)
  console.log(`release:android: sha256 ${feed.sha256}`)

  if (options.publish) return publish(release, apk, feed)
  console.log(`
Nothing was published. After the desktop release ${release.tag} is published, either run this
command again with --publish (it checks and reuses ${out}), or:
  1. gh release upload ${release.tag} "${apk}" --repo ${REPOSITORY}
  2. On a checkout of the update-feed branch copy ${files.join(", ") || "(no feed changes)"}
     from ${out}, commit them and push the branch. Upload the APK before the feeds.`)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2))
  } catch (error) {
    console.error(`release:android: ${error.stderr?.trim?.() || error.message}`)
    process.exitCode = 1
  }
}
