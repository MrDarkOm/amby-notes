# Sync interface: how it works

Where the files are: [the overview](../MAP.md).

Rules that tests hold: the recovery code is shown **before** anything is sent, and the only way on is typing back
groups of it; the password is judged by the application (12 characters, `zxcvbn` score 3), the screen only
shows the verdict; every error is a machine code translated in `sync.errors.*` (the text of a server is
never shown); the browser build has the `unavailable` port. Keep passwords and codes out of component state
once they have been used, and out of the DOM text. Change password: [change-password.tsx](../change-password.tsx). Names: [rename-identity.tsx](../rename-identity.tsx). Fold: [username.ts](../../../../lib/sync/username.ts).

A vault that was switched off is resumed ("Switch on again") only when `VaultSyncStatus.resumable`: the link remembers the server address
and the key of its space, and both must fit the current connection (runtime.rs `link_matches`). Otherwise the panel shows the
first-time choice (new / existing space); resuming a space that is gone forgets the stale link.
Settings rows adapt to width; fields precede server and one primary action. [use-sync-server-check.ts](../use-sync-server-check.ts) checks metadata, debounces URLs, retries on focus/online and ignores stale replies. Submit requires a verified target. `ServerCheck.registrationOpen` controls invitations; missing metadata means closed.

[The sync comparison](../lazy-sync-compare-dialog.tsx) loads when opened from settings or notices.
It reads the two versions
through the port (`readConflictVersions`; today the file and its copy, later wherever the engine keeps the second version) and
resolves through `resolveConflict` (whole version) or `resolveConflictWithText` (the assembled result: written as given with a
history snapshot, the second version to the trash, the entry cleared; refused with `conflict_changed` when the `stamp` that `readConflictVersions` returned no longer matches both files, and the window then reads them again). In Live mode `planBlockCompare` cuts both versions into units
that tile the text exactly (the source Live Preview keeps per top-level block, and per item for lists; whitespace and text the editor
does not keep as a block stay between or as units of their own), lines them up and finds the differences; `assembleCompare` joins
the chosen units with their own whitespace, in the line endings and BOM of my file, so nothing untouched is rewritten. A version
that does not pass the Live admission is shown as source; a file that is not Markdown text, mixes line endings, has an unterminated
envelope or cannot be tiled is chosen as a whole. A different `amby-id` is never taken over. A deletion from another computer is
marked only for a note that is open (Р8); the note stays open under the rule for externally deleted documents, with its own card
and a way back from `.amby/trash/`.

The choice in a conflict and what is said after it: [the notices of a note](../../note-notices/MAP.md), [conflict-outcome.ts](../conflict-outcome.ts).

Before the first pass Rust makes a verified copy in app data (not beside the vault), deleted 14 days after the first sync.
Backup manager: [backup-panel.tsx](../../backup/backup-panel.tsx). See [the backup contract](../../../../../docs/vault-format.md#backup-and-git-policy).

Tests sit beside the files. The manual check in a native window, against a server in Docker, is the
section "Синхронизация" of [native-ui-smoke.md](../../../../../docs/native-ui-smoke.md).

Appendices Е, Н (plans, subscription): [account-storage.tsx](../account-storage.tsx) account storages, plan, gauge; [limit-notices.ts](../limit-notices.ts) cards of У3; sizes [format-size.ts](../../../../lib/sync/format-size.ts); records drawn by the [centre](../../notices/notices-stack.tsx); `space_limit` and `subscription_required` met by [sync-vault-panel.tsx](../sync-vault-panel.tsx); purchase stub [subscription-offer.tsx](../subscription-offer.tsx). Appendix Ц: [disconnect-others.tsx](../disconnect-others.tsx) after a password change.

Dock: [use-refresh-sync.ts](../use-refresh-sync.ts). Inactive: [sync-inactive-menu.tsx](../sync-inactive-menu.tsx), [sync-inactive.ts](../sync-inactive.ts). Two zones: Account (`SyncSettings`), Storage (`SyncVaultPanel`, with the switch).

Failed status subscription: [listen-failure.ts](../listen-failure.ts).
