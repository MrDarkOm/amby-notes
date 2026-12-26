// The Android version code of a release (docs/update-system.md, "Android"). The Rust copy of this
// rule is src-tauri/src/android_update.rs; both are tested against the same table.

/** The largest code Google Play and Android accept. */
export const MAX_VERSION_CODE = 2_100_000_000

const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-(beta|dev)\.([1-9]\d*))?$/

/** `(major*1000000 + minor*1000 + patch)*1000 + n`: beta k = k, dev k = 400 + k, final = 999. */
export function androidVersionCode(version) {
  const match = VERSION.exec(version)
  if (!match) throw new Error(`Invalid release version: ${version}`)
  const [major, minor, patch] = match.slice(1, 4).map(Number)
  const kind = match[4]
  const sequence = Number(match[5] ?? 0)
  if (minor > 999 || patch > 999) {
    throw new Error(`Android version out of range: minor and patch must be <= 999 (${version})`)
  }
  const n = kind === "beta" ? sequence : kind === "dev" ? 400 + sequence : 999
  if ((kind === "beta" && sequence > 399) || (kind === "dev" && n > 998)) {
    throw new Error(`Android preview number out of range: beta 1..399, dev 1..598 (${version})`)
  }
  const code = (major * 1_000_000 + minor * 1000 + patch) * 1000 + n
  if (code > MAX_VERSION_CODE) throw new Error(`Android version code out of range (${version})`)
  return code
}
