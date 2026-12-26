import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { URL } from "node:url"

import {
  androidFeed,
  applyAndroidReleaseToFeeds,
  assetState,
  buildEnvironment,
  publishFeeds,
  reuseOutput,
  buildConfig,
  checkWorktree,
  parseArgs,
  readFingerprint,
  signArgs,
  signingConfig,
  verifyBadging,
  verifySigner,
} from "./release-android.mjs"

const FINGERPRINT = "ab".repeat(32)
const SHA = "cd".repeat(32)
const release = (tag) => checkWorktree({ tag, ...clean(tag) })
function clean(tag) {
  const version = tag.slice(1).split("-")[0]
  return { dirty: false, head: "a1", tagCommit: "a1", version }
}
const feed = (tag) =>
  androidFeed({ release: release(tag), sha256: SHA, size: 10, minSdk: 24, notes: "n" })

test("arguments", () => {
  assert.deepEqual(parseArgs(["--tag", "v0.1.11"]), {
    tag: "v0.1.11",
    publish: false,
    out: null,
  })
  assert.equal(parseArgs(["--tag", "v0.1.11", "--publish"]).publish, true)
  assert.equal(parseArgs(["--tag", "v0.1.11", "--out", "x"]).out, "x")
  for (const args of [[], ["--publish"], ["--tag"], ["--tag", "v1.0.0", "--password", "x"]]) {
    assert.throws(() => parseArgs(args))
  }
})

test("only a clean tree at the tag is released", () => {
  const tag = "v0.1.11-beta.1"
  assert.equal(release(tag).version, "0.1.11-beta.1")
  assert.throws(() => checkWorktree({ tag, ...clean(tag), dirty: true }), /changes/)
  assert.throws(() => checkWorktree({ tag, ...clean(tag), head: "b2" }), /tag/)
  assert.throws(() => checkWorktree({ tag, ...clean(tag), tagCommit: null }), /tag/)
  assert.throws(() => checkWorktree({ tag, ...clean(tag), version: "0.1.12" }))
})

test("without a certificate fingerprint the release refuses with instructions", () => {
  assert.throws(() => readFingerprint("# nothing yet\n\n"), /update-system\.md/)
  assert.throws(() => readFingerprint("xyz\n"), /64/)
  assert.throws(() => readFingerprint(`${FINGERPRINT}\n${FINGERPRINT}\n`))
  const colons = FINGERPRINT.toUpperCase().match(/../g).join(":")
  assert.equal(readFingerprint(`# public\n${colons}\n`), FINGERPRINT)
})

test("the committed fingerprint file is empty or one fingerprint", () => {
  const text = readFileSync(
    new URL("../src-tauri/android-signing-certificate.sha256", import.meta.url),
    "utf8",
  )
  const lines = text.split("\n").filter((line) => line.trim() && !line.startsWith("#"))
  assert.ok(lines.length <= 1)
})

test("the keystore comes from the environment or the local file, never a password", () => {
  const root = "/repo"
  assert.deepEqual(signingConfig({ AMBY_ANDROID_KEYSTORE: "/keys/a.jks" }, null, root), {
    keystore: "/keys/a.jks",
    alias: "amby",
    keychainService: null,
  })
  assert.deepEqual(
    signingConfig({}, { keystore: "/keys/a.jks", alias: "k", keychainService: "s" }, root),
    { keystore: "/keys/a.jks", alias: "k", keychainService: "s" },
  )
  assert.throws(() => signingConfig({}, null, root), /AMBY_ANDROID_KEYSTORE/)
  assert.throws(() => signingConfig({}, { keystore: "/keys/a.jks", password: "x" }, root))
  assert.throws(() => signingConfig({ AMBY_ANDROID_KEYSTORE: "/repo/a.jks" }, null, root))
  assert.throws(() => signingConfig({ AMBY_ANDROID_KEYSTORE: "a.jks" }, null, root))
})

test("apksigner never gets a password on its command line", () => {
  const config = { keystore: "/keys/a.jks", alias: "amby", keychainService: null }
  const asked = signArgs(config, "in.apk", "out.apk")
  assert.ok(!asked.includes("--ks-pass"))
  const stored = signArgs({ ...config, keychainService: "s" }, "in.apk", "out.apk")
  assert.equal(stored[stored.indexOf("--ks-pass") + 1], "stdin")
  assert.ok(!stored.some((arg) => arg.startsWith("pass:") || arg.startsWith("env:")))
})

test("the signer must be exactly the certificate of the repository", () => {
  const line = (n, hex) => `Signer #${n} certificate SHA-256 digest: ${hex}\n`
  assert.doesNotThrow(() => verifySigner(line(1, FINGERPRINT), FINGERPRINT))
  assert.throws(() => verifySigner(line(1, SHA), FINGERPRINT))
  assert.throws(() => verifySigner(line(1, FINGERPRINT) + line(2, SHA), FINGERPRINT))
  assert.throws(() => verifySigner("", FINGERPRINT))
})

test("the package of the APK is checked", () => {
  const badging = (name, code, version) =>
    `package: name='${name}' versionCode='${code}' versionName='${version}' x='1'\nsdkVersion:'24'\n`
  const expected = { versionCode: 1_011_999, versionName: "0.1.11" }
  assert.deepEqual(
    verifyBadging(badging("io.github.mrdarkom.amby", 1_011_999, "0.1.11"), expected),
    { minSdk: 24 },
  )
  for (const text of [
    badging("local.amby.spike", 1_011_999, "0.1.11"),
    badging("io.github.mrdarkom.amby", 1, "0.1.11"),
    badging("io.github.mrdarkom.amby", 1_011_999, "0.1.10"),
    "",
  ]) {
    assert.throws(() => verifyBadging(text, expected))
  }
})

test("the build carries the full version and its code", () => {
  assert.deepEqual(buildConfig(release("v0.1.11-beta.1")), {
    identifier: "local.amby.spike",
    version: "0.1.11-beta.1",
    bundle: { android: { versionCode: 1_011_001 } },
  })
})

test("a feed entry points at the release file", () => {
  assert.deepEqual(feed("v0.1.11-beta.1"), {
    version: "0.1.11-beta.1",
    release_tag: "v0.1.11-beta.1",
    version_code: 1_011_001,
    url: "https://github.com/MrDarkOm/amby-notes/releases/download/v0.1.11-beta.1/Amby_0.1.11-beta.1_android_arm64.apk",
    sha256: SHA,
    size: 10,
    min_sdk: 24,
    notes: "n",
  })
})

test("feeds follow the channel rules and never move back", () => {
  const empty = { stable: null, beta: null, dev: null }
  const final = applyAndroidReleaseToFeeds(empty, feed("v0.1.11"))
  assert.equal(final.stable.version, "0.1.11")
  assert.equal(final.beta.version, "0.1.11")
  assert.equal(final.dev.version, "0.1.11")
  const beta = applyAndroidReleaseToFeeds(final, feed("v0.1.12-beta.1"))
  assert.equal(beta.stable.version, "0.1.11")
  assert.equal(beta.beta.version, "0.1.12-beta.1")
  const dev = applyAndroidReleaseToFeeds(beta, feed("v0.1.12-dev.2"))
  assert.equal(dev.beta.version, "0.1.12-beta.1")
  assert.equal(dev.dev.version, "0.1.12-dev.2")
  const old = applyAndroidReleaseToFeeds(dev, feed("v0.1.10"))
  assert.deepEqual(old, dev)
})

test("the desktop feed job keeps the other files of the feed branch", () => {
  const workflow = readFileSync(
    new URL("../.github/workflows/release.yml", import.meta.url),
    "utf8",
  )
  const job = workflow.slice(workflow.indexOf("publish-update-feeds:"))
  // The branch is checked out when it exists, so files the job does not write stay in its tree.
  assert.match(job, /worktree add --detach "\$feed_dir" refs\/remotes\/origin\/update-feed/)
  assert.doesNotMatch(job, /git[^\n]* (rm|clean)\b|push[^\n]*--force/)
})

test("a test feed never gets into a release", () => {
  const set = { PATH: "/bin", AMBY_ANDROID_TEST_FEED: "http://127.0.0.1:8000" }
  assert.throws(() => buildEnvironment(set, "v0.1.11"), /AMBY_ANDROID_TEST_FEED/)
  const env = buildEnvironment({ PATH: "/bin", AMBY_ANDROID_TEST_FEED: "" }, "v0.1.11")
  assert.ok(!("AMBY_ANDROID_TEST_FEED" in env))
  assert.equal(env.AMBY_RELEASE_TAG, "v0.1.11")
  assert.equal(env.PATH, "/bin")
})

test("an earlier output is reused only when it is the recorded file of this release", () => {
  const record = feed("v0.1.11")
  const found = { record, release: release("v0.1.11"), sha256: SHA, size: 10, minSdk: 24 }
  assert.deepEqual(reuseOutput(found), record)
  for (const change of [
    { record: null },
    { sha256: FINGERPRINT },
    { size: 11 },
    { minSdk: 23 },
    { release: release("v0.1.12") },
    { record: { ...record, url: "https://example.com/a.apk" } },
  ]) {
    assert.throws(() => reuseOutput({ ...found, ...change }), undefined, JSON.stringify(change))
  }
})

test("an uploaded file is accepted only when it is the local one", () => {
  const entry = feed("v0.1.11")
  const name = "Amby_0.1.11_android_arm64.apk"
  const asset = { name, size: 10, digest: `sha256:${SHA}` }
  assert.equal(assetState([], entry), "upload")
  assert.equal(assetState([{ name: "latest.json" }], entry), "upload")
  assert.equal(assetState([asset], entry), "present")
  for (const other of [
    { ...asset, size: 11 },
    { ...asset, digest: `sha256:${FINGERPRINT}` },
    { name, size: 10 },
  ]) {
    assert.throws(() => assetState([other], entry), /differs/)
  }
})

test("a published entry of the same release is never changed", () => {
  const published = applyAndroidReleaseToFeeds(
    { stable: null, beta: null, dev: null },
    feed("v0.1.11"),
  )
  assert.deepEqual(applyAndroidReleaseToFeeds(published, feed("v0.1.11")), published)
  assert.throws(
    () => applyAndroidReleaseToFeeds(published, { ...feed("v0.1.11"), sha256: FINGERPRINT }),
    /published/,
  )
})

function feedServer(failures) {
  const server = { feeds: { stable: null, beta: null, dev: null }, fetches: 0, pushes: 0 }
  server.io = {
    fetch: () => {
      server.fetches += 1
      return { ...server.feeds }
    },
    push: (channels, after) => {
      server.pushes += 1
      if (server.pushes <= failures) throw new Error("rejected")
      for (const channel of channels) server.feeds[channel] = after[channel]
    },
  }
  return server
}

test("a failed feed push is retried once on a fresh fetch, and publishing repeats", () => {
  const once = feedServer(1)
  assert.deepEqual(publishFeeds(feed("v0.1.11"), once.io), ["stable", "beta", "dev"])
  assert.equal(once.fetches, 2)
  assert.deepEqual(publishFeeds(feed("v0.1.11"), once.io), [])
  assert.equal(once.pushes, 2)
  const twice = feedServer(2)
  assert.throws(() => publishFeeds(feed("v0.1.11"), twice.io), /rejected/)
  assert.equal(twice.pushes, 2)
  assert.deepEqual(publishFeeds(feed("v0.1.11"), twice.io), ["stable", "beta", "dev"])
})
