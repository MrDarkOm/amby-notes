# Creative workshop backend map

Where things are. How they work, the rules and the traps: [details](details/MAP.md).

Owns discovery of creative workshops (`amby-workshop.json`), their rebuildable SQLite
index, and the journaled creation of workshops, sections, and stories. The contract is
[creative format](../../../../docs/creative-format.md); IPC is
[commands/project.rs](../../../../src-tauri/src/commands/project.rs) (commands: format §10); the renderer port is
[project-port.ts](../../../../src/lib/storage/project-port.ts). The Creative Workshop UI plugin lives in `MrDarkOm/AmbyNotes-CreativeWorkshop` (external plugin repository).

- **IPC types, typed `ProjectError`, catalog shapes** — [model.rs](model.rs)
- **Workshop and story file parse/rewrite (unknown fields kept)** — [format.rs](format.rs)
- **Read-only discovery, diagnostics** — [discovery.rs](discovery.rs)
- **SQLite projection and catalog read** — [index.rs](index.rs)
- **Initialize workshop / create story / section, preflight, apply** — [create.rs](create.rs)
- **Make a workshop of earlier stages whole (`complete_workshop`)** — [complete.rs](complete.rs)
- **Story, universe and plot links, pages born linked** — [links.rs](links.rs)
- **Workshop settings, section order/remove, levels, text status** — [settings.rs](settings.rs)
- **Operation journal (`.amby/recovery/creative/`)** — [journal.rs](journal.rs)
- **Conditional cleanup and activation recovery** — [recovery.rs](recovery.rs)
- **Section presets (properties, gallery view, dossier template)** — [presets.rs](presets.rs), [props.rs](props.rs)
- **Relations of one note, both ways (dossier)** — [references.rs](references.rs)
- **Text schema (5 properties + plot links, `text` block)** — [text_schema.rs](text_schema.rs)
- **Text pages: create, move, loop check** — [text.rs](text.rs)
- **Words, modified and created times of a database's pages** — [text_stats.rs](text_stats.rs)
- **Folder-name, tag and icon validation** — [names.rs](names.rs)
- **Existing note imports** — [workshop_import.rs](workshop_import.rs)
- **Watcher path classification (`project:changed`)** — [events.rs](events.rs)

- **Preview of an import** — [workshop_import/preview.rs](workshop_import/preview.rs)
- **Lost story file** — [story_restore.rs](story_restore.rs)
- **Notebooks (read only)** — [notebooks.rs](notebooks.rs)
- **Dossier layout of a template** — [dossier_template.rs](dossier_template.rs)

## Tests

`create_test.rs` (crashes at every durable step; `create_test_support.rs` builds an earlier workshop), `discovery_test.rs`, `init_test.rs`, `links_test.rs`,
`plot_links_test.rs`, `scene_links_test.rs`, `preset_test.rs`, `text_test.rs`, `story_restore_test.rs`,
`workshop_import_test.rs`, `dossier_template_test.rs`; `contract_test.rs` compares with the plugin's fixture.
Run `npm run rust:test -- project::`.
