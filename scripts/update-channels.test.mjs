import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import test from "node:test"
import { Buffer } from "node:buffer"
import process from "node:process"

import {
  applyReleaseToFeeds,
  parseReleaseTag,
  signedVersion,
  windowsInstallerVersion,
} from "./update-channels.mjs"

const owner = "MrDarkOm"
const repo = "amby-notes"
const rootVersion = "0.1.9"
const packageVersion = JSON.parse(readFileSync(resolve("package.json"), "utf8")).version

// A Tauri updater signature: a minisign file in base64 whose trusted comment carries the version the
// artifact was signed for (`version:` is left out when `signedVersion` is null, as older CLIs did).
function signature(target, signedVersion) {
  const trusted = [`timestamp:1794602713`, `file:${target}.tar.gz`]
  if (signedVersion !== null) trusted.push(`version:${signedVersion}`)
  const text = [
    "untrusted comment: signature from tauri secret key",
    "RUQEWioPWxBJW2o2p4dML+KlybqZUAK5nUTSE7A6WVEpneW0HWgQSJ/1CE6utSY+I+q7KvipdBU1aj20WaowAT0Um2SBrD1H+AA=",
    `trusted comment: ${trusted.join("\t")}`,
    "PvX+o6oYjuWU/6jIwAyA55hGLvush+ia3TWaToAEleInUHhxlm1afcOz7s1v7RJEajvIQy75SamUFFRl58dUDQ==",
    "",
  ].join("\n")
  return Buffer.from(text, "utf8").toString("base64")
}

function manifest(version = rootVersion, signedVersion = version) {
  const platforms = Object.fromEntries(
    [
      "darwin-aarch64",
      "darwin-x86_64",
      "linux-aarch64",
      "linux-x86_64",
      "windows-aarch64",
      "windows-x86_64",
    ].map((target, index) => [
      target,
      {
        signature: signature(target, signedVersion),
        url: `https://github.com/${owner}/${repo}/releases/download/v${version}/asset-${index}`,
      },
    ]),
  )
  return { version, notes: "release notes", pub_date: "2026-01-01T00:00:00Z", platforms }
}

function currentFeeds(stableVersion, betaVersion) {
  return {
    stable: stableVersion ? { ...manifest(stableVersion), release_tag: `v${stableVersion}` } : null,
    beta: betaVersion ? { ...manifest(betaVersion), release_tag: `v${betaVersion}` } : null,
  }
}

test("parses stable and beta tags and rejects invalid tags or root-version mismatch", () => {
  assert.deepEqual(parseReleaseTag("v0.1.9", rootVersion), {
    tag: "v0.1.9",
    version: "0.1.9",
    baseVersion: "0.1.9",
    channel: "stable",
    betaNumber: null,
  })
  assert.deepEqual(parseReleaseTag("v0.1.9-beta.2", rootVersion), {
    tag: "v0.1.9-beta.2",
    version: "0.1.9-beta.2",
    baseVersion: "0.1.9",
    channel: "beta",
    betaNumber: 2,
  })
  assert.throws(() => parseReleaseTag("v0.1.10", rootVersion), /version/i)
  assert.throws(() => parseReleaseTag("0.1.9-beta.2", rootVersion), /tag/i)
  assert.throws(() => parseReleaseTag("v0.1.9-beta.0", rootVersion), /beta/i)
})

test("maps MSI versions monotonically within one public version", () => {
  assert.equal(windowsInstallerVersion(rootVersion, "v0.1.9-beta.1"), "0.1.901")
  assert.equal(windowsInstallerVersion(rootVersion, "v0.1.9-beta.2"), "0.1.902")
  assert.equal(windowsInstallerVersion(rootVersion, "v0.1.9-beta.10"), "0.1.910")
  assert.equal(windowsInstallerVersion(rootVersion, "v0.1.9"), "0.1.999")
  assert.throws(() => windowsInstallerVersion("256.0.1", "v256.0.1-beta.2"), /range/i)
  assert.throws(() => windowsInstallerVersion("0.256.1", "v0.256.1-beta.2"), /range/i)
  assert.throws(() => windowsInstallerVersion("0.1.655", "v0.1.655-beta.2"), /range/i)
  assert.throws(() => windowsInstallerVersion(rootVersion, "v0.1.10-beta.2"), /version/i)
})

test("beta feed uses SemVer ordering, including beta.2 before beta.10", () => {
  const feeds = currentFeeds("0.1.8", "0.1.9-beta.2")
  const result = applyReleaseToFeeds(feeds, manifest("0.1.9-beta.10"), "v0.1.9-beta.10", {
    rootVersion,
    owner,
    repo,
  })

  assert.equal(result.stable.version, "0.1.8")
  assert.equal(result.beta.version, "0.1.9-beta.10")
  assert.equal(result.beta.release_tag, "v0.1.9-beta.10")
})

test("stable publish advances every feed and a later older beta cannot roll them back", () => {
  const betaFeeds = applyReleaseToFeeds(currentFeeds(null, "0.1.9-beta.2"), manifest(), "v0.1.9", {
    rootVersion,
    owner,
    repo,
  })
  assert.equal(betaFeeds.stable.version, "0.1.9")
  assert.equal(betaFeeds.beta.version, "0.1.9")

  const lateBeta = applyReleaseToFeeds(betaFeeds, manifest("0.1.9-beta.10"), "v0.1.9-beta.10", {
    rootVersion,
    owner,
    repo,
  })
  assert.equal(lateBeta.stable.version, "0.1.9")
  assert.equal(lateBeta.beta.version, "0.1.9")
})

test("beta publish advances beta and dev and keeps the stable manifest intact", () => {
  const feeds = currentFeeds("0.1.8", "0.1.9-beta.1")
  const result = applyReleaseToFeeds(feeds, manifest("0.1.9-beta.2"), "v0.1.9-beta.2", {
    rootVersion,
    owner,
    repo,
  })

  assert.deepEqual(result.stable, feeds.stable)
  assert.equal(result.beta.version, "0.1.9-beta.2")
  assert.equal(result.dev, result.beta)
})

test("manifest validation preserves signatures and rejects missing, unsigned, or foreign URLs", () => {
  const valid = manifest("0.1.9-beta.2")
  const updated = applyReleaseToFeeds(currentFeeds(null, null), valid, "v0.1.9-beta.2", {
    rootVersion,
    owner,
    repo,
  })
  for (const target of Object.keys(valid.platforms)) {
    assert.deepEqual(updated.beta.platforms[target], valid.platforms[target])
  }

  const missingTarget = manifest("0.1.9-beta.2")
  delete missingTarget.platforms["linux-aarch64"]
  assert.throws(
    () =>
      applyReleaseToFeeds(currentFeeds(null, null), missingTarget, "v0.1.9-beta.2", {
        rootVersion,
        owner,
        repo,
      }),
    /platform|target/i,
  )

  const unsigned = manifest("0.1.9-beta.2")
  unsigned.platforms["windows-x86_64"].signature = ""
  assert.throws(
    () =>
      applyReleaseToFeeds(currentFeeds(null, null), unsigned, "v0.1.9-beta.2", {
        rootVersion,
        owner,
        repo,
      }),
    /signature/i,
  )

  const foreign = manifest("0.1.9-beta.2")
  foreign.platforms["darwin-aarch64"].url = "https://example.org/asset"
  assert.throws(
    () =>
      applyReleaseToFeeds(currentFeeds(null, null), foreign, "v0.1.9-beta.2", {
        rootVersion,
        owner,
        repo,
      }),
    /url|repository/i,
  )
})

test("manifest version must equal the full release version, beta number included", () => {
  for (const version of ["0.1.8", "0.1.9"]) {
    assert.throws(
      () =>
        applyReleaseToFeeds(currentFeeds(null, null), manifest(version), "v0.1.9-beta.2", {
          rootVersion,
          owner,
          repo,
        }),
      /version/i,
    )
  }
})

// 13 November: beta 5 was signed as `0.1.9` while the beta feed announced `0.1.9-beta.5`, and the
// updater of beta 4 (tauri-plugin-updater 2.14.1) refused it as a possibly tampered feed. A release
// whose signatures name another version than the feed must not be published.
test("every signature must be bound to the version the feed announces", () => {
  const options = { rootVersion, owner, repo }
  assert.throws(
    () =>
      applyReleaseToFeeds(
        currentFeeds(null, null),
        manifest("0.1.9-beta.5", "0.1.9"),
        "v0.1.9-beta.5",
        options,
      ),
    /signed for version 0\.1\.9.*0\.1\.9-beta\.5/i,
  )
  assert.throws(
    () =>
      applyReleaseToFeeds(
        currentFeeds(null, null),
        manifest("0.1.9-beta.5", null),
        "v0.1.9-beta.5",
        options,
      ),
    /signature.*version/i,
  )
  const garbled = manifest("0.1.9-beta.5")
  garbled.platforms["linux-x86_64"].signature = "not a minisign signature"
  assert.throws(
    () => applyReleaseToFeeds(currentFeeds(null, null), garbled, "v0.1.9-beta.5", options),
    /signature/i,
  )
  const extra = manifest("0.1.9-beta.5")
  extra.platforms["windows-x86_64-msi"] = {
    signature: signature("windows-x86_64-msi", "0.1.9"),
    url: `https://github.com/${owner}/${repo}/releases/download/v0.1.9-beta.5/asset.msi`,
  }
  assert.throws(
    () => applyReleaseToFeeds(currentFeeds(null, null), extra, "v0.1.9-beta.5", options),
    /signed for version/i,
  )

  const stable = applyReleaseToFeeds(currentFeeds(null, null), manifest("0.1.9"), "v0.1.9", options)
  assert.equal(stable.stable.version, "0.1.9")
})

const [major, minor, patch] = packageVersion.split(".").map(Number)

test("feeds CLI writes only the eligible feeds that advance", (context) => {
  const directory = mkdtempSync(join(tmpdir(), "amby update feeds "))
  context.after(() => rmSync(directory, { recursive: true, force: true }))
  const manifestPath = join(directory, "latest manifest.json")
  const feedDirectory = join(directory, "feed files")
  const publish = (version) => {
    writeFileSync(manifestPath, JSON.stringify(manifest(version)), "utf8")
    execFileSync(
      process.execPath,
      [
        resolve("scripts/update-channels.mjs"),
        "feeds",
        "--tag",
        `v${version}`,
        "--manifest",
        manifestPath,
        "--feed-dir",
        feedDirectory,
      ],
      { env: { ...process.env, GITHUB_REPOSITORY: `${owner}/${repo}` } },
    )
  }
  mkdirSync(feedDirectory)
  const betaPath = join(feedDirectory, "beta.json")
  const beta = `${JSON.stringify({ ...manifest(`${packageVersion}-beta.1`), release_tag: `v${packageVersion}-beta.1` })}\n`
  writeFileSync(betaPath, beta)
  publish(`${packageVersion}-dev.123`)
  assert.deepEqual(readdirSync(feedDirectory).sort(), ["beta.json", "dev.json"])
  assert.equal(readFileSync(betaPath, "utf8"), beta)
  const dev = readFileSync(join(feedDirectory, "dev.json"), "utf8")
  const devFeed = JSON.parse(dev)
  assert.equal(devFeed.version, `${packageVersion}-dev.123`)
  assert.equal(devFeed.release_tag, `v${packageVersion}-dev.123`)
  for (const asset of Object.values(devFeed.platforms)) {
    assert.equal(signedVersion(asset.signature), devFeed.version)
    assert.ok(asset.url.includes(`/download/${devFeed.release_tag}/`))
  }

  publish(`${packageVersion}-beta.2`)
  assert.equal(JSON.parse(readFileSync(betaPath, "utf8")).version, `${packageVersion}-beta.2`)
  assert.equal(readFileSync(join(feedDirectory, "dev.json"), "utf8"), dev)
})

test("validates every installer-qualified asset in latest.json", () => {
  const candidate = manifest("0.1.9-beta.2")
  candidate.platforms["windows-x86_64-msi"] = {
    signature: signature("windows-x86_64-msi", "0.1.9-beta.2"),
    url: "https://example.org/foreign-installer.msi",
  }

  assert.throws(
    () =>
      applyReleaseToFeeds(currentFeeds(null, null), candidate, "v0.1.9-beta.2", {
        rootVersion,
        owner,
        repo,
      }),
    /url|repository/i,
  )
})

test("config CLI handles spaced output paths and prints a normalized path", (context) => {
  const directory = mkdtempSync(join(tmpdir(), "amby release config "))
  context.after(() => rmSync(directory, { recursive: true, force: true }))
  const outputPath = join(directory, "tauri release config.json")

  const stdout = execFileSync(
    process.execPath,
    [
      resolve("scripts/update-channels.mjs"),
      "config",
      "--tag",
      `v${packageVersion}-beta.2`,
      "--output",
      outputPath,
    ],
    { encoding: "utf8" },
  )

  assert.equal(stdout.trim(), resolve(outputPath).replaceAll("\\", "/"))
  const config = JSON.parse(readFileSync(outputPath, "utf8"))
  // The build is versioned as the beta, so Tauri signs it for the version its feed announces.
  assert.equal(config.version, `${packageVersion}-beta.2`)
  assert.equal(config.bundle.createUpdaterArtifacts, true)
  assert.equal(
    config.bundle.windows.wix.version,
    windowsInstallerVersion(packageVersion, `v${packageVersion}-beta.2`),
  )
})

test("config CLI versions a stable build with its plain version", (context) => {
  const directory = mkdtempSync(join(tmpdir(), "amby release config "))
  context.after(() => rmSync(directory, { recursive: true, force: true }))
  const outputPath = join(directory, "stable.json")
  execFileSync(process.execPath, [
    resolve("scripts/update-channels.mjs"),
    "config",
    "--tag",
    `v${packageVersion}`,
    "--output",
    outputPath,
  ])
  const config = JSON.parse(readFileSync(outputPath, "utf8"))
  assert.equal(config.version, packageVersion)
  assert.equal(
    config.bundle.windows.wix.version,
    windowsInstallerVersion(packageVersion, `v${packageVersion}`),
  )
})

test("dev tags preserve the full numeric identifier and have no MSI version", () => {
  const tag = "v256.0.655-dev.18446744073709551616"
  assert.deepEqual(parseReleaseTag(tag, "256.0.655"), {
    tag,
    version: tag.slice(1),
    baseVersion: "256.0.655",
    channel: "dev",
    betaNumber: null,
  })
  assert.equal(windowsInstallerVersion("256.0.655", tag), null)
  assert.equal(parseReleaseTag("v0.1.9-dev.1").baseVersion, "0.1.9")
  for (const tag of ["v0.1.8-dev.1", "v0.1.10-dev.1"]) {
    assert.throws(() => parseReleaseTag(tag, rootVersion), /version/i)
  }
  for (const invalid of ["dev.0", "dev.01", "dev.1.extra", "nightly.1", "dev.1\n"]) {
    assert.throws(() => parseReleaseTag(`v0.1.9-${invalid}`, rootVersion), /tag/i)
  }
})

test("feeds follow stable, beta, dev eligibility and never roll back", () => {
  const apply = (feeds, version) =>
    applyReleaseToFeeds(feeds, manifest(version), `v${version}`, {
      rootVersion: version.split("-")[0],
      owner,
      repo,
    })
  const stable = currentFeeds("0.1.8", null).stable
  const beta = apply({ stable }, "0.1.9-beta.1")
  assert.equal(beta.stable, stable)
  assert.equal(beta.beta.version, "0.1.9-beta.1")
  assert.equal(beta.dev, beta.beta)

  const dev = apply(beta, "0.1.10-dev.9007199254740992")
  assert.equal(dev.stable, stable)
  assert.equal(dev.beta, beta.beta)
  assert.equal(dev.dev.version, "0.1.10-dev.9007199254740992")
  const next = apply(dev, "0.1.10-dev.9007199254740993")
  assert.equal(next.dev.version, "0.1.10-dev.9007199254740993")
  const lateBeta = apply(next, "0.1.9-beta.2")
  assert.equal(lateBeta.dev, next.dev)
  assert.equal(lateBeta.beta.version, "0.1.9-beta.2")

  const newerBeta = apply(lateBeta, "0.1.11-beta.1")
  assert.equal(newerBeta.dev, newerBeta.beta)
  const final = apply(newerBeta, "0.1.11")
  assert.equal(final.stable.version, "0.1.11")
  assert.equal(final.beta, final.stable)
  assert.equal(final.dev, final.stable)
  assert.deepEqual(apply(final, "0.1.10-dev.999"), final)
})

test("config CLI generates dev signing config without a WiX override", (context) => {
  const directory = mkdtempSync(join(tmpdir(), "amby release config "))
  context.after(() => rmSync(directory, { recursive: true, force: true }))
  const outputPath = join(directory, "dev.json")
  execFileSync(process.execPath, [
    resolve("scripts/update-channels.mjs"),
    "config",
    "--tag",
    `v${packageVersion}-dev.123`,
    "--output",
    outputPath,
  ])
  assert.deepEqual(JSON.parse(readFileSync(outputPath, "utf8")), {
    version: `${packageVersion}-dev.123`,
    bundle: { createUpdaterArtifacts: true },
  })
})

test("version check accepts canonical dev tags and rejects malformed prereleases", () => {
  const check = (suffix, base = packageVersion) =>
    execFileSync(process.execPath, ["scripts/check-version-sync.mjs"], {
      env: { ...process.env, RELEASE_TAG: `v${base}${suffix}` },
      stdio: "pipe",
    })
  check("-dev.100")
  assert.throws(() => check("-dev.100", `${major}.${minor}.${patch + 1}`), /version/i)
  check("-beta.2")
  check("")
  for (const suffix of ["-beta.0", "-beta.01", "-dev.0", "-dev.01", "-nightly.1", "-dev.1\n"]) {
    assert.throws(() => check(suffix), /invalid release tag/i)
  }
})
