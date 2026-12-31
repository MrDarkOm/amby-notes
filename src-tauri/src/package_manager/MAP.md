# Plugin backend map

Details of the `src-tauri/src/package_manager/` folder and of what the backend does for plugins. The host in the
interface: [modules map](../../../src/lib/modules/MAP.md). Everything else of the desktop backend:
[backend map](../MAP.md).

| File | What is there |
| --- | --- |
| [mod.rs](mod.rs), [error.rs](error.rs) | Public surface and the package lock; why an operation did not happen, with its codes |
| [manifest.rs](manifest.rs), [plugin_tokens.rs](plugin_tokens.rs) | Manifest fields, versions and dependencies; theme tokens a plugin declares |
| [verification.rs](verification.rs), [official.rs](official.rs) | Checksums and signatures; official packages and reserved IDs |
| [installation.rs](installation.rs), [publication.rs](publication.rs), [versions.rs](versions.rs) | Staging; publishing with a recoverable journal; installed versions, rollback, uninstall |
| [github.rs](github.rs) | Registries, manifests, releases and README files from GitHub |
| [community.rs](community.rs), [community_install.rs](community_install.rs) | Obsidian-format packages: building, preview, installation |
| [parts.rs](parts.rs) | Code a plugin loads only when it is needed |
| [development.rs](development.rs), [plugin_development.rs](../plugin_development.rs) | Plugins loaded from a folder on this computer |
| [plugin_zip.rs](../plugin_zip.rs) | Bounded ZIP reader |
| [plugin_network.rs](../plugin_network.rs), [plugin_secrets.rs](../plugin_secrets.rs) | `api.network` requests; `api.secrets` keys |
| [commands/modules.rs](../commands/modules.rs), [commands/plugin_host.rs](../commands/plugin_host.rs), [commands/plugin_notes.rs](../commands/plugin_notes.rs) | IPC: packages; requests and keys; notes and attachments |

## Details

- [Plugin note commands](../commands/plugin_notes.rs) check the expected vault generation under the mutation gate before note ID migration, reading, creation or attachment access. The gate also serializes vault activation. A single note read includes its indexed path for the host to check legacy recovery drafts.

- **Stages** — the package manager is split by stage (`manifest`, [`verification`](verification.rs), `official`, `installation`, `publication`, `versions`, `github`, `community`, `community_install`, `error`); `mod.rs` re-exports the public surface.
- **Plugin development folders** — [plugin_development.rs](../plugin_development.rs) owns picker-approved global connections,
  confined bundle reads and debounced plugin watches. [Module commands](../commands/modules.rs) expose the native picker,
  list and load actions. App settings changes reconcile watchers separately from the vault watcher.

Tests: [tests.rs](tests.rs), [plugin_network_tests.rs](../plugin_network_tests.rs),
[plugin_notes_tests.rs](../plugin_notes_tests.rs).
