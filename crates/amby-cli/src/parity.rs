//! The CLI <-> MCP parity table and the test that keeps it true (docs/cli.md#parity). The AI
//! panel is the third surface: every MCP tool is a panel tool or a listed panel exception.
//!
//! Every CLI command, every capability flag and every MCP tool (as `tools/list` returns it to a
//! session with a vault-wide write grant and all modules on) must appear here, either as a pair
//! that provide the same capability, as an exception that carries its reason, or as a known gap.
//! The test fails with the exact row to add when a command, flag or tool is introduced on one
//! side only, or when a row names something that no longer exists.
//!
//! Reference syntax: CLI `"section"` (a command path, spaces between words) or
//! `"section --append"` (a flag of that command); MCP `"edit_section"` (a tool) or
//! `"edit_section.append"` (an input property of that tool, checked against the tool's schema),
//! `"prompt:NAME"` for a prompt, and the protocol features in [`MCP_PROTOCOL`].

/// How a row relates the two surfaces.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    /// The CLI reference and the MCP reference provide the same capability.
    Mapped,
    /// Exists only in the CLI on purpose; the text says why.
    CliOnly(&'static str),
    /// Exists only in MCP on purpose; the text says why.
    McpOnly(&'static str),
    /// The CLI has it and MCP does not yet: a gap to close, not an exception.
    #[allow(
        dead_code,
        reason = "no CLI-only gap is open today; the kind stays for the next one"
    )]
    CliGap(&'static str),
    /// MCP has it and the CLI does not yet: a gap to close, not an exception.
    McpGap(&'static str),
}

pub struct Row {
    pub cli: Option<&'static str>,
    pub mcp: Option<&'static str>,
    pub kind: Kind,
}

const fn both(cli: &'static str, mcp: &'static str) -> Row {
    Row {
        cli: Some(cli),
        mcp: Some(mcp),
        kind: Kind::Mapped,
    }
}

const WORKSPACE_SETUP: &str = "changes the person's workspace setup; agents ask the person";

const fn cli_only(cli: &'static str, reason: &'static str) -> Row {
    Row {
        cli: Some(cli),
        mcp: None,
        kind: Kind::CliOnly(reason),
    }
}

const fn mcp_only(mcp: &'static str, reason: &'static str) -> Row {
    Row {
        cli: None,
        mcp: Some(mcp),
        kind: Kind::McpOnly(reason),
    }
}

#[allow(dead_code, reason = "no CLI-only gap is open today")]
const fn cli_gap(cli: &'static str, what: &'static str) -> Row {
    Row {
        cli: Some(cli),
        mcp: None,
        kind: Kind::CliGap(what),
    }
}

#[allow(dead_code, reason = "available for future CLI parity gaps")]
const fn mcp_gap(mcp: &'static str, what: &'static str) -> Row {
    Row {
        cli: None,
        mcp: Some(mcp),
        kind: Kind::McpGap(what),
    }
}

/// MCP protocol features that have no CLI counterpart; every one is an `mcp_only` row.
pub const MCP_PROTOCOL: &[&str] = &["resources", "subscriptions"];

/// Flags that need no row of their own: they are global, change only how the terminal shows
/// something, or are how the CLI takes input that MCP takes as a tool argument.
pub const IGNORED_FLAGS: &[(&str, &str)] = &[
    ("--vault", "global: MCP serves the vault chosen at startup"),
    ("--json", "global: MCP always replies with JSON"),
    ("--help", "global: help text"),
    ("--version", "global: the CLI version"),
    ("--lang", "global: CLI output language"),
    ("--props", "terminal presentation of `view`"),
    ("--plain", "terminal presentation of `view`"),
    ("--mouse", "terminal presentation of `view`"),
    (
        "--file",
        "CLI input source; db new maps its optional description explicitly",
    ),
    (
        "--yes",
        "CLI confirmation of a bulk edit; MCP previews with dryRun and needs a write grant",
    ),
    ("--allow-write", "the grant of `amby mcp` itself"),
];

pub const ROWS: &[Row] = &[
    // CLI-only.
    cli_only("help", "CLI help text"),
    cli_only("version", "CLI version"),
    cli_only("vault list", "MCP serves the vault chosen at startup"),
    cli_only("vault use", "MCP serves the vault chosen at startup"),
    cli_only("vault current", "MCP serves the vault chosen at startup"),
    cli_only(
        "doctor",
        "diagnoses the CLI's own vault selection and desktop link",
    ),
    cli_only("view", "interactive terminal viewer"),
    cli_only(
        "edit",
        "opens $VISUAL/$EDITOR; MCP edits with edit_note, edit_section and write_note",
    ),
    cli_only("db view", "interactive terminal viewer"),
    cli_only("completions", "shell completion scripts"),
    cli_only("mcp", "starts the MCP server itself"),
    // MCP-only.
    mcp_only(
        "prompt:summarize_tag",
        "prompts are an MCP protocol feature",
    ),
    mcp_only("prompt:tidy_folder", "prompts are an MCP protocol feature"),
    mcp_only(
        "prompt:fix_broken_links",
        "prompts are an MCP protocol feature",
    ),
    mcp_only(
        "prompt:review_orphans",
        "prompts are an MCP protocol feature",
    ),
    mcp_only("resources", "notes as MCP resources are a protocol feature"),
    mcp_only(
        "subscriptions",
        "resource change notifications are a protocol feature",
    ),
    // Notes: reading.
    both("ls", "list_folder"),
    both("cat", "read_note"),
    both("outline", "get_outline"),
    both("section", "read_section"),
    both("section --occurrence", "read_section.occurrence"),
    both("search", "search_notes"),
    both("search --tag", "search_notes.tags"),
    both("search --property", "search_notes.properties"),
    both("search --folder", "search_notes.folder"),
    both("search --limit", "search_notes.limit"),
    both("links", "get_links"),
    both("backlinks", "get_links"),
    both("tags", "list_tags"),
    both("info", "get_note_info"),
    both("orphans", "find_orphans"),
    both("orphans --folder", "find_orphans.folder"),
    both("orphans --limit", "find_orphans.limit"),
    both("unresolved", "list_unresolved_links"),
    both("unresolved --folder", "list_unresolved_links.folder"),
    both("unresolved --limit", "list_unresolved_links.limit"),
    both("open", "open_in_amby"),
    // Notes: writing.
    both("section", "edit_section"),
    both("section --occurrence", "edit_section.occurrence"),
    both("section --append", "edit_section.append"),
    both("section --replace", "edit_section.replace"),
    both("section --check", "edit_section.check"),
    both("section --uncheck", "edit_section.uncheck"),
    both("section --dry-run", "edit_section.dryRun"),
    both("new", "new_note"),
    both("new --dry-run", "new_note.dryRun"),
    both("new", "new_note_from_template"),
    both("new --template", "new_note_from_template.template"),
    both("append", "append_note"),
    both("append --dry-run", "append_note.dryRun"),
    both("write", "write_note"),
    both("write --dry-run", "write_note.dryRun"),
    both("patch", "edit_note"),
    both("patch --old", "edit_note.oldText"),
    both("patch --new", "edit_note.newText"),
    both("patch --all", "edit_note.replaceAll"),
    both("patch --dry-run", "edit_note.dryRun"),
    both("rename", "rename_item"),
    both("rename --dry-run", "rename_item.dryRun"),
    both("move", "move_item"),
    both("move --dry-run", "move_item.dryRun"),
    both("archive", "archive_item"),
    both("archive --dry-run", "archive_item.dryRun"),
    both("archive list", "list_archive"),
    both("restore", "restore_item"),
    both("restore --dry-run", "restore_item.dryRun"),
    both("delete", "delete_item"),
    both("delete --dry-run", "delete_item.dryRun"),
    both("history list", "list_versions"),
    both("history list --limit", "list_versions.limit"),
    both("recover", "recover_operations"),
    both("history show", "read_version"),
    both("history restore", "restore_version"),
    both("history restore --dry-run", "restore_version.dryRun"),
    // Templates and daily notes.
    both("templates", "list_templates"),
    both("daily", "daily_note"),
    both("daily --date", "daily_note.date"),
    both("daily --folder", "daily_note.folder"),
    both("daily --template", "daily_note.template"),
    both("daily --dry-run", "daily_note.dryRun"),
    both("daily append", "daily_note.append"),
    both("daily append --date", "daily_note.date"),
    both("daily append --folder", "daily_note.folder"),
    both("daily append --template", "daily_note.template"),
    both("daily append --dry-run", "daily_note.dryRun"),
    // Properties.
    both("prop list", "get_properties"),
    both("prop set", "set_property"),
    both("prop set --type", "set_property.type"),
    both("prop style", "set_property_appearance"),
    both("prop style --type", "set_property_appearance.type"),
    both("prop style --icon", "set_property_appearance.icon"),
    both("prop style --settings", "set_property_appearance.settings"),
    both("prop rename", "rename_property"),
    both("prop delete", "delete_property"),
    both("prop order", "reorder_properties"),
    // Attachments and bulk edits.
    both("attachments", "list_attachments"),
    both("attachments read", "read_attachment"),
    cli_only(
        "attachments read --raw",
        "writes the bytes to a terminal; MCP returns base64 data or image content",
    ),
    both("attach", "add_attachment"),
    both("attach --name", "add_attachment.name"),
    both("attach --no-link", "add_attachment.link"),
    both("bulk set", "bulk_set_property"),
    both("bulk set --tag", "bulk_set_property.filter"),
    both("bulk set --property", "bulk_set_property.filter"),
    both("bulk set --folder", "bulk_set_property.filter"),
    both("bulk set --query", "bulk_set_property.filter"),
    both("bulk set --type", "bulk_set_property.type"),
    both("bulk set --dry-run", "bulk_set_property.dryRun"),
    both("bulk move", "bulk_move"),
    both("bulk move --tag", "bulk_move.filter"),
    both("bulk move --property", "bulk_move.filter"),
    both("bulk move --folder", "bulk_move.filter"),
    both("bulk move --query", "bulk_move.filter"),
    both("bulk move --dry-run", "bulk_move.dryRun"),
    // Databases.
    both("modules", "list_modules"),
    cli_only("modules enable", WORKSPACE_SETUP),
    cli_only("modules disable", WORKSPACE_SETUP),
    cli_only("modules enable --dry-run", WORKSPACE_SETUP),
    cli_only("modules disable --dry-run", WORKSPACE_SETUP),
    cli_only("modules disable --with-dependents", WORKSPACE_SETUP),
    both("db list", "list_databases"),
    both("db show", "read_database"),
    both("db cat", "read_note"),
    both("db append", "append_note"),
    both("db append --dry-run", "append_note.dryRun"),
    both("db rows", "query_database"),
    both("db rows --where", "query_database.where"),
    both("db rows --sort", "query_database.sort"),
    both("db rows --limit", "query_database.limit"),
    both("db new", "create_database_row"),
    both("db field add", "add_database_property"),
    both("db field add --type", "add_database_property.propertyType"),
    both("db field add --option", "add_database_property.options"),
    both("db field add --dry-run", "add_database_property.dryRun"),
    both("db option add", "add_database_option"),
    both("db option add --color", "add_database_option.color"),
    both("db option add --group", "add_database_option.group"),
    both("db option add --dry-run", "add_database_option.dryRun"),
    both("db create", "create_database"),
    both("db create --kind", "create_database.kind"),
    both("db view add", "create_database_view"),
    both("db view add --layout", "create_database_view.layout"),
    both("db view add --group", "create_database_view.group"),
    both("db set", "set_database_value"),
    both("db set --if", "set_database_value.expectedValue"),
    both("db link", "set_database_relation"),
    both("db link --dry-run", "set_database_relation.dryRun"),
    both("db delete", "delete_database_row"),
    both("db delete --dry-run", "delete_database_row.dryRun"),
    both("db rename", "rename_database"),
    both("db field rename", "rename_database_property"),
    both("db relation add", "create_database_relation"),
    both(
        "db relation add --single",
        "create_database_relation.maxItems",
    ),
    both("db guide", "read_database_guide"),
    both("db append --only-if", "append_note.onlyIf"),
    both("db new --set", "create_database_row.values"),
    both("db new --template", "create_database_row.template"),
    both("db new --file", "create_database_row.description"),
    both("db new --duplicate", "create_database_row.duplicate"),
    both("db new --dry-run", "create_database_row.dryRun"),
    both("db create --dry-run", "create_database.dryRun"),
    both("db view add --dry-run", "create_database_view.dryRun"),
    both("db set --also", "set_database_value.also"),
    both("db set --only-if", "set_database_value.onlyIf"),
    both("db set --dry-run", "set_database_value.dryRun"),
    // Workshop commands map the tool and every argument, including positional inputs.
    both("workshop list", "list_workshops"),
    both("workshop show", "read_workshop"),
    both("workshop show", "read_workshop.workshopId"),
    both("workshop story show", "read_story"),
    both("workshop story show", "read_story.storyId"),
    both("workshop new", "create_workshop"),
    both("workshop new", "create_workshop.parent"),
    both("workshop new", "create_workshop.name"),
    both("workshop new --operation-id", "create_workshop.operationId"),
    both("workshop update", "update_workshop"),
    both("workshop update", "update_workshop.workshopId"),
    both(
        "workshop update --expected-revision",
        "update_workshop.expectedRevision",
    ),
    both(
        "workshop update --operation-id",
        "update_workshop.operationId",
    ),
    both("workshop update --name", "update_workshop.name"),
    both("workshop update --tags", "update_workshop.tags"),
    both("workshop section add", "create_workshop_section"),
    both("workshop section add", "create_workshop_section.workshopId"),
    both("workshop section add", "create_workshop_section.name"),
    both(
        "workshop section add --expected-revision",
        "create_workshop_section.expectedRevision",
    ),
    both(
        "workshop section add --operation-id",
        "create_workshop_section.operationId",
    ),
    both("workshop story new", "create_story"),
    both("workshop story new", "create_story.workshopId"),
    both("workshop story new", "create_story.title"),
    both(
        "workshop story new --operation-id",
        "create_story.operationId",
    ),
    both("workshop page new", "create_text_page"),
    both("workshop page new", "create_text_page.storyId"),
    both("workshop page new", "create_text_page.title"),
    both("workshop page new --level-id", "create_text_page.levelId"),
    both("workshop page new --order-key", "create_text_page.orderKey"),
    both(
        "workshop page new --parent-note-id",
        "create_text_page.parentNoteId",
    ),
    both("workshop page new --format-id", "create_text_page.formatId"),
];

#[cfg(test)]
mod tests {
    use super::*;
    use crate::help;
    use std::collections::{BTreeMap, BTreeSet};

    /// Every command path (groups excluded) and every `command --flag` not in [`IGNORED_FLAGS`].
    fn cli_refs() -> BTreeSet<String> {
        let mut refs = BTreeSet::new();
        for command in help::COMMANDS {
            if command.arguments.is_none() {
                continue;
            }
            refs.insert(command.path.to_owned());
            for flag in command.flags {
                let Some(spec) = help::FLAGS.iter().find(|spec| spec.id == *flag) else {
                    continue;
                };
                let row_description = command.path == "db new" && spec.name == "--file";
                if row_description || !IGNORED_FLAGS.iter().any(|(name, _)| *name == spec.name) {
                    refs.insert(format!("{} {}", command.path, spec.name));
                }
            }
        }
        refs
    }

    /// Every tool, `tool.property`, prompt and protocol feature MCP offers.
    fn mcp_refs() -> BTreeSet<String> {
        let dir = tempfile::tempdir().expect("temporary vault");
        std::fs::create_dir_all(dir.path().join(".amby")).expect("create .amby");
        std::fs::write(
            dir.path().join(".amby/workspace.json"),
            r#"{"profile":{"id":"custom","catalogRevision":"2026-11-20"},"enabledModules":["amby.databases","amby.creative","amby.templates","amby.supernotes","amby.daily"]}"#,
        )
        .expect("enable every module");
        let root = dir.path().canonicalize().expect("vault path");
        let mut refs = BTreeSet::new();
        for tool in crate::mcp::all_tools(&root) {
            let name = tool["name"].as_str().expect("tool name");
            refs.insert(name.to_owned());
            for property in tool["inputSchema"]["properties"]
                .as_object()
                .into_iter()
                .flat_map(|properties| properties.keys())
            {
                refs.insert(format!("{name}.{property}"));
            }
        }
        for prompt in crate::mcp_extra::prompts().as_array().expect("prompt list") {
            refs.insert(format!(
                "prompt:{}",
                prompt["name"].as_str().expect("prompt")
            ));
        }
        refs.extend(MCP_PROTOCOL.iter().map(|feature| (*feature).to_owned()));
        refs
    }

    /// Every tool name `tools/list` returns to a session with a vault-wide write grant.
    fn mcp_tool_names() -> BTreeSet<String> {
        mcp_refs()
            .into_iter()
            .filter(|reference| !reference.contains('.') && !reference.contains(':'))
            .filter(|reference| !MCP_PROTOCOL.contains(&reference.as_str()))
            .collect()
    }

    /// The tools the desktop AI panel offers a conversation with vault search and writes on.
    fn panel_tool_names() -> BTreeSet<String> {
        amby_core::ai_tools::panel_mcp_definitions_with(true, amby_core::ai_tools::Writes::Vault)
            .iter()
            .filter_map(|tool| tool["name"].as_str().map(str::to_owned))
            .collect()
    }

    #[test]
    fn every_mcp_tool_is_a_panel_tool_or_a_listed_panel_exception() {
        let panel = panel_tool_names();
        let exceptions: BTreeSet<&str> = amby_core::ai_tools::PANEL_EXCEPTIONS
            .iter()
            .map(|(name, _)| *name)
            .collect();
        let missing: Vec<String> = mcp_tool_names()
            .into_iter()
            .filter(|name| !panel.contains(name) && !exceptions.contains(name.as_str()))
            .map(|name| {
                format!(
                    "  MCP `{name}` is not offered by the AI panel: give it a row in \
                     crates/amby-core/src/ai_proposals/tool.rs POLICIES (a write tool) or make it a \
                     read the panel can run, or add (\"{name}\", \"<reason>\") to \
                     amby_core::ai_tools::PANEL_EXCEPTIONS"
                )
            })
            .collect();
        assert!(
            missing.is_empty(),
            "MCP tools missing from the AI panel (docs/ai-harness.md, panel parity):\n{}",
            missing.join("\n")
        );
    }

    #[test]
    fn the_panel_offers_only_mcp_tools_and_its_exceptions_are_real() {
        let mcp = mcp_tool_names();
        let panel = panel_tool_names();
        let strangers: Vec<&String> = panel.iter().filter(|name| !mcp.contains(*name)).collect();
        assert!(
            strangers.is_empty(),
            "the AI panel offers tools MCP does not: {strangers:?}"
        );
        for (name, reason) in amby_core::ai_tools::PANEL_EXCEPTIONS {
            assert!(mcp.contains(*name), "exception `{name}` is not an MCP tool");
            assert!(
                !panel.contains(*name),
                "exception `{name}` is offered by the panel"
            );
            assert!(
                !reason.trim().is_empty(),
                "exception `{name}` needs a reason"
            );
        }
    }

    #[test]
    fn rows_are_well_formed() {
        let mut problems = Vec::new();
        for row in ROWS {
            let label = format!("{:?} / {:?}", row.cli, row.mcp);
            match row.kind {
                Kind::Mapped if row.cli.is_none() || row.mcp.is_none() => problems.push(format!(
                    "{label}: a mapped row names a CLI reference and an MCP reference"
                )),
                Kind::CliOnly(reason) | Kind::CliGap(reason)
                    if row.cli.is_none() || row.mcp.is_some() || reason.trim().is_empty() =>
                {
                    problems.push(format!(
                        "{label}: a CLI-only row or CLI gap has a CLI reference, no MCP reference and a reason"
                    ));
                }
                Kind::McpOnly(reason) | Kind::McpGap(reason)
                    if row.mcp.is_none() || row.cli.is_some() || reason.trim().is_empty() =>
                {
                    problems.push(format!(
                        "{label}: an MCP-only row or MCP gap has an MCP reference, no CLI reference and a reason"
                    ));
                }
                _ => {}
            }
        }
        for (flag, reason) in IGNORED_FLAGS {
            if reason.trim().is_empty() {
                problems.push(format!("ignored flag {flag} needs a reason"));
            }
        }
        assert!(problems.is_empty(), "{}", problems.join("\n"));
    }

    #[test]
    fn every_cli_command_and_flag_is_in_the_table() {
        let listed: BTreeSet<&str> = ROWS.iter().filter_map(|row| row.cli).collect();
        let cli_only: BTreeSet<&str> = ROWS
            .iter()
            .filter(|row| matches!(row.kind, Kind::CliOnly(_)))
            .filter_map(|row| row.cli)
            .collect();
        let missing: Vec<String> = cli_refs()
            .into_iter()
            .filter(|reference| {
                let command = reference.split(" --").next().unwrap_or(reference);
                !listed.contains(reference.as_str()) && !cli_only.contains(command)
            })
            .map(|reference| {
                format!(
                    "  CLI `{reference}`: add `both(\"{reference}\", \"<tool or tool.property>\")` \
                     to crates/amby-cli/src/parity.rs ROWS, or `cli_only(\"{reference}\", \"<reason>\")`, \
                     or `cli_gap(\"{reference}\", \"<what MCP lacks>\")`"
                )
            })
            .collect();
        assert!(
            missing.is_empty(),
            "CLI commands or flags missing from the CLI/MCP parity table (docs/cli.md#parity):\n{}",
            missing.join("\n")
        );
    }

    #[test]
    fn every_mcp_tool_is_in_the_table() {
        let listed: BTreeSet<&str> = ROWS.iter().filter_map(|row| row.mcp).collect();
        let missing: Vec<String> = mcp_refs()
            .into_iter()
            .filter(|reference| !reference.contains('.') && !listed.contains(reference.as_str()))
            .map(|reference| {
                format!(
                    "  MCP `{reference}`: add `both(\"<command>\", \"{reference}\")` to \
                     crates/amby-cli/src/parity.rs ROWS, or `mcp_only(\"{reference}\", \"<reason>\")`, \
                     or `mcp_gap(\"{reference}\", \"<what the CLI lacks>\")`"
                )
            })
            .collect();
        assert!(
            missing.is_empty(),
            "MCP tools, prompts or features missing from the CLI/MCP parity table (docs/mcp.md#parity):\n{}",
            missing.join("\n")
        );
    }

    #[test]
    fn workshop_tools_and_all_their_parameters_are_mapped() {
        let tools: BTreeSet<_> = ROWS
            .iter()
            .filter(|row| {
                row.cli
                    .is_some_and(|command| command.starts_with("workshop "))
            })
            .filter_map(|row| row.mcp)
            .filter(|reference| !reference.contains('.'))
            .collect();
        assert_eq!(tools.len(), 8);
        for reference in mcp_refs() {
            let tool = reference.split('.').next().unwrap_or(&reference);
            if tools.contains(tool) {
                assert!(
                    ROWS.iter().any(|row| row.kind == Kind::Mapped
                        && row.mcp == Some(reference.as_str())
                        && row
                            .cli
                            .is_some_and(|command| command.starts_with("workshop "))),
                    "No Workshop CLI mapping for {reference}"
                );
            }
        }
    }

    #[test]
    fn the_table_names_only_what_exists() {
        let cli = cli_refs();
        let mcp = mcp_refs();
        let all_cli_commands: BTreeSet<String> = help::COMMANDS
            .iter()
            .filter(|command| command.arguments.is_some())
            .map(|command| command.path.to_owned())
            .collect();
        let mut stale = Vec::new();
        for row in ROWS {
            if let Some(reference) = row.cli {
                // A flag of a CLI-only command is allowed to be spelled out, ignored ones are not.
                if !cli.contains(reference) && !all_cli_commands.contains(reference) {
                    stale.push(format!(
                        "  CLI `{reference}` no longer exists (or is an ignored flag): remove or fix its row"
                    ));
                }
            }
            if let Some(reference) = row.mcp {
                if !mcp.contains(reference) {
                    stale.push(format!(
                        "  MCP `{reference}` is not offered by tools/list with a full write grant, \
                         nor is it a prompt or protocol feature: remove or fix its row"
                    ));
                }
            }
        }
        assert!(
            stale.is_empty(),
            "the CLI/MCP parity table names things that do not exist:\n{}",
            stale.join("\n")
        );
    }

    #[test]
    fn a_capability_is_not_listed_as_both_a_gap_and_a_mapping() {
        let mut by_ref: BTreeMap<(&str, bool), Vec<&Kind>> = BTreeMap::new();
        for row in ROWS {
            if let Some(reference) = row.cli {
                by_ref.entry((reference, true)).or_default().push(&row.kind);
            }
            if let Some(reference) = row.mcp {
                if !reference.contains('.') {
                    by_ref
                        .entry((reference, false))
                        .or_default()
                        .push(&row.kind);
                }
            }
        }
        let conflicts: Vec<String> = by_ref
            .into_iter()
            .filter(|(_, kinds)| {
                kinds
                    .iter()
                    .any(|kind| matches!(kind, Kind::CliGap(_) | Kind::McpGap(_)))
                    && kinds.iter().any(|kind| matches!(kind, Kind::Mapped))
            })
            .map(|((reference, _), _)| {
                format!("  `{reference}` is both mapped and a known gap: drop the gap row")
            })
            .collect();
        assert!(conflicts.is_empty(), "{}", conflicts.join("\n"));
    }
}
