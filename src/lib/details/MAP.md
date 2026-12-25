# Shared services: how it works

Where the files are: [the overview](../MAP.md).

Local emoji lookup, search and the retained picker runtime follow the
[appearance map](../../themes/MAP.md) and [emoji contract](../../../docs/emoji-icons.md).
Start over uses `flushEditingWindowsToDisk`, [start-over-storage.ts](../start-over-storage.ts),
[start-over-port.ts](../storage/start-over-port.ts), and [settings-start-over.tsx](../../components/workspace/settings/settings-start-over.tsx).

Boundary tests live here: localization, themes, motion, Tauri permissions/build
config, vault scoping and bindings. For broad architecture changes use them in
addition to the tests beside the changed owner. Never expose credentials or note
contents in diagnostics. Updater changes require native packaging verification;
see [update-system.md](../../../docs/update-system.md) for Stable, Beta, and Dev channel policy.
