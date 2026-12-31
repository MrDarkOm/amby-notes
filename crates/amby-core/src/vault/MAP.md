# Vault contents map

The `crates/amby-core/src/vault/` folder: finding notes on disk, the tree of the sidebar and the ID migration. Everything else of the core: [core map](../MAP.md).

| File                                                                   | What is there                                                                                                   |
| ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| [scan.rs](scan.rs)                                                     | Walking the vault, reserved folders, path helpers; `is_companion_file` (`._*`, skip it in every folder listing) |
| [tree.rs](tree.rs), [tree_patch.rs](tree_patch.rs)                     | The tree; a patch of it after a change                                                                          |
| [migration.rs](migration.rs), [migration_error.rs](migration_error.rs) | Adding `amby-id` with a journal and backups; why it did not run                                                 |

## Details

- **Discovery/tree/preflight/identity migration** — [vault/scan.rs](scan.rs), [vault/tree.rs](tree.rs) (attached DB keeps note ID), [vault/migration.rs](migration.rs)
- **Bundle membership in the tree** — [vault/tree.rs](tree.rs) sends the canonical bundle entry with its physical layer members, including database containers with extra layers and an attached manifest whose other layers were removed. Full loads and point patches share this representation. The renderer projects folder rows when Supernotes is off. The CLI, MCP and AI-proposal paths ([structural/plan.rs](../structural/plan.rs), [vault_tools/delete.rs](../vault_tools/delete.rs)) follow the same rule through `is_loose_bundle_file` in [vault_tools/modules.rs](../vault_tools/modules.rs): with the module off a bundle file is acted on alone.
