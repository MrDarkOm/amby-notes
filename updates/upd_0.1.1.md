# Amby 0.1.1 — September 8, 2026

The first update release: Amby can now update itself from signed GitHub releases.

## ✨ Highlights

- **Built-in updates.** Amby checks GitHub Releases for a new version and installs only builds signed with its key.
- **Update settings.** Settings → General → Updates shows the current version, a switch for automatic checks and a "Check now" button.
- **Visible progress.** Download and install show a status and progress bar, and Amby asks before restarting to install.

## 🗂 Interface

- The automatic-check setting is saved for the whole app and stays in step between the main window and the Settings window.

## 🔒 Security

- An update package that is unsigned or was altered is refused.
- Only the main window and the Settings window may check for, install or restart into an update.

## For developers

- A GitHub Actions workflow builds macOS, Windows and Linux, writes `latest.json` and publishes the release only after every platform succeeds; local builds do not need the release key.
- npm, Rust and Tauri versions are checked for a match before a release build. Unreleased changes accumulate in a public change log; the patch version is raised once per requested release.
- Tests cover the update settings, progress calculation and Tauri permissions; the Linux dialog build and CI dependencies are fixed.
