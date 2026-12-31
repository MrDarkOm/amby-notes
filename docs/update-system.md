# Application update system

Amby uses the Tauri updater. Update archives are verified with the public key
embedded in `src-tauri/tauri.conf.json`; unsigned or incorrectly signed
artifacts are rejected before installation.

## Channels and release identity

The persisted update preference contains `channel: "stable" | "beta" | "dev"` and
`autoUpdate`. Existing preferences without a channel, and invalid values, default
to Stable while preserving the automatic-update setting.

- **Stable** offers only final releases and is the default.
- **Beta** offers beta and final releases.
- **Dev** offers unfinished builds from development, beta releases, and final releases.
  Back up your vault before using Dev builds.
- Both manual checks and automatic startup checks use the selected channel.
  Changing the channel does not start an installation. Every channel requires a
  newer version than the installed one, including after switching channels.
- A manual check result belongs to the channel it checked. Changing channels
  discards it; an installation already requested by the user finishes normally.

Native `updater.rs` owns fixed HTTPS endpoints and version comparison. JavaScript
cannot supply an endpoint or enable downgrades through the check command. Only
`main` and `settings` WebViews may check. They receive a WebView-owned updater
resource and have permission for separate signed download and install commands
and resource cleanup. The app checks the channel through its native command and
flushes edits between the two commands.

Each branch stores its own plain package version. Tags use that exact numeric
base, with a suffix for Dev and Beta. For example, main can be at `0.1.9`, beta
can be at `0.1.10` with `v0.1.10-beta.6`, and dev can be at `0.1.11` with
`v0.1.11-dev.1`. Existing feed entries are read without a package-version check.

Release binaries embed `AMBY_RELEASE_TAG` and display and compare the full SemVer
identity without the leading `v`. A local build without a release tag uses its
package version. SemVer still orders the numeric base first. Within a base,
beta sorts before Dev, and both sort before the final release. Within each
prerelease kind the sequence number sorts numerically.

The generated release config sets the Tauri `version` to the full release
version (for example, `0.1.11-dev.1`), because Tauri writes it into every updater signature
and `tauri-plugin-updater` 2.14+ refuses a package whose signed version differs
from the version its feed announces (a guard against a tampered, unsigned feed).
Betas up to 0.1.9-beta.5 were signed as plain `0.1.9`, so beta 4 (the first
build with plugin 2.14) could not install beta 5. The check concerns the package
being installed, so every earlier build installs 0.1.9-beta.6 and later.
NSIS uses a numeric file version and MSI uses its own number below. Before a release is
published, `update-channels.mjs feeds` rejects a `latest.json` whose version or
any signature's version differs from the release version.
When an update cannot be installed, the settings line and the journal entry of
the automatic update name the version and link to its GitHub release
(`releases/tag/v<version>`) so it can be downloaded by hand.

Windows MSI compares only three numeric fields. Release automation assigns its
internal version automatically: `major.minor.(patch * 100 + betaNumber)` for
betas, and `major.minor.(patch * 100 + 99)` for finals. Thus beta 2 uses `0.1.902`
and its final uses `0.1.999`; users still see `0.1.9-beta.2` and `0.1.9`.
The helper rejects beta numbers outside 1–98, patch numbers above 654, and
major/minor numbers above 255 before packaging. A later numbering policy would
need an explicit migration before reaching those limits. Dev builds ship NSIS
on Windows x64 and arm64, so Dev sequence numbers are independent of MSI limits.
Amby never offers a Dev package to a Windows MSI installation because installing
the NSIS package would create a second copy.

## Revealing the Dev channel

Install the first Dev build manually if your current version predates the Dev
channel. To reveal Dev in Settings → About → Updates, use either option:

- Add `"devChannel": true` to the top level of the global `settings.json`,
  beside `prefs`, and start Amby. Use the boolean value `true`. Settings saves
  preserve the original value.
- Launch the desktop executable with `--dev-updates`. On macOS, with Amby
  closed, run `open -a Amby --args --dev-updates`. This form of `open` reuses a
  running app instead of starting a process with the supplied arguments. A
  second desktop process reveals Dev in the existing session when the platform
  forwards its arguments through the single-instance plugin.

Selecting Dev saves the update channel. It stays visible and automatic checks
still use it on subsequent launches, including Finder launches without the
flag. Switching away hides Dev when neither opt-in applies.

## Static channel feeds

The release workflow maintains an independent, generated, data-only Git branch
`update-feed` containing `stable.json`, `beta.json`, and `dev.json`. Clients request raw HTTPS
files rather than querying GitHub's release-list API at every startup:

- Stable: `https://raw.githubusercontent.com/MrDarkOm/amby-notes/update-feed/stable.json`
- Beta: `https://raw.githubusercontent.com/MrDarkOm/amby-notes/update-feed/beta.json`
- Dev: `https://raw.githubusercontent.com/MrDarkOm/amby-notes/update-feed/dev.json`

A Dev release can advance only the Dev feed. A beta can advance the Beta and
Dev feeds, and a final release can advance all three. Publication is serialized
and advances each eligible file only when the release is newer by SemVer. The helper preserves Tauri artifact
URLs and signatures, replaces `version` with the complete release identity, and
adds `release_tag`. It requires all six architecture targets and checks
that every platform asset has a signature and uses a repository HTTPS URL before
publishing a feed. Cryptographic signature verification happens in the native
updater before installation.

On request failure Dev checks fall back to Beta, then Stable. Beta checks fall
back to Stable. All three channels can use the legacy
`/releases/latest/download/latest.json` endpoint as their final fallback. It
serves only final releases. A valid feed with no eligible update ends the check.
For example, an MSI installation on Dev waits for an eligible beta or final
release to appear on that feed.

## Android

The Android app updates itself from an APK attached to the GitHub release. Android always asks the
person to confirm the installation, so no text may promise a silent update.

### Identity and version code

The application ID is `io.github.mrdarkom.amby` and never changes. The Gradle namespace, the Kotlin
packages, the JNI names and the Android Tauri identifier stay `local.amby.spike`: they are not
visible identity, and `--config '{"identifier":"local.amby.spike"}'` must match the namespace. Earlier
spike builds used that name as their ID too, so they are a different app and do not update.

The version name is the full release version (`0.1.11-beta.1`). The version code is
`(major*1000000 + minor*1000 + patch)*1000 + n`: beta k gives `n = k` (1–399), Dev k gives
`n = 400 + k` (k 1–598), a final release gives 999. This is the SemVer order above. Minor and patch
above 999 and codes above 2100000000 are refused. The rule lives in
[android-version.mjs](../scripts/android-version.mjs) with a Rust twin in
[android_update.rs](../src-tauri/src/android_update.rs); both are tested against one table.

### Feeds

`android-stable.json`, `android-beta.json` and `android-dev.json` live on the `update-feed` branch
beside the desktop feeds. They are separate because CI publishes the desktop feeds before the APK is
signed. The CI job checks the existing branch out and adds only its own three files, so these stay.

Each file holds `version`, `release_tag`, `version_code`, `url`, `sha256`, `size`, `min_sdk` and
`notes`. These are checked strictly; a field the app does not know is ignored, so a later release
can add one without stopping the updates of installed apps. The URL must be
`https://github.com/MrDarkOm/amby-notes/releases/download/<release_tag>/<name>.apk`. Limits: 64 KiB
per feed, 16 KiB of notes, 300 MiB per APK.

Channel rules and fallback order are those of the desktop (Dev, then Beta, then Stable). There is no
`latest.json` fallback: that manifest describes desktop packages.

### In the app

- With "Check for updates at startup" on, the app checks in the background after its settings load.
  A newer version gives one warning-level card in the notification centre. Nothing is downloaded.
- Settings → About → Updates has the channel, the startup check, "Download over mobile data" (off by
  default), the check and the update button. The Dev choice appears only as described under
  "Revealing the Dev channel"; the phone has no launch flag.
- "Update to X" downloads into the private cache, checking size and SHA-256. With the switch off,
  Android's `NET_CAPABILITY_NOT_METERED` is asked before the download and about once a second during
  it; a metered or unknown network stops it. A finished download is kept and reused.
- The text is saved (the same flush as the desktop) before the file is handed to Android, and once
  more before the confirmation window opens. A failed save abandons the installation.
- [AppUpdatePlugin.kt](../src-tauri/gen/android/app/src/main/java/local/amby/spike/AppUpdatePlugin.kt)
  accepts only a file from that cache folder with the installed package name, a higher version code
  and the same signing certificates, then uses a `PackageInstaller` session. A single rotated key is
  also accepted when its signing history (Android 9+) holds the installed certificate; the installer
  verifies that proof. Its receiver is not exported. If installs from Amby are not allowed, the app
  explains it and opens the system screen.
- A confirmation that can no longer be shown (the process died) or that the person left without an
  answer (about ten seconds back in the app) ends as cancelled. "Update to X" starts a new session
  from the downloaded file; the abandoned one is removed then.

### Testing updates on a device

A build made with `--features android-test-feed` and `AMBY_ANDROID_TEST_FEED` set reads `<base>/android-<channel>.json` and accepts
APKs only under `<base>/<release_tag>/`. The base must be HTTPS with a certificate the phone trusts,
or HTTP on the loopback interface (`http://127.0.0.1:8000` with
`adb reverse tcp:8000 tcp:8000`). The value is fixed at build time and such a build logs a warning at
start. `release:android` refuses to run while the variable is set. Never hand such a build out.

### The signing key

The key exists only on the owner's Mac: never in the repository, in CI, in logs or in command
arguments. Create it once, outside the repository (`keytool` asks for the password):

```bash
keytool -genkeypair -keystore "$HOME/Keys/amby-android.p12" -storetype PKCS12 \
  -alias amby -keyalg RSA -keysize 4096 -validity 10950 -dname "CN=Amby"
keytool -list -v -keystore "$HOME/Keys/amby-android.p12" -alias amby | grep SHA256
```

Put the `SHA256` value (public) into
[android-signing-certificate.sha256](../src-tauri/android-signing-certificate.sha256) and commit it.
Back up the keystore file and its password in two places, one of them off this Mac.

A rotated key (an `apksigner` lineage) is accepted by installed apps, but the release command does
not sign with a lineage yet.

**Losing the key or its password cannot be repaired.** Android refuses an update signed by another
key. People would have to uninstall Amby and install it again, and uninstalling deletes the notes
kept inside the app. Unless they are synced or exported first, those notes are lost.

Point the release command at the key with `AMBY_ANDROID_KEYSTORE` (and `AMBY_ANDROID_KEY_ALIAS` if
not `amby`), or with a git-ignored `.release-android.json`:

```json
{
  "keystore": "/Users/you/Keys/amby-android.p12",
  "alias": "amby",
  "keychainService": "amby-android"
}
```

Without `keychainService`, `apksigner` asks for the password. With it, the password is read from the
Keychain and passed to `apksigner` on standard input. Store it with
`security add-generic-password -a "$USER" -s amby-android -w` (it prompts).

### Releasing the APK

1. Check out the release tag with a clean tree, with `JAVA_HOME`, `ANDROID_HOME` and `NDK_HOME` set.
2. `npm run release:android -- --tag vX` builds, aligns, signs and verifies (certificate, package,
   version code), then writes `Amby_<version>_android_arm64.apk` and the changed feed files to
   `build/android-release/<version>/`. It publishes nothing and prints the steps.
3. After the desktop release of that tag is published, `--publish` (on the owner's request) uploads
   the APK and pushes the feeds. It can be run again after a failure: an existing output folder is
   reused if its APK still passes the signer, package and hash checks, an uploaded asset is accepted
   only if its size and digest equal the local file, and a rejected feed push is retried once on a
   fresh fetch. A published file or feed entry of the same release is never replaced.

The website shows its Android card only when the latest stable release has an
`_android_arm64.apk` asset.

## Testing the bundled CLI before beta

Run the [desktop CLI bundle checks](../.github/workflows/check-cli-bundles.yml)
for Linux AppImage and Windows MSI and NSIS. The checks run the packaged
executable with a disposable vault, then use it to issue scoped MCP requests
and delegate structural edits to a running desktop. On macOS, pass the
installed `Amby.app/Contents/MacOS/amby` path to
`node scripts/check-bundled-cli.mjs`.

Also test the signed release upgrade in a disposable profile. Save the MCP
client configuration once with the installed CLI path and a folder-scoped
grant. Apply the update and restart the client with that same configuration.
Append to an existing note in the granted folder and confirm that a write to a
note outside it is denied and leaves the file intact. For a previous release
without the CLI, check that the upgrade installs the executable at the
documented path before creating the client configuration.

## Startup behavior

When automatic updates are enabled in the hydrated preferences, the main
production window checks the update endpoint before mounting the workspace.
The HTTPS check also checks connectivity; its total budget across fallback
endpoints is five seconds. Manual checks have a thirty-second budget.
There is no separate network probe, confirmation dialog, or update notification.
If a newer signed update is available, Amby downloads and installs it, then
restarts. The old workspace stays unopened during installation and restart; the window
shows the download progress and the installation step instead.

No update, an unreachable endpoint, or a failed download/signature check allows
the current version to open. Failures are recorded in diagnostics without a
popup. Each launch runs one shared check, including under React StrictMode.
Changing the automatic-update preference after startup applies on the next
launch. Browser development, Tauri development, and secondary windows do not
automatically install updates. Manual checks and their progress UI remain
available in settings.

Installing replaces the program and restarts it, so the update is split into download and
install, and the edits are flushed between them (SAVE-04). `flushEditingWindows`
(`src/lib/flush-all-windows.ts`) asks every editing window, the main window and detached note
windows, to run the same flush as its close handler and waits for all answers (twenty seconds at
most). A window answers "safe" when each edit is in its file or in a written recovery draft. If
any window cannot say so, or does not answer, nothing is installed: the settings show a line
that open edits could not be saved and the same button tries again. The downloaded update is kept
for that retry.

This startup sequence is shared by Windows, macOS, and Linux. On macOS and
Linux the native installer returns after replacement; Amby explicitly calls
the process plugin's `relaunch()` before allowing the workspace to open.
macOS updates replace the installed `.app` bundle without an Amby dialog.
The bundle must be in a location writable by the current user for installation
without OS authorization; the updater may request administrator privileges
for protected locations. Amby does not bypass that authorization.

Linux releases use **AppImage** so updating the application does not invoke a
package manager or a password dialog. Keep the AppImage in a user-writable
directory. Existing `.deb` and `.rpm` installations skip automatic startup
installation: Tauri's native updater invokes `pkexec`/graphical sudo for those
packages. Manual updates remain available. The main window has only the narrow
`core:app:allow-bundle-type` permission to identify this case; no filesystem
scope or privilege escalation permission is added.

Native installed-version smoke tests must run on macOS (arm64 and x64) and
Linux AppImage as well as Windows; the arm64 Windows and Linux builds have no
smoke machine yet, so their first release is a beta for owners of such devices. Unit tests with mocked IPC check installation
ordering and the package guard, but do not verify platform replacement or signing.

Windows uses the updater's `quiet` installer mode, with no installer progress
window. Quiet MSI updates require a per-user installation or an already elevated
process; they cannot request administrator privileges. This setting does not
bypass Windows permissions or platform trust checks. Installed-version smoke
tests must cover the actual signed installer distributed by the release workflow.

See the [Tauri updater documentation](https://v2.tauri.app/plugin/updater/) for
platform restart behavior and Windows installer modes.

## One-time GitHub setup

The matching private key is generated locally at
`.tauri/amby-updater.key` and is intentionally ignored by Git. Back it up in a
secure password manager before publishing the first update. Losing it prevents
existing installations from accepting future updates.

Add the complete private-key contents to the repository Actions secret
`TAURI_SIGNING_PRIVATE_KEY`. The generated key currently has no password, so
`TAURI_SIGNING_PRIVATE_KEY_PASSWORD` may be omitted or left empty. If the key is
replaced with a password-protected key, add its password as that second secret.

Platform code signing and notarization are separate from updater signatures.
Production releases must still satisfy the macOS and Windows signing gates.

## Publishing a release

1. Prepare `updates/upd_<version>.md` for the package version currently on dev.
2. Run `npm run version:check`, `npm run verify`, and `npm run build`. Commit and
   push when the owner authorizes it.
3. With authorization, run `npm run promote -- beta` and tag `v<version>-beta.1`
   on beta. Freeze beta for fixes and immediately raise dev's version as part of
   that cycle. Keep the beta version in beta's manifests until the final release.
4. With authorization, run `npm run promote -- main` and tag `v<version>` on
   main. The final tag allows the next dev-to-beta promotion. Push, promotion,
   tagging and publication each require the owner's explicit request.
5. The `Release` workflow first runs the full gate on Linux plus the Rust tests on
   Windows and macOS and the WebKit editor suite on macOS. It then builds macOS
   arm64/x64, Linux x64/arm64 AppImages and Windows x64 (NSIS + MSI) / arm64 (NSIS
   only: WiX has no arm64 support), signs the updater artifacts in one draft, and
   publishes it with `latest.json` only after every platform succeeds. The workflow
   embeds the release tag, generates the MSI override, and updates the static
   channel feeds after publication. Windows arm64
   is cross-compiled on x64 Windows; Linux arm64 is built on a native arm64 runner.
6. Verify the release assets and run an installed-version update smoke test
   before declaring the update path verified on that platform. A successful local
   native build does not prove an installed-version update on Windows or Linux.

### Publishing a Dev build

1. On a clean `dev` checkout that matches `origin/dev`, run
   `npm run release:dev` to preview the tag and commit. The command fetches first
   and selects the next `v<version>-dev.N` tag at dev's package version. A beta or
   final tag at that version means it already belongs to beta or stable. Raise
   dev's version through the authorized cycle first.
2. On the owner's explicit request, run `npm run release:dev -- --push` to
   create the annotated tag and push only that tag.
3. The same full release gate and signing workflow validate the Dev tag on
   `origin/dev`, build all six updater targets, and publish a GitHub prerelease.
   Windows x64 ships NSIS for Dev builds. The release body has a Dev testing banner, the downloads and a link to
   the pending notes in `updates/upd_next.md` at that tag: the list of a whole cycle does
   not fit into an environment variable on Windows. A heading-only notes file is valid.

The workflow validates each tag against its channel's rule and the synchronized
application version sources. Draft and prerelease GitHub releases are not used by the
`/releases/latest/` updater endpoint.
