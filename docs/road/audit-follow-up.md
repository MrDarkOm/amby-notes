# Amby 0.1.11 — audit follow-up and Android work schedule

Status on 2026-12-17 · Planned on dev at b2e844ae. No implementation or release is authorized by this file.
Android remains the first product priority. The December audit is evidence at one revision. This plan
supersedes its priority and effort estimates. It is self-contained even without the local Russian transcript.

| Queue  | Outcome                                                                                 | Status                                            | Five-hour windows                  |
| ------ | --------------------------------------------------------------------------------------- | ------------------------------------------------- | ---------------------------------- |
| F1–F4  | Preserve identity, report incomplete reads, handle bursts, review dependency exceptions | W2 validated in isolation                         | 1–2, reserve 1                     |
| M0–M5  | Measure and trim startup during [Android development](mobile.md)                        | M0–M3 done, M1-B rejected, M4–M5 need a phone     | 3–5 distributed across mobile work |
| B1–B10 | Storage, editor, sync and maintenance work                                              | Deferred until triggered                          | Estimate per selected item         |
| A1–A5  | Android product itself                                                                  | A2–A3 and A4-0 on emulator, A1 at Д.8, phone open | Separate forecast below            |

### W5 handoff · 2026-12-16/17 · dev b2e844ae

22:05–01:00 Helsinki, closed early at the Anthropic weekly reserve. Opus 5.5 coordinated, reviewed, integrated and
kept this plan. Sonnet 5.5 medium built, signed, launched, implemented and measured the Android work. Gemini 4 Neon
Medium (agy) delivered M2, M3, the startup scan, the emulator matrix, the mobile prototype, three research passes,
a cross-model guard review and the round-2 mobile guards. Codex/Luna stayed idle: OpenAI weekly 20% and
short window under 25% were below reserve. Nothing was committed, pushed, tagged or promoted.

| Workstream    | Verified outcome                                                                                                                                                                                                                                                                                                                           | Evidence                                                       |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------- |
| A2 packaging  | tauri-build writes `tauri.settings.gradle` only under `TAURI_ANDROID_PROJECT_PATH`, which the CLI sets. BuildTask runs the local CLI. ARM64 debug APK builds; static checks pass                                                                                                                                                           | Android `target/w5/report.md`                                  |
| A2 launch     | Disposable debug key (owner-authorized, emulator only). Onboarding renders; cold start median 290 ms (5 runs); app-private data only; no outbound traffic                                                                                                                                                                                  | `target/w5/launch/`                                            |
| Shell guards  | Automatic and manual update checks, window size restore and resizing skipped in a mobile WebView (two rounds, red-first). Back on the root screen backgrounds the app: tao's `exit()` raced RenderThread and aborted                                                                                                                       | `target/w5/s1/`                                                |
| A3-0          | Seeded vault: 9 files byte-identical after open, BOM/CRLF kept, edits survive force-stop, watcher in background and foreground, conflict and recovery notices, WAL index                                                                                                                                                                   | `target/w5/a3/`                                                |
| A3-1          | Mobile `open_vault` creates or reuses one vault at `no_backup/Amby/vaults/Amby`, granted like a picked folder. 4 host tests (red shown afterwards). Note persists through force-stop and relaunch                                                                                                                                          | `target/w5/a3-1/`                                              |
| Backups       | `allowBackup=false` plus backup and data-extraction rules excluding every domain; package flags lack ALLOW_BACKUP. Owner-delegated data-safety decision: restore via sync only                                                                                                                                                             | `target/w5/a3-1/backup/`                                       |
| M2, M3a, scan | Static JS 4,396,988 → 3,529,303 bytes (Lucide catalog deferred, emoji table, canvas type-only import). Android timing unchanged within noise                                                                                                                                                                                               | `target/m0a`, `target/mscan-fix/`                              |
| M1-B          | Rolldown groups cut 293,450 more bytes but no launch gain (macOS 20×, emulator 7×). No gain on the Poco X5 Pro either (W6). Rejected; patch kept in `target/integration-w1-w5/mscan-fix/`                                                                                                                                                  | `target/m1b/`, Android `target/w5/m1b/`                        |
| Style scan    | Generated icon data excluded from Tailwind sources; 6 stray utilities left the CSS; boundary test mirrors it                                                                                                                                                                                                                               | this tree                                                      |
| Release build | Release-profile APK 50.7 MB (debug 498 MB), stripped, 16 KiB aligned. Emulator medians over 7 launches: tree 847 ms (debug 1259), editable 1309 ms (1709), PSS 148 MB (~183). No release signing config yet                                                                                                                                | Android `target/w5/rel/`                                       |
| Integration   | All Android source changes now also live in this tree. rustfmt; amby-core 1,207 tests; 65 focused amby-notes tests; strict Clippy; 3,776 Vitest plus 41 focused after round 2; WebKit e2e 24/24; typecheck, lint, build, docs pass                                                                                                         | `target/w5-int-*.log`, `target/w5-e2e-final.log`               |
| Final smoke   | Combined debug APK on the emulator: install, onboarding, vault, two notes; intact after force-stop, `am kill` and relaunch; Back backgrounds; no panic, abort or desktop-only warnings; owner-only files, no staging leftovers, no ALLOW_BACKUP                                                                                            | Android `target/w5/final/`                                     |
| A1 design     | Owner decisions and screen map approved. Prototype ready for owner review at Д.8                                                                                                                                                                                                                                                           | `/private/tmp/ambyw5/m2/design/mobile-prototype/`              |
| A4-0 secrets  | `android-native-keyring-store` 2.0.0 + `keyring-core` (Android-only deps, MIT/Apache) back `SecretStore` on Android: AES-256-GCM Keystore key without user auth, app-private prefs. Host tree has neither crate. Emulator: survives force-stop and relaunch, gone after `pm clear`, plaintext nowhere on disk. Temporary self-test removed | Android `target/w5/a4-0/`, `target/w5-keystore-verified.md` §7 |
| A3-2 files    | Android pickers return `content://`; five call sites mapped onto `tauri-plugin-fs` streams. 0.1.11 needs only photo and text import; exports later; plugin packages stay desktop-only                                                                                                                                                      | `target/w5-android-files.md`                                   |

**Quota use.** Anthropic: first session 4% → 88% by 00:35 (reset 00:40), second session 3% at 00:44; week
64% → 76% used, under the 80% ceiling (reset Dec 17 16:00). Google: week 83% → 74% left, five-hour 100% → 96%
(reset Dec 22). OpenAI unused (weekly 20%, short window under 25%).

**Housekeeping.** At the owner's request the disk went from 1.4 GB to about 117 GB free: stale Cargo build-script
outputs and incremental caches, eight finished worktrees (their uncommitted diffs and files archived in
`target/w5-archive/`), superseded APKs, measurement binaries and test-profile WebKit caches. Real app data and the
`amby-notes` cache were kept. Deleting `/tmp/amby-501-*` also removed the running Amby's CLI socket; restarting Amby
restores it. macOS `tmp_cleaner` deletes `/tmp` files untouched for three days, so a verified safety copy of all
three trees' uncommitted work is in `~/Codding/amby-worktree-backups/w5-2026-12-17/` (README explains restore).

**Blockers.**

- Phone verification needs the owner's phone and permission.
- Mockup approval (Д.8) gates all A1 shell code. The owner has four prototype questions open.
- A4 sync tests need a disposable local self-host server reachable from the emulator; never production services.
- `src-tauri/gen/android/` (BuildTask, debug signing, MainActivity Back, backup rules) is untracked; the owner must
  decide where the tracked Android template lives before it can be committed.
- The temporary `local.amby.spike` ID, the disposable key and the 498 MB debug APK are spike-only.
- Worktrees live in `/private/tmp` and are exposed to the three-day cleaner; keep the safety copy current or move them.

**Guard review (Neon, cross-model, verified by Opus).** Confirmed: the window-state hook and the manual update check
were still active in a mobile WebView (fixed in round 2 with red-first tests; the final APK logs neither warning). Dismissed with evidence: "vault outside
`no_backup`" (Tauri 2.12.5 `PathPlugin.kt:64-66` resolves `dataDir`, the app root) and "window show may abort startup"
(the app starts on the emulator). Recorded for A1/A3: pickers return `content://`; `system_open` falls back to
`xdg-open`; Start Over calls the desktop-only process relaunch; detached windows and title-bar actions; desktop
permissions in `capabilities/default.json` are not platform-scoped; `isMobileShell()` relies on the user agent.

**A3-3 whole-or-nothing publish (done).** Android denies hard links, so every no-replace publish took the copy
fallback, which streams into the final name; a kill mid-copy could leave a truncated note. Android now copies into a
staging sibling, syncs it and publishes with `renameat2(RENAME_NOREPLACE)`; the prepared source stays. Red-first host
tests 18/18, emulator test binary 19/19 on the EACCES path, full amby-core suite 1,207 passed. Desktop unchanged.
A kill mid-copy can leave a `.amby-tmp-*` staging file, which watcher and sync already ignore; cleanup is open.

**CSP finding (pre-existing, desktop too).** Tauri 2.12.5 adds a nonce to `style-src` on every platform
(`manager/mod.rs:96-104`), which makes browsers ignore the configured `'unsafe-inline'`. Two `<style>` injectors are
refused: emoji-mart (harmless: `picker-styles.ts` already adopts the vendored sheet) and `react-style-singleton`
under Radix modals, whose scroll-lock styles never apply, so the page behind a modal likely still scrolls. Neon
recommends `dangerousDisableAssetCspModification: ["style-src"]`, which keeps the script nonce. It is a security
configuration change: decide in W6 with a native build and a modal scroll check (`target/w5-agent-notes/agent-report-csp.md`).

**Next dispatch (W6).**

1. Owner: review the prototype and answer its four questions (Д.8). Only then Neon starts A1 navigation and screens,
   Opus reviews, Sonnet wires native pieces.
2. Sonnet: A3-2 photo and text import from `content://` through `tauri-plugin-fs` streams into the existing atomic
   import, tests first (`target/w5-android-files.md`). Then stale `.amby-tmp-*` staging cleanup on Android startup.
3. Sonnet: A4-1 route AI credentials through `SystemSecrets` on Android; then A4 sync against a disposable local
   self-host server on the emulator, interrupted-write scenarios first. Never production services.
4. Opus: decide the style-src nonce fix above; scope desktop-only permissions in `capabilities/default.json` by platform before A5; decide a Rust-provided
   platform flag to replace the user-agent check if A1 needs it.
5. Luna (when OpenAI allowance is above reserve): second-opinion review of A3-1, A3-3 and A4-0.
6. With the owner's phone and permission: install the release-profile APK signed with the disposable key, repeat the
   M0-A probe and the final smoke, and test the kept Rolldown patch.

### W6 phone check · 2026-12-17 · Poco X5 Pro

The owner authorized a test on their phone: Poco X5 Pro 5G (redwood), Android 14, HyperOS 2.0, arm64. Wireless
debugging used the isolated ADB server on port 5087 with the phone's mDNS name. Only the spike app
`local.amby.spike` and one temporary folder in `/data/local/tmp` (removed) were touched; the device log was never
cleared, and only the app's own process lines were read. HyperOS needs **Install via USB** on, or `adb install`
fails with `INSTALL_FAILED_USER_RESTRICTED`.

Release arm64 build from `android-0.1.11` at c37ff601, debuggable for fixture seeding only, disposable key. Seven
cold starts per variant with the W5 startup fixture; medians:

| Variant                       | Window (`am start`) | Rail     | Tree     | Editable | PSS     |
| ----------------------------- | ------------------- | -------- | -------- | -------- | ------- |
| A, first set                  | 486 ms              | 1,845 ms | 2,059 ms | 2,534 ms | ~207 MB |
| A, control set                | 489 ms              | 1,883 ms | 2,113 ms | 2,557 ms | ~188 MB |
| B (Rolldown groups), runs 3–6 | 525 ms              | 1,893 ms | 2,106 ms | 2,559 ms | ~186 MB |

- The phone is about twice as slow as the emulator (rail 790 ms, editable 1,309 ms). Most of the time to the first
  control is JavaScript start-up, so A1 start-up work should target it.
- B gives no gain on the phone either; its first three runs after installation were slower (warm-up). B stays
  rejected.
- First launch shows the language step in 732 ms. A saved edit survives a force-stop; no `.amby-tmp-*` remains; no
  panic, FATAL, FORTIFY or crash-buffer entries.
- **Finding:** the WebView draws under the status bar, so the top bar overlaps the clock. The A1 shell must apply
  safe-area insets (or the activity must stop drawing edge to edge).
- **Style CSP fix (owner approved):** `dangerousDisableAssetCspModification: ["style-src"]`. A measurement-only probe
  inserted a style element, a style attribute and an inline script. Before: all three blocked, 7 style refusals per
  run (emoji picker, CodeMirror). After: both styles applied, 0 style refusals, the inline script still blocked;
  the start-up scenario passes on the phone (2 runs) and the emulator (3 runs). This Android WebView words the refusal
  "Applying inline style violates…", so W5's "Refused to apply…" grep counted 0 on the phone.
- Evidence: `target/w6/phone/` (scripts, runs, logs, screenshots).

### Resume W6 · Opus coordination handoff

**Where to resume.** Since 2026-12-17 all W1–W5 work is committed on the local branch `android-0.1.11`
(from dev at b2e844ae; not pushed, not merged): sources, this plan, the combined changelog, the generated
`src-tauri/gen/android/` project and `design/mobile-prototype/`. Its one worktree is
`~/Codding/amby-worktrees/android-0.1.11`, outside `/tmp`. Its ignored `target/` holds the SDK, emulator and
scripts (`target/w4`, relocatable through `$PWD`), Android evidence (`target/w5`) and the earlier integration and
prototype evidence (`target/integration-w1-w5`, `target/m2-w5`). The `/tmp` worktrees were removed after their
content was verified in the branch.

**First check.** In the worktree run typecheck, `cargo fmt --all --check`, the focused Rust tests
(`amby-core atomic_fs`, `amby-notes` `sync::secrets mobile_vault updater state`) and `npm run docs:check`. Then
source `target/w4/env.sh` and rebuild with `target/w5/s1/build.sh`; it can pick the release APK
first, so sign the fresh debug APK. Unset `RUSTUP_HOME` for host Clippy. Use only the isolated emulator on ADB port 5087.

### W5 checkpoint · 2026-12-16 · dev b2e844ae

21:20–21:22 Helsinki. Codex generated the isolated Tauri Android project with
the temporary local.amby.spike identifier. Its template requests SDK 37.
Installed Android 37.0 and build tools 37.0.0 beside the existing SDK 36.
Gradle 9.6.1 starts with the isolated JDK 21. Android cargo check passed
with nine unused CLI warnings. The Gradle wrapper version check does not
verify the complete build. No APK, signing, Activity launch or device changes.

Short allowance reached its reserve. Next, verify Tauri Gradle integration
including tauri.settings.gradle and debug packaging in the isolated tree.
Signing requires explicit permission. Keep the emulator separate from physical
devices. A2 remains open.

### W4 follow-up · 2026-12-16 · dev b2e844ae

21:00–21:10 Helsinki. After SDK acceptance, Codex installed the stable tools
in the isolated Android worktree. No product integration or signing. The
earlier W4 license and native compiler blockers are resolved.

- **A2 builds.** Rust 1.100.0, NDK r29, API 24 diagnostic compiler, SDK 36.
  Locked offline default builds passed for amby-core, sync proto, core and
  client. The ARM64 AOSP API 36 emulator ran the linked library probe with
  in-memory SQLite, BLAKE3 and offline client construction. No server request.
- **Storage.** Three of 14 tests initially failed with EACCES from hard links
  in a writable emulator directory. Android now uses the existing exclusive
  copy fallback on this link error. All 15 passed, including a new prepared
  source preservation case and concurrent strict rename. These tests run
  under the emulator shell identity. Repeat in app-private storage.
- **Shell.** Desktop dialog, menu, CLI and plugin initialization needed
  platform guards. Mobile rejects desktop folder requests. With the temporary
  identifier `local.amby.spike` the Tauri debug library built and loaded
  on the emulator. JNI Rust_onCreate resolved but was not invoked. Nine
  unused CLI warnings remain. No APK, Activity launch, phone or UI approval.
- **Desktop controls on the Android branch of work.** 14 state and updater
  tests, 62 live storage cases, two WebKit cases, frontend build, strict
  library Clippy, formatting and navigation passed. The separate integrated
  desktop tree still owns the extra Obsidian case.
- **Next.** Keep A2 open. Confirm the application ID before packaging, review
  remaining desktop command access and verify Activity startup before A3.
  The emulator and its isolated ADB server were shut down.

### W4 checkpoint · 2026-12-16 · dev b2e844ae

19:44–19:55 Helsinki. A2 remains isolated from W1–W3. Sonnet advised on the
link check and Neon on ELF inspection using generic questions. Luna reviewed
platform branches and identified the Android rename risk. Codex reproduced it
in compiler output, changed the isolated spike and ran the checks.

**A2 partial.** JDK 21 runs in the isolated worktree. No existing SDK license
acceptance was found. The NDK, default arm64 builds, emulator and device
checks are pending. The macOS control library initialized an in-memory SQLite
index, verified a BLAKE3 vector and constructed an offline sync client. Its
export returned zero. Android test targets type-checked for sync/proto and for
sync/core with the diagnostic blake3/pure feature only.

The strict rename path for Android selected a metadata check followed by plain
rename. The isolated patch uses renameat2 with RENAME_NOREPLACE. Android arm64
compiler output confirms the syscall. The atomic module tests type-checked for
Android. The concurrent publication test ran on macOS only. All 14 atomic tests,
strict core Clippy, formatting and frontend build passed. The full core library
suite passed 1,191 cases and ignored six. Two Trash permission failures passed
separately outside the sandbox with disposable fixtures.

**M1 screening.** Six launches per build rotated through all six orders with
the W3 fixture. Both candidates passed 21 WebKit cases each. Median milliseconds
below are screening data only. Neither candidate improved editable time. Keep
the current configuration pending Android evidence.

| Omitted manual rules              | Static JS bytes | Editable | First Source | Typing |
| --------------------------------- | --------------: | -------: | -----------: | -----: |
| None                              |       4,403,448 |    718.5 |           39 |   26.5 |
| Both CodeMirror groups            |       4,109,738 |    740.5 |         40.5 |     27 |
| Both CodeMirror groups and Tiptap |       3,942,487 |    730.5 |         38.5 |   23.5 |

Removing only CodeMirror core increased startup JS to 4,598,764 bytes.
Removing only its language group saved 51 bytes. Removing only Tiptap left
4,236,208 bytes. All three kept CodeMirror view in the startup graph.

**Next.** After SDK license approval, supply the isolated NDK and run
`bash target/w4/build-android.sh` from the Android worktree. Verify a linked
arm64 library and the race on a disposable Android filesystem. The shell
still registers the desktop-only single-instance plugin and menu callback.
Keep the 18–24 window forecast until device checks. No A3 or delivery.

### W3 handoff · 2026-12-16 · dev b2e844ae

14:59–15:11 and 19:28–19:35 Helsinki. Work paused at the OpenAI reserve and
resumed for final checks after an observed reset. The isolated integration tree includes the reviewed Canvas,
Sketch and code block changes together with W1–W2. A regression test reproduced
a missing sibling note on ordinary Excalidraw files. Only the Obsidian wrapper
now skips loading its own note layer. Both cases pass. Build, types, lint and
610 focused tests passed. No changes were delivered to dev.

**A2 partial.** In a separate worktree, Rust 1.100.0 targets Android arm64.
The sync protocol built offline. Sync core built only with the diagnostic
`blake3/pure` feature. Default core builds stop at blake3 and the sync client
at aws-lc-sys because Android clang is missing. Configure the NDK and retry
the default builds before A3. The JDK, SDK and emulator are also outstanding.

**M1 experiment.** Static JS went from 4,403,448 bytes across 58 files to
3,771,468 across 59 with automatic splitting. CodeMirror view left the static
graph. The production Vite configuration remains unchanged. On the combined
revision, 20 launches per variant used the W2 macOS WebView procedure and
alternating order. Both first launches were slow and remain in the sample.
The 8 ms median improvement in time to edit is too small to justify a change
without checking Android. Values below are median / p95 in milliseconds.

| Interaction         |     Current |   Automatic |
| ------------------- | ----------: | ----------: |
| Interactive tree    | 598.5 / 657 | 591.5 / 614 |
| Editable note       |   714 / 776 |   706 / 773 |
| First Source switch |   35.5 / 37 |     36 / 37 |
| First picker        |   73.5 / 82 |   68.5 / 76 |
| Typing              |   29.5 / 31 |     29 / 31 |
| Warm reopen         |     65 / 67 |     67 / 72 |

**Storage and browser checks.** GPT-6 Luna reviewed the sketch path. Codex
added an exact path assertion and an Obsidian drawing case to the live
storage suite. All 63 cases passed, including a raw SHA-256 comparison of
the saved BOM and CRLF bytes and a stale writer rejection. Each build passed
seven editor, plugin and layer checks, ten icon checks and two drawing
round-trips through the toolbar. A shortcut probe initially failed because
the canvas lacked focus. Focusing it first passed on both builds. The GUI
checks use WebKit's browser adapter. Native storage uses a separate fixture.

**Next window.** Sonnet was idle during the final checks. Automatic review
blocked external source review by Neon. Keep the 18–24 window Android
estimate until a device is measured. In the isolated A2 tree, check
`rustup target list --installed` with its local Rust home, configure the
Android NDK compiler and archiver, and repeat the locked default builds
for crates/amby-core and sync/{proto,core,client}. No device or emulator
checks ran. Defer A3, mobile UI implementation and production chunk changes.

### W2 handoff · 2026-12-16 · dev b2e844ae

14:04–14:39 Helsinki. Final testing and reporting began at 14:22. Closed early
near the shared OpenAI reserve after completing the planned checks. W1 and W2
remain uncommitted in the isolated integration tree. No delivery or version changes.

**F1 closed for desktop.** Sonnet 5.5 reviewed the native timeout and proposed
the wait helpers. Codex reproduced false timeouts with an injected clock jump
and an upload followed by an empty pass. Both W1 timeout timestamps coincided
with macOS wake events. This supports a timing explanation without proving
that sleep was the sole cause. The native harness now uses monotonic deadlines,
captures upload events before writes and checks the actual peer note contents.
A separate failure on the third run exposed a file visible before the watcher
batch finished. Both devices now wait for the required notifications.
No runtime sync behavior changed in W2. Real suspend and resume was not forced.

- Seven wait tests passed. Five isolated native passes succeeded after the
  watcher adjustment, then ten out of ten with exact peer checks, 27 steps each.
  Native storage passed 62 cases. Folder and quota regressions passed 12 cases.
- Build with manifest, typecheck, lint, formatting and docs checks passed.
  Strict native-contract Clippy found four existing unwraps in test code.
  After correcting them, feature and workspace Clippy passed. Vitest passed
  471 tests including the seven wait cases. WebKit passed 15 Source, icon and
  tree cases. The manifest analyzer passed three Node tests.

**Android design inventory.** Gemini 4 Neon High drafted the
[screen map](android-screen-inventory.md). Codex checked the desktop references
and condensed the draft. The five design decisions and approval remain open.
No shell implementation, phone installation or workshop changes.

**M0 desktop.** GPT-6 Luna measured both manifest graphs. Codex independently
reproduced the counts and ran the native comparison reviewed by Sonnet.
Run `npm run build -- --manifest`, `node scripts/measure-startup.mjs dist`,
then `node scripts/measure-native-startup.mjs 20` on macOS. Raw samples remain
under the ignored target directory. Both variants use the same Vite production
profile and instrumented debug Tauri host. Each process gets a new WebView
profile and a single synthetic note with standard preferences, onboarding
complete and sync off. Alternate the order. The OS cache remains warm.

| Metric                                |           Current |         Automatic |
| ------------------------------------- | ----------------: | ----------------: |
| Static JS files / bytes               |    58 / 4,396,988 |    59 / 3,764,992 |
| Deferred JS files / bytes             |  304 / 16,649,561 |  303 / 17,282,063 |
| Static / deferred CSS bytes           | 376,500 / 216,281 | 376,500 / 216,281 |
| Launch to interactive tree, ms        |       607.5 / 634 |       597.5 / 631 |
| Launch to editable note, ms           |       726.5 / 753 |         726 / 757 |
| First Source switch, ms               |           36 / 40 |           37 / 39 |
| First icon picker, ms                 |         77.5 / 93 |           78 / 88 |
| Synthetic insertion to two frames, ms |           27 / 30 |           28 / 30 |
| Warm reopen, ms                       |         66.5 / 71 |           67 / 71 |
| Host RSS after closing tabs, KiB      | 152,096 / 153,216 | 151,776 / 152,896 |

Time and RSS show median / nearest-rank p95 for 20 runs per variant. Host
RSS excludes WebKit subprocesses. Synthetic insertion does not measure keyboard
hardware. Installed size and signed release performance remain unmeasured.
Keep current chunking. The 14.4% static JS reduction gave no clear advantage
for the first editable note. Android needs a separate baseline.

**W3.** Start A2 in isolation with `rustup target list --installed` and check
the SDK, NDK, JDK and emulator before building for `aarch64-linux-android`.
Only adb was found among the Android tools. The Rust target was missing.
Sonnet owns the build spike, Neon can continue design after approval and Luna
can assess startup boundaries independently. Retain the 18–24 window Android
forecast pending toolchain and device evidence. W1 and W2 together covered
all four fixes and the desktop baseline. B1–B10 remain deferred.

### W1 handoff · 2026-12-15 · dev b2e844ae

The first attempt ran 16:07–16:13 Helsinki and stopped on request. The autonomous
window started at 16:13:37. Final checks ran 20:43:37–20:46:27.
Extra native runs ended at 21:31:29, 18 minutes past the planned stop after
large host clock jumps. The integration worktree is detached and uncommitted.
The initial owner changes to the documentation map, mobile plan, pending updates,
audit and schedule remain in the main checkout. No release actions.

- **F1** · Claude Sonnet 5.5 proposed the classifier and simulator. Codex corrected
  the test harness and strengthened identity checks before applying the fix.
  GPT-6 Luna and Gemini 4 Neon High reviewed the move logic. Replaying the
  final tests against dev reproduced seven failures in ten cases. All ten pass
  with the fix, including an explicit root record. Seed `0xF10001`
  merges a concurrent edit at the moved path in both orders with unchanged IDs,
  no tombstones and no second-cycle upload. The two existing quota/rename tests
  and 406 core tests passed. One corpus generator is intentionally ignored.
  Another 76 simulations passed across `classify_survivor`, `folders`,
  `survivors_classify_scan`, `survivors_apply_decide`, `opus_review` and
  `large_commit_t4`, including a 2,500-file move and a 6,000-file initial upload.
- **F2** · GPT-6 Luna implemented and measured the batch merge. Codex switched
  to borrowed path and generation keys after measuring duplicate-heavy bursts.
  Sonnet and Luna reviewed the real CLI append probe. All 20 watcher tests passed
  including the manual benchmark. Five warm test-profile medians in milliseconds
  for old → new were 1.765 → 0.458 (1k unique), 196.394 → 4.587 (10k unique),
  2.167 → 1.811 (10k events on 100 keys) and 4.106 → 1.826 (200 keys).
  Every timed result matched the original ordering, generation and latest kind.
- **F3** · Gemini 4 Neon High supplied the reciprocal query patch and tests.
  Codex reproduced four failures on the original code. All 24 query tests now
  pass. Sonnet reviewed error propagation. Codex added checks for mirrored values,
  specific SQL failure paths and a single localized alert cleared by retry.
  The database suite passed 359 tests. Both normally ignored probes passed
  separately. On a disposable 10k-row fixture, the first 100 rows took 15 ms.
  Relation lookup p95 was 7.15 ms over 270 samples. These are local test-profile
  observations without a timing gate.
- **F4** · Codex reviewed the all-target trees and both lockfiles. The
  [policy](../security-advisories.md) records 15 removals, three retained IDs,
  eight remaining maintenance warnings and the separate B9 dependency paths.
  Luna reviewed the exception list and final watcher index. Both audit scripts and the separate sync advisory check passed.

Section 7 commands ran in the integration checkout. The focused Vitest selection
covered 862 tests in 96 files. Both WebKit tree-reveal tests passed. The first
native sync run reached the deletion dialog and stalled because the test omitted
the current password. The updated harness checks both fields against a disposable
account. Both native runs then passed (27 sync steps and 62 storage cases).
Build, ESLint, docs navigation, Rust formatting, strict Clippy and sync lint passed.
The release-profile `amby-sync-simrun` folder simulation passed all 5,460
consecutive seeds from 15794177 to 15799636 inclusive, in 546 groups of ten,
with no transport retries. The first usage checkpoint was late after a host
clock jump. Later checks stayed above the subscription reserves.

The integration diff covers the classifier and simulator, watcher and native CLI
probe, reciprocal query and Rust/UI tests, native sync harness, advisory script
and policy, three local maps, pending updates and this handoff. No IPC, lockfile,
wire format or persisted data changes. M0–M5, Android and B1–B10 remain untouched.
All 17 final commands passed once. Across five final native sync runs, three
passed all 27 steps. Runs 2 and 3 timed out after B observed the deletion,
while waiting for the final pass and acknowledgment. Clock jumps coincided
with the timeouts but causality is unproven. All four storage runs passed 62/62.
The result logs take precedence over a shell progress line that captured the
exit of the timestamp command. F2–F4 are complete. F1 remains in review.

W2 first action for the coordinator: rerun `npm run test:native:sync-vault`
on an awake host with disposable profiles. Inspect `tests/native/sync-vault.tsx`
and compare pass timestamps with B's acknowledgment before changing timeouts.
Allow one follow-up window for this check. In parallel start M0 per section 5 with
`npm run build -- --manifest` in a fresh isolated worktree. Luna owns the
measurement script and fixtures. Retain the estimate of 3–5 distributed
performance windows pending hardware measurements and the second window review.

## 1. Start here next time

On an explicit request to implement, the designated coordinator reads the current AGENTS.md, [route map](../ai/MAP.md),
[guidelines](../ai/agent-guidelines.md), this schedule and the latest handoff. Confirm dev, record HEAD and
working changes. Preserve the owner's changes, especially mobile.md and the local audit. Check for fixes
already landed. Select the first unfinished card with all prerequisites met. Reproduce before changing code.
Do not start all backlog items when asked to run the first batch.

1. Check agents, permissions and quotas as in section 2. Record actual start and stop times in Helsinki time.
2. Assign one writer per file. Use separate disposable worktrees based on the same recorded dev revision
   when available. Otherwise use disjoint paths in the shared checkout and serialize integration tests.
   Never assume an uncommitted fixture in a different checkout is visible. Transfer the reviewed patch explicitly.
3. Give each agent the common brief below plus its card, exact write scope, commands and stop time.
   For persistence, indexing, moves or serialization, read [vault format](../vault-format.md) and
   [Markdown compatibility](../markdown-compatibility.md). Sync work also follows [the sync plan](../sync-plan.md),
   especially section 6. Use disposable fixtures. Never use a personal vault, production server or real credentials.
4. Collect failing evidence before fixes to data behavior. Compare the diff with the contract. Reject weakened
   assertions, hidden errors and unrelated cleanups. Ask a different agent to review the highest-risk case.
5. The coordinator owns integration, shared files, maps, updates/upd_next.md and the combined build. Run section 7.
   Record the handoff even if a worker runs out of quota. No commit, push, promotion, version bump, signing or
   publication without the corresponding owner instruction.

### Dispatch brief

```text
Work on <ID> only, based on dev <SHA>, in <directory>. Read AGENTS.md and the relevant
route, contract and tests. Write only <paths>. Other agents own adjacent files.
Outcome: <observable result>. Required cases: <card cases>. Deadline: <local time>.
First report the baseline and failing test or measurement. Preserve the data contract.
Then implement the smallest change in scope, run <checks>, and inspect the diff.
Stop at a contract change, conflicting edit or quota threshold. Do not delegate further.
Return ID, changed paths, before/after evidence, exact commands and pass/fail/skip counts,
remaining risk and next action in at most 12 lines. No release actions or shared log edits.
```

## 2. Staffing and subscription controls

Planning assumption: one paid subscription at about USD 20 for each provider, USD 60 total per month.
There are three independent accounts across providers. No extra credits, metered API work, automatic paid
fallbacks or account switching are budgeted. If a client uses API billing, pause that lane and keep the others busy.

| Worker            | Launch route                                                  | First responsibility                                    | Independent review                     |
| ----------------- | ------------------------------------------------------------- | ------------------------------------------------------- | -------------------------------------- |
| Claude Sonnet     | Claude Code with the confirmed Sonnet selection on Claude Pro | F1 classifier and simulation, then M1 editor boundaries | F3 error propagation, A4 resilience    |
| Gemini Neon       | Antigravity via agy, select the exact Neon ID from agy models | F3 database query, M2 icons, mobile fixtures            | F1 sibling cases and F2 event contract |
| GPT Luna          | Codex agent with gpt-6-luna if available                      | F2 watcher, F4 evidence, M0 measurement and M3 assets   | Reproduce benchmark and check diffs    |
| Codex coordinator | Current session, shares the OpenAI budget with Luna           | Scope, review, F4 decisions, integration and reporting  | Resolve cross-layer failures           |

Check model availability again at dispatch. The built-in Codex agent list alone cannot launch the other two providers.
Use their local authenticated clients when authorized for the project. Verify the selected model in each result.
Use interactive clients with normal permissions, or their supported print modes for bounded briefs.
Do not disable approval checks. Do not send private vault data, tokens, full logs or unrelated repository files.
If a client is unavailable, record it, keep the same tests and assign its next independent card to a free
worker within the remaining capacity. Report actual model substitutions. Never count another provider's
quota as consumed when only Codex ran.

### Capacity check before each window

| Provider  | Check                                         | Constraint                                                                                                                                                                      |
| --------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Anthropic | Claude Code /usage or Settings → Usage        | [Claude Pro](https://support.claude.com/en/articles/8325606-what-is-the-pro-plan) has five-hour and weekly limits. Chat and Code share usage.                                   |
| Google    | agy usage, agy models, Antigravity View Usage | Check the [Gemini pool](https://antigravity.google/docs/overview/) and both displayed periods. Sonnet in Antigravity is a different route from Claude Code.                     |
| OpenAI    | Codex /status or usage dashboard              | [Plus estimates](https://developers.openai.com/codex/pricing/) vary with context, model and task. Count coordination, reviews and Luna together. Check any longer limits shown. |

Five hours is a scheduling unit. Providers can reset at different times. Never assume a reset at the
next calendar slot. Record remaining short and weekly allowances and the next reset for each provider.
If availability is unknown, begin with a single bounded task and check again after 30 minutes.
Use actual client readings instead of estimating tokens from a dollar price.

- Local planning rule: reserve 20% of each short allowance for review and recovery, 30% for OpenAI
  because it also integrates. Reserve 20% of weekly capacity for unexpected failures.
- With W weekly percentage points left and N planned sessions before that provider's weekly reset,
  target at most max(0, W − 20) / N points per session. For 80 remaining and four sessions, spend at
  most 15 weekly points each. Apply the tighter of the short and weekly budgets. Skip this formula
  for unavailable meters and log the uncertainty.
- Recheck at 00:30, 02:00 and 03:30 and after a large tool result. On reaching the budget, save a handoff,
  stop new requests on that provider and run local tests or independent work. Resume after an observed reset.
  A short reset cannot restore a depleted weekly allowance.
- Reuse the same focused conversation for corrections. Give reviewers the diff, relevant test and contract
  excerpt. Save long build logs outside git and return just failing lines and totals. No full repository rereads.
- After two windows, replace estimates with observed card completion, weekly spend and test duration.
  If fewer than two independent cards passed, split the next large card and add one reserve window.

### Pace within a five-hour window

| Elapsed     | Coordinator                                    | Agents                                                      |
| ----------- | ---------------------------------------------- | ----------------------------------------------------------- |
| 00:00–00:20 | Check state, quotas, scopes and test resources | Read only relevant contracts                                |
| 00:20–01:20 | Check repros and unblock fixtures              | Baseline, red tests, one short report                       |
| 01:20–02:50 | Review first small patch, monitor quotas       | Implement, focused green runs                               |
| 02:50–03:40 | Freeze scope, exchange diffs                   | Independent review, edge cases                              |
| 03:40–04:30 | Integrate, run shared build and native checks  | Fix verified regressions only                               |
| 04:30–05:00 | Record evidence and next dispatch              | Stop model calls early, leave local tests running if needed |

Example for Helsinki: 09:00–14:00, optionally 14:30–19:30 if all required pools have reset or have
sufficient headroom. Start later when needed. A second window is optional. Do not wait out the clock
when a card is complete. Allow one heavy Rust build per target directory and one device test per device.

## 3. First two windows — fixes alongside Android

| Window  | Sonnet                               | Neon                                        | Luna                                                             | Coordinator exit check                                                |
| ------- | ------------------------------------ | ------------------------------------------- | ---------------------------------------------------------------- | --------------------------------------------------------------------- |
| W1      | F1 red, minimal fix, two-device case | F3 reproduce and propagate failures         | F2 tests and implementation, then F4 inventory if budget permits | Three independent diffs with evidence, list incomplete checks         |
| W2      | Finish F1 simulation, review F3      | Review F1/F2, then Android design inventory | Finish F4, collect M0 desktop baseline                           | Native checks, verify exceptions, integrate and decide remaining risk |
| Reserve | Only unresolved correctness issues   | Only failed checks or missing fixture       | Re-run affected measurement                                      | No automatic expansion into backlog                                   |

If W1 closes everything, use W2 for the Android spike and M0. If only one writer is available,
take F1, F3, F2, F4 in that order. Continue mobile design or tooling while waiting for device checks.

### F1 — preserve identity on a whole-folder move

Owner Sonnet. Write scope: sync/core/src/engine/classify.rs and a focused regression under sync/sim/tests/.
Read [sync map](../../sync/MAP.md), [classifier](../../sync/core/src/engine/classify.rs) and
[existing simulator example](../../sync/sim/tests/quota_rename_regression.rs). No wire or database changes.

1. Establish a synced base with A/x.md and A/y.md of identical bytes, no application rename hints.
   Move A to B externally. Compare Z.md control with unchanged siblings A.md, A-old, A-old.md,
   A 2, A (old) and a non-ASCII folder with a space-suffixed sibling. Test files and populated sibling directories.
2. Show that the old classifier stops at a lexicographic neighbor before A/. Assert original IDs and new
   paths, not just equal final text. Include duplicate empty files, unique hashes, an explicit folder record,
   nested paths, a remaining child and two ambiguous destinations. Never invent a move for ambiguity.
3. Count the exact directory separately and scan from the slash-terminated prefix for both live and missing
   collections. Keep hint precedence and single-file fallback. Avoid matching A2 or A-old as descendants.
4. Two simulated devices: A moves the folder offline, B edits one old file. Run both reconnection orders
   and a second no-op cycle. Assert convergence, preservation of both edits wherever the conflict policy
   requires it, no unexplained tombstones and no repeated move. Record the seed and expected conflict outcome.
5. Run the new simulator target, existing rename regressions, core tests and the relevant native vault sync
   scenario. If the classifier passes but the simulation fails, keep the failing test and investigate before closure.

Suggested new test target and commands:

```sh
cargo test --locked --manifest-path sync/Cargo.toml -p amby-sync-sim --test folder_move_siblings
cargo test --locked --manifest-path sync/Cargo.toml -p amby-sync-sim --test quota_rename_regression
cargo test --locked --manifest-path sync/Cargo.toml -p amby-sync-core
```

### F2 — merge watcher events in expected linear time

Owner Luna. Write scope: [watcher.rs](../../src-tauri/src/watcher.rs) and its local tests.

- Pin first-seen order, latest kind, independent generations for the same path, nested batches,
  unmatched end, empty input, outside-batch delivery and a new batch after release.
- Compare output against the old algorithm on small deterministic mixed sequences. Use a vector and a
  position map keyed by path and generation. Preserve the existing ordering between concurrent batches.
  Moving work outside the mutex requires a separate ordering proof. Keep it inside for the minimal fix.
- Measure 1k and 10k unique events plus a duplicate-heavy case on the same machine and profile. Report
  medians over five warm runs and output equality. Avoid hard timing assertions on shared CI runners.
- Pass the watcher Rust tests, frontend watcher reconciliation test, tree reveal and native file-event smoke.
  Confirm the actual native scenario exercises batched events. Add a focused case if the existing smoke misses it.

### F3 — surface failed reciprocal relation reads

Owner Neon. Write scope: [query.rs](../../crates/amby-core/src/database/query.rs) and
[query_test.rs](../../crates/amby-core/src/database/query_test.rs). Read [database map](../../crates/amby-core/src/database/MAP.md)
and [notice rules](../notices.md). Escalate an IPC contract change to the coordinator.

- Build a disposable two-way relation fixture. Pin successful reciprocal ordering, filtering missing targets,
  no relation, a valid one-way property without inverse ID and an empty result page.
- Cause a deterministic projection failure after setup, for example an unavailable edge table. Assert the
  query fails instead of reporting an empty or partial relation. Cover malformed row values separately.
- Propagate statement preparation, query, iteration and decoding failures through the existing query error
  path. Decide handling of malformed configuration from the format contract. Keep optional absence valid.
- Verify one localized notice, no raw SQL, no mutation of durable files and successful reload after projection
  recovery. Do not combine with COUNT caching, relation batching or the typed-error migration.

### F4 — reconcile dependency exceptions

Owner Luna collects evidence. Coordinator edits [advisory policy](../security-advisories.md) and
[audit script](../../scripts/audit-rust.sh) after review. Baseline: 18 exceptions, review due 2026-11-24.
Documentation names Tauri 2.11.5 and Specta rc.22 while the audited lock had 2.12.5 and rc.28.

- Follow the policy review procedure. Compare current lockfiles, all-target reverse dependency trees,
  the unfiltered advisory output and the existing filtered gate. Check the separate sync workspace too.
- For each ID record presence, dependency chain, affected targets, decision, owner and next review date.
  Remove obsolete exceptions only with evidence. Check the five unic entries first. No broad suppressions.
- Run npm run audit:npm, npm run audit:rust and the applicable sync advisory check. Preserve a new finding
  as a separate task. An offline advisory database or failed fetch leaves the review incomplete.
- Keep dependency upgrades separate. Record the Mermaid 11/12 dependency paths and npm override rationale
  for B9. Do not force major versions or edit lockfiles merely to make the gate green.

## 4. Android schedule and audit work in parallel

[Mobile roadmap sections 4–5 and 9–10](mobile.md) own product scope, signed delivery and design decisions.
This schedule estimates engineering effort, including the audit work. It makes no release commitment.
The coordinator should first check whether the owner has since answered the five mobile questions.
Record editing gesture, quick capture destination, database scope, vault location and attachment policy.
Do not invent defaults that affect storage or sync. Follow the mockup approval point before shell implementation.

| Window  | Sonnet                                                            | Neon                                                          | Luna                                        | Required output                                                  |
| ------- | ----------------------------------------------------------------- | ------------------------------------------------------------- | ------------------------------------------- | ---------------------------------------------------------------- |
| W3–W4   | A2 isolated Rust Android build spike, report desktop dependencies | Screen map, light and dark mockups, clickable phone prototype | M0 baseline and device tooling inventory    | A2 feasibility report, revised estimate, design for owner review |
| W5–W7   | A2 platform guards and emulator launch                            | A1 navigation and screens after approval                      | M1 JS experiment and source-mode checks     | Mobile route boots, desktop capabilities remain available        |
| W8–W10  | A3 private vault fixtures and commands                            | A1 touch editing, keyboard and navigation                     | M2 Lucide then M3 emoji                     | Narrow browser flow and local device vault smoke                 |
| W11–W12 | A3 reopen, foreground rescan and recovery                         | A1 states, accessibility and offline UX                       | M4 memory and startup comparison            | Offline edit persists through relaunch, mobile shell integrated  |
| W13–W15 | A4 sync and interrupted-write scenarios first                     | Conflict, connection and disconnect screens                   | Device scenario harness and workload replay | Two-device convergence and restart evidence                      |
| W16–W17 | A4 recovery fixes and native review                               | Mobile regressions and screenshots                            | M5 comparison, desktop regression pass      | Real phone acceptance, open risks listed                         |
| W18     | Distribution prerequisites and update flow                        | Final user scenarios                                          | Reproducible build evidence                 | A5 readiness report, release actions separately authorized       |

Windows are planning slots. Do not start A3 until the A2 spike proves the required core builds, or A4
until A3 works. While design is pending, continue A2, benchmarks and fixtures. If Android targets are
unavailable, record the missing toolchain, continue browser work and leave native acceptance open.
Use Gemini 4 Neon Medium for ordinary work if agy models lists gemini-4-neon-medium. Use higher effort
only for a specific unresolved issue. Use Luna low for inventories and medium for code and regression tests.
Keep Sonnet on one data-sensitive task at a time. Separate M1 and A2 changes to shared Vite settings.

### Product acceptance at each handoff

- **A1** — prototype approved, one-handed navigation and editable note on a narrow viewport, keyboard,
  back action, themes, empty/loading/error states and unsupported desktop actions gated. Capture screenshots.
- **A2** — build amby-core and sync for aarch64-linux-android. Record blockers before integrating the
  spike. Verify boot in emulator and phone, plus desktop build. Keep desktop-only hooks out of Android.
- **A3** — disposable private vault, existing storage boundary, create/open/edit offline, restart and
  foreground rescan. Test external changes while dirty. Shared-folder access remains a separate experiment.
- **A4** — use the existing Rust engine. Test termination during autosave, download, apply and outgoing
  commit before implementation. Verify recovery, no double apply, offline edits in both directions, F1
  rename scenario, conflict preservation, protected key storage and disconnect without file deletion.
  No background sync in this scope.
- **A5** — verify install/update on disposable data and document the proposed signing and delivery steps.
  Owner's phone evidence is required for product acceptance. Keep secrets outside the repository.
  Do not publish, install on a personal device or sign a release merely because this window was reached.

### Forecast and reset contingencies

- Audit fixes alone: 1–2 windows (5–10 elapsed hours), up to 3 with rework. Mobile performance work:
  3–5 windows of distributed effort already included in W3–W17. If executed separately, the two queues
  total 4–7 windows, excluding the full Android product and deferred backlog.
- Working Android scenario including fixes: 18 windows (90 scheduled hours) assuming available tools,
  prompt design decisions and an accessible phone. Reserve six windows for toolchain, WebView, lifecycle
  and sync issues. Plan for 18–24 windows, or 90–120 scheduled hours. One window each working day gives
  18–24 working days. Two windows each active day gives 9–12 days only if weekly allowances permit.
- Sustainable starting cadence: five primary sessions and up to two extra sessions per week.
  At 5–7 sessions per week, allow about 3–5 weeks. Delayed approval, device access and provider outages
  add calendar time. Reforecast after W2, the A2 spike and the first on-device restart test.
- These are elapsed team windows. Three workers can overlap. Do not sum their hours, assume five hours
  of continuous generation or count API credits as part of the subscription. No exact quota fit is promised.

## 5. Performance cards for W3–W17

### M0 — reproducible baseline, Luna

Use [frontend map](../../src/MAP.md), [tooling map](../../scripts/MAP.md) and [tests map](../../tests/MAP.md).
Own the measurement script and fixtures only. Build with npm run build -- --manifest. Traverse only static
imports from index.html, deduplicate filenames and sum file bytes. Report dynamic chunks and CSS separately.
Audit reference: 58 static JS files, 4,396,988 bytes. Automatic splitting gave 3,764,992 bytes, down 14.4%.
This says nothing about elapsed startup until measured. Keep the two build outputs separate and disposable.

Measure the same revision, build profile, vault and device across variants. Record OS, WebView, hardware,
power state, cache procedure and enabled features. Distinguish process restart from a warm reopen.
Use at least five runs per variant for a screening median. For a release comparison collect 20 or more
runs for p95 and retain raw samples locally. Record launch to usable shell, first editable note,
first Source switch, picker open, typing latency, memory after closing tabs and installed size.
Run desktop and Android separately. Browser results do not establish native performance.

### M1 — startup imports and CodeMirror, Luna with Sonnet review

Compare [Vite rules](../../vite.config.ts) against automatic splitting, then narrow only the rules with a
measured benefit. Trace imports through plugin contributions and editor helpers before moving them.
Check whether @codemirror/view leaves the static graph when Source is unused. Exercise initial Source,
Live Preview, switching back, selection restoration, undo, plugin activation and offline startup.
Keep the same editor instances where required. Verify no module initialization failures.
Measure the cost shifted to first use. Revert the candidate if it only moves an unacceptable delay to typing.

### M2 — Lucide catalog, Luna or Neon if A1 is free

Scope: [icon values](../../src/components/workspace/icon-values.ts), picker and their tests. Preserve synchronous
recognition of saved IconValue names and colors, malformed-input fallback and offline rendering. Separate
search metadata from component lookup. Try generated name data or grouped lazy imports. Measure before
choosing. Cover cold tree with custom icons, tabs, favorites, picker search, imported unknown values and
sync round-trip. No persisted value migration and no one-request-per-icon waterfall.

### M3 — emoji and language loading, Luna

Measure the [emoji resolver](../../src/lib/emoji/emoji-resolver.ts), manifest and idle warmup separately from
packaged assets. Audit reference: roughly 35 MiB of local emoji assets and 242 kB resolver JS.
Compare compact manifest and delayed search data. Check skin tones, joined sequences, fallback, theme,
offline restart and first picker open. Change [locale loading](../../src/locales/resources.ts) only if useful.
Test Russian fallback, English and one lazy language before and after restart, with no untranslated flash.
Do not remove offline assets for a smaller JS measurement.

### M4–M5 — device comparison and regression policy, Luna and coordinator

Compare each change independently and together. Re-run first-use tests on desktop and a phone.
Track a provisional 3.2 MB static JS target as a diagnostic, never as the sole pass condition.
Flag a median regression over 10% for a repeat on the same device. Do not convert noisy timings into
CI failures without a stable baseline. Record retained changes, rejected experiments and reasons.
Only add a deterministic size check after agreeing on a baseline. No release blocker based on a single sample.

## 6. Backlog with activation criteria

Take one card when a measurement, incident or adjacent planned change justifies it.
The coordinator selects an owner and sets an estimate after reproducing the need.
All cards start deferred. They do not delay Android by default.

| ID and owner                     | Start when                                                 | Work and completion evidence                                                                                                                                                                                                                   |
| -------------------------------- | ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B1 Sonnet, index memory          | Cold import exceeds the device memory budget               | Profile index/sync.rs at 10k, 50k, 100k. Separate compact ID resolution and bounded body batches. Compare peak RSS, duplicate IDs, unreadable files, ordering and index equivalence.                                                           |
| B2 Luna, scoped index            | Many changed paths cause high query count                  | Instrument index/sync_paths.rs. Collapse covered descendants, batch lookups and measure a full-scan threshold. Check moved, missing, skipped and symlink paths against full sync.                                                              |
| B3 Neon, database                | Page or rebuild timings regress                            | Instrument projection rebuild reasons. Compare first and later pages, filters, wide rows and relations. Try versioned COUNT reuse, selected columns and batched edges separately. Preserve totals, cursors, formula dependencies and ordering. |
| B4 Sonnet, editor                | Large note open/save stalls                                | Compare 1k and 10k blocks with and without footnotes. Measure compatibility admission, serialization and word counting. Cache only with invalidation. Preserve byte-identical unchanged blocks, BOM, line endings and Source fallback.         |
| B5 Luna, tree                    | Render profiles show repeated subtree walks                | Compare tooltip-on-demand and counts per tree revision. Verify rename, move, trash and nested counts. Check virtualized scrolling at 10k and 100k.                                                                                             |
| B6 Sonnet, sync costs            | No-op pass or bulk move is slow                            | Count walks, metadata reads, hashes and candidate comparisons. Test indexed candidates and safe snapshot reuse against lost watcher events, recovery and simultaneous edits. Keep full reconciliation when uncertain.                          |
| B7 Neon, typed errors            | Changing a database mutation family                        | Replace English text matching incrementally with domain errors and explicit FailureReason mapping. Keep legacy adapter and localized notice contract. Assert codes survive wording changes.                                                    |
| B8 Sonnet, large modules         | A change crosses several unrelated responsibilities        | Extract one tested boundary from package_manager, projection, mutations or history. Keep facade and public interfaces. Separate mechanical moves from behavioral changes.                                                                      |
| B9 Luna, dependencies            | Upstream compatible release or measured bundle duplication | Review Mermaid 11/12, Excalidraw, npm overrides, Specta pair, Knip exclusions and shared editor instances. Compare lockfiles, JS graph, bindings and plugin smoke. No forced major override.                                                   |
| B10 Neon, browser and extensions | Browser/native drift or new feature coupling               | Add shared storage contract scenarios, bound browser graph reads and test extension import boundaries. Keep the limited adapter and existing public SDK.                                                                                       |

Benchmark reference: npm run db:benchmark -- --size 10000 measured 2.53 s local indexing,
12.94 s projection rebuild, 12.58 ms first 100 rows and 124.34 ms for three searches in a Rust test
profile. Compare like profiles. Repeat at 50k and 100k only for active performance work.
A multi-user sync server load test belongs to a separate hosting decision.

## 7. Integration and handoff

Run commands from the repository root in the integrated checkout. Check actual test names at the selected
revision. Zero matched tests are a failed selection. Agree on a single owner of native runs and generated files.

| Scope            | Checks                                                                                                                                                                                                 |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| F1               | Section 3 tests, npm run sync:lint, npm run test:native:sync-vault on disposable infrastructure, relevant sync UI tests                                                                                |
| F2               | cargo test --locked -p amby-notes watcher, npx vitest run src/components/workspace/watcher-tree-reconciliation.test.ts, npm run test:browser -- tests/e2e/tree-reveal.spec.ts, native watcher scenario |
| F3               | cargo test --locked -p amby-core database::query, relation and projection cases, focused database UI and native storage checks                                                                         |
| F4               | Audit commands and dated decisions from section 3, diff policy against script                                                                                                                          |
| M0–M5            | npm run build, npm run typecheck, npm run lint, focused Vitest, npm run test:browser -- tests/e2e/source-mode.spec.ts tests/e2e/emoji-icons.spec.ts, phone scenarios                                   |
| Integrated batch | Format touched files, npm run build, applicable focused tests, strict Clippy for backend-heavy work, npm run docs:check for maps and ownership changes                                                 |

For desktop Rust changes use npm run rust:fmt and npm run rust:clippy as applicable. For IPC changes
regenerate via npm run rust:test and check bindings. Run native builds for Tauri configuration, packaging,
permissions, plugins or IPC changes. Report unavailable checks and their impact. Use npm run verify only
at the authorized release gate. Never mark a skipped device scenario as passed.

### Append one handoff per completed or interrupted window

Keep the durable summary in this file under the status table when implementation begins. Use an existing
task board only if the owner has selected one. Keep machine-specific evidence and account details local.

```text
Window / date / base SHA / integrated revision or uncommitted paths:
Done IDs and reviewer / in review / blocked / untouched:
Actual model per lane and remaining work:
Repro before → evidence after / exact tests and nonzero counts:
Build, lint, device and advisory status / skipped checks and reasons:
Measured deltas and conditions / unresolved data risks:
Next window first card, assigned paths, prerequisites, first command:
Revised remaining window range and reason:
```

A card closes after the expected behavior, regression evidence, independent review and required checks
are recorded. If a quota ends mid-patch, retain the diff, mark the last known passing state and resume
with a focused rerun before another writer takes over. Never discard an owner's changes to recover a slot.
